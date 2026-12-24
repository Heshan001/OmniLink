import Foundation
import BackgroundTasks
import CryptoKit
import Security

private struct Problem: LocalizedError {
    let message:String
    init(_ message:String){self.message=message}
    var errorDescription:String? {message}
}
private func digest(_ data:Data)->String { SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined() }
private final class Pinned: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let host:String, pin:String
    init(_ host:String,_ pin:String){self.host=host;self.pin=pin}
    func urlSession(_ session: URLSession, didReceive challenge:URLAuthenticationChallenge,
                    completionHandler:@escaping (URLSession.AuthChallengeDisposition, URLCredential?)->Void){
        let p=challenge.protectionSpace
        guard p.host==host,p.port==43781,p.authenticationMethod==NSURLAuthenticationMethodServerTrust,
              let trust=p.serverTrust,let chain=SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf=chain.first,digest(SecCertificateCopyData(leaf) as Data)==pin else {
            completionHandler(.cancelAuthenticationChallenge,nil);return
        }
        completionHandler(.useCredential,URLCredential(trust:trust))
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void){completionHandler(nil)}
}

@MainActor final class TransferController {
    private let identifier="app.omnilink.local.transfer.active"
    private var running:Task<Void,Never>?
    private var system:BGContinuedProcessingTask?
    private var registered=false
    private var last=Date.distantPast
    var report:(([String:Any])->Void)?
    init(){
        registered=BGTaskScheduler.shared.register(forTaskWithIdentifier:identifier,using:.main){ [weak self] task in
            guard let self, let bg=task as? BGContinuedProcessingTask, self.running != nil else {task.setTaskCompleted(success:false);return}
            self.system=bg
            bg.progress.totalUnitCount=10000
            bg.expirationHandler={ [weak self] in Task { @MainActor in self?.stop() } }
        }
    }
    func stop(){running?.cancel()}
    func start(host:String,pin:String,token:String,urls:[URL],to:[String],download:String?){
        guard running==nil else{return}
        let job=QuickSend(host,pin,token)
        let count=download==nil ? urls.count : 1
        var background=false
        if registered {
            let request=BGContinuedProcessingTaskRequest(identifier:identifier,title:"OmniLink • QuickSend",subtitle:"Preparing transfer")
            request.strategy = .fail
            do {try BGTaskScheduler.shared.submit(request);background=true} catch {}
        }
        last = .distantPast
        running=Task {
            defer {job.session.invalidateAndCancel();system=nil;running=nil}
            do {
                guard count>0 else {throw Problem("Choose a file first.")}
                var message = download == nil ? "Sent to PC" : "Saved in Files → On My iPhone → OmniLink"
                for i in 0..<count {
                    try Task.checkCancellation()
                    let received = try await job.run(download==nil ? urls[i] : nil,to,download){ name,done,total,rate,lanes,phase in
                        let fraction=Double(done)/Double(max(1,total))
                        self.report?(["event":"progress","name":name,"bytes":done,"total":total,"rate":rate,"lanes":lanes,
                                      "phase":background ? phase : phase+" • Keep app open"])
                        if let task=self.system {
                            task.progress.completedUnitCount=Int64(9999*(Double(i)+fraction)/Double(count))
                            if Date().timeIntervalSince(self.last)>1 {
                                self.last=Date()
                                let speed=String(format:"%.1f MB/s",rate/1e6)
                                task.updateTitle(total>=1000000000 ? "OmniLink ⚡ Turbo" : "OmniLink • QuickSend",
                                    subtitle:"\(Int(fraction*100))%   •   \(speed)   •   \(phase)")
                            }
                        }
                    }
                    if let received, let status = await ReceivedMedia.save(received) {
                        message += " · " + status
                    }
                }
                system?.progress.completedUnitCount=10000
                system?.setTaskCompleted(success:true)
                report?(["event":"done","message":message])
            }catch{
                system?.setTaskCompleted(success:false)
                report?(["event":"error","message":Task.isCancelled ? "Stopped. Select the same file to resume Turbo." : error.localizedDescription])
            }
        }
    }
}

private final class QuickSend: @unchecked Sendable {
    let base:String,token:String,session:URLSession
    init(_ host:String,_ pin:String,_ token:String){
        self.base="https://\(host):43781/turbo/";self.token=token
        let config=URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest=35
        config.httpMaximumConnectionsPerHost=4
        session=URLSession(configuration:config,delegate:Pinned(host,pin),delegateQueue:nil)
    }
    func request(_ route:String,_ body:Data,_ sha:String?=nil) async throws ->(Data,HTTPURLResponse){
        var q=URLRequest(url:URL(string:base+route)!)
        if route=="start"{q.timeoutInterval=125}
        q.httpMethod="POST";q.httpBody=body
        q.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
        q.setValue("1",forHTTPHeaderField:"X-Omni")
        q.setValue(sha,forHTTPHeaderField:"X-Digest")
        for attempt in 0...3 {
            try Task.checkCancellation()
            do{
                let (data,reply)=try await session.data(for:q)
                guard let r=reply as? HTTPURLResponse else{throw Problem("Missing response")}
                if r.statusCode==200{return (data,r)}
                let json=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any]
                throw Problem(json?["error"] as? String ?? "Transfer failed")
            }catch let e as URLError where attempt<3 && e.code != .cancelled {
                try await Task.sleep(nanoseconds:UInt64(1<<attempt)*1_000_000_000)
            }
        }
        throw Problem("Check the Wi-Fi connection.")
    }
    func json(_ route:String,_ body:[String:Any]) async throws ->[String:Any] {
        let (data,_)=try await request(route,JSONSerialization.data(withJSONObject:body))
        guard let reply=try JSONSerialization.jsonObject(with:data) as? [String:Any] else{throw Problem("Update the Windows host.")}
        return reply
    }
    func read(_ url:URL,_ offset:Int,_ length:Int)throws ->Data{
        let file=try FileHandle(forReadingFrom:url);defer{try? file.close()}
        try file.seek(toOffset:UInt64(offset))
        let bytes=try file.read(upToCount:length) ?? Data()
        guard bytes.count==length else{throw Problem("File changed. Select the original file.")}
        return bytes
    }
    func run(_ source:URL?,_ to:[String],_ download:String?,
             _ progress:@escaping @MainActor (String,Int,Int,Double,Int,String)->Void) async throws -> URL? {
        let access=source?.startAccessingSecurityScopedResource() ?? false
        defer{if access{source?.stopAccessingSecurityScopedResource()}}
        let fm=FileManager.default
        let info:[String:Any]
        var stamp:Date?
        if let url=source {
            let attrs=try url.resourceValues(forKeys:[.fileSizeKey,.contentModificationDateKey])
            guard let bytes=attrs.fileSize else{throw Problem("Cannot read the selected file.")}
            stamp=attrs.contentModificationDate
            await progress(url.lastPathComponent,0,bytes,0,1,"Waiting for PC approval")
            info=try await json("start",["name":url.lastPathComponent,"bytes":bytes,"to":to,"stamp":String(stamp?.timeIntervalSince1970 ?? 0)])
        }else{info=try await json("info",["id":download ?? ""])}
        guard let id=info["id"] as? String,id.range(of:"^[a-zA-Z0-9_-]{32}$",options:.regularExpression) != nil,
              let name=info["name"] as? String,let size=info["bytes"] as? Int,size>=0,
              let block=info["block"] as? Int,[4194304,16777216].contains(block) else{throw Problem("Invalid transfer details.")}
        let turbo=size>=1000000000
        let dir=fm.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        try fm.createDirectory(at:dir,withIntermediateDirectories:true)
        let out=dir.appendingPathComponent(id+".partial"),log=dir.appendingPathComponent(id+".log")
        var hashes=info["hashes"] as? [String:String] ?? [:]
        if download != nil {
            hashes=[:]
            if turbo,fm.fileExists(atPath:out.path),let saved=try? String(contentsOf:log,encoding:.utf8){
                for row in saved.split(separator:"\n"){
                    let parts=row.split(separator:" ")
                    if parts.count==2 {hashes[String(parts[0])]=String(parts[1])}
                }
            }else{
                try Data().write(to:out,options:.completeFileProtectionUntilFirstUserAuthentication)
                try Data().write(to:log,options:.completeFileProtectionUntilFirstUserAuthentication)
            }
        }
        let count=(size+block-1)/block
        var done=0,pending=[Int]()
        if !hashes.isEmpty {await progress(name,0,size,0,1,"Checking saved blocks")}
        for i in 0..<count {
            try Task.checkCancellation()
            let len=min(block,size-i*block)
            if let sha=hashes[String(i)],let bytes=try? read(source ?? out,i*block,len),digest(bytes)==sha {
                done+=len
                if i%8==0 {await progress(name,done,size,0,1,"Verifying")}
            }else if source != nil && hashes[String(i)] != nil {throw Problem("Source changed. Choose the original file or rename this copy.")}
            else {pending.append(i)}
        }
        if download != nil,let free=try dir.resourceValues(forKeys:[.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage,
           free<Int64(size-done){throw Problem("Not enough free space on iPhone.")}
        var lanes=1,previous=0.0,step=0,offset=0,rate=0.0
        let phase=source==nil ? "Receiving" : "Sending"
        await progress(name,done,size,0,lanes,phase)
        while offset<pending.count {
            let batch=Array(pending[offset..<min(offset+lanes,pending.count)])
            let start=ProcessInfo.processInfo.systemUptime
            var moved=0
            try await withThrowingTaskGroup(of:(Int,Int,String).self){ group in
                for i in batch {
                    group.addTask { [self] in
                        let length=min(block,size-i*block)
                        let query="?id=\(id)&index=\(i)"
                        if let url=source {
                            let data=try read(url,i*block,length),sha=digest(data)
                            _=try await request("put"+query,data,sha)
                            return (i,length,sha)
                        }
                        let (data,response)=try await request("get"+query,Data())
                        let sha=digest(data)
                        guard data.count==length,sha==response.value(forHTTPHeaderField:"X-Digest") else{throw Problem("File verification failed.")}
                        let handle=try FileHandle(forWritingTo:out);defer{try? handle.close()}
                        try handle.seek(toOffset:UInt64(i*block));try handle.write(contentsOf:data)
                        return (i,length,sha)
                    }
                }
                for try await (i,len,sha) in group {
                    if download != nil && turbo {
                        let handle=try FileHandle(forWritingTo:log);defer{try? handle.close()}
                        try handle.seekToEnd();try handle.write(contentsOf:Data("\(i) \(sha)\n".utf8))
                    }
                    done+=len;moved+=len
                    let current=Double(moved)/max(0.001,ProcessInfo.processInfo.systemUptime-start)
                    await progress(name,done,size,rate>0 ? rate:current,lanes,phase)
                }
            }
            rate=Double(moved)/max(0.001,ProcessInfo.processInfo.systemUptime-start)
            if turbo && batch.count==lanes {
                if step==0 && lanes<4 {previous=rate;lanes*=2;step=1}
                else if step==1 && rate<previous*1.04 {lanes=max(1,lanes/2);step=2}
                else if step==1 && lanes<4 {previous=rate;lanes*=2}
                else {step = step>=10 ? 0 : step+1}
            }
            offset+=batch.count
        }
        try Task.checkCancellation()
        if let url=source {
            guard try url.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate==stamp else{throw Problem("File changed during transfer.")}
            _=try await json("finish",["id":id])
            return nil
        }else{
            let dest=fm.urls(for:.documentDirectory,in:.userDomainMask)[0]
            try fm.createDirectory(at:dest,withIntermediateDirectories:true)
            let safe=(name as NSString).lastPathComponent
            guard !["",".","..","/"].contains(safe) else{throw Problem("Invalid name")}
            var path=dest.appendingPathComponent(safe)
            if fm.fileExists(atPath:path.path){path=dest.appendingPathComponent(String(UUID().uuidString.prefix(6))+"-"+safe)}
            try fm.moveItem(at:out,to:path);try? fm.removeItem(at:log)
            _=try? await json("received",["id":id])
            return path
        }
    }
}
