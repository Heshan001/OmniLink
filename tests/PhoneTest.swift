import Foundation
import CryptoKit

@main struct PhoneTest {
    static func main() throws {
        let pipe=PhonePipe()
        defer {pipe.finish()}
        let args=CommandLine.arguments
        if args[1]=="batch" {
            let urls=["one.jpg","two.mp4","three.pdf"].map{URL(fileURLWithPath:$0)}
            DispatchQueue.concurrentPerform(iterations:2){recipient in
                let peer=Destination(id:"Test-W-"+args[4+2*recipient],ip:args[2],port:UInt16(args[3+2*recipient])!)
                var results=[Bool]()
                FileBatch.send(urls,alias:"Sky-Fox-ABC123",next:{_ in
                    FileBatch.Route(pipe:PhonePipe(),destination:peer,returning:false)
                },offer:{_,_,_ in fatalError("Unexpected QR")},progress:{_,_ in},completed:{index,file in
                    precondition(index==results.count)
                    results.append(file != nil)
                })
                precondition(results==[true,recipient==1,true])
            }
            var attempts=0
            FileBatch.send(urls,alias:"Sky-Fox-ABC123",next:{_ in attempts+=1;return nil},
                           offer:{_,_,_ in},progress:{_,_ in},completed:{_,_ in fatalError("Transfer after cancellation")})
            precondition(attempts==1)
        }else if args[1]=="files" {
            let base=URL(fileURLWithPath:FileManager.default.currentDirectoryPath)
            let dest=base.appendingPathComponent("Staged")
            let docs=["report.pdf","video.mp4","data.unrecognized","README","archive.zip","another/report.pdf"]
            try FileManager.default.createDirectory(at:base.appendingPathComponent("another"),withIntermediateDirectories:true)
            let items=try docs.map{item in
                let path=base.appendingPathComponent(item)
                try Data(item.utf8).write(to:path)
                return path
            }
            let picked=try PickedDocuments.prepare(items,in:dest)
            precondition(picked.count==docs.count)
            for (index,item) in picked.enumerated(){
                let data=try Data(contentsOf:item)
                precondition(data==Data(docs[index].utf8) && item.lastPathComponent==items[index].lastPathComponent)
            }
            do{
                _=try PickedDocuments.prepare([base.appendingPathComponent("another")],in:dest)
                fatalError("Folder was accepted as a file")
            }catch PickedDocuments.Problem.folder{}
        }else if args[1]=="lookup" {
            let rows=try pipe.nearbyDirectory(ip:args[2],port:UInt16(args[3])!,tag:args[4],includePeers:true)
            precondition(rows.count==2 && rows[0]=="Laptop-W-"+args[4])
            let peer=rows[1].components(separatedBy:" ")
            let result=try PhonePipe().nearbyDirectory(ip:peer[0],port:UInt16(peer[1])!,tag:peer[2],includePeers:false)
            precondition(result==["Desktop-W-"+peer[2]])
        }else if args[1]=="listen" || args[1]=="return" {
            let key=P256.KeyAgreement.PrivateKey()
            let fd=socket(AF_INET,SOCK_STREAM,0)
            var addr=sockaddr_in()
            addr.sin_family=sa_family_t(AF_INET);addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
            var len=socklen_t(MemoryLayout<sockaddr_in>.size)
            let ok=withUnsafeMutablePointer(to:&addr){p in
                p.withMemoryRebound(to:sockaddr.self,capacity:1){
                    bind(fd,$0,len)==0 && listen(fd,2)==0 && getsockname(fd,$0,&len)==0
                }
            }
            precondition(ok)
            let info=String(UInt16(bigEndian:addr.sin_port))+" "+PhonePipe.tag(key.publicKey.x963Representation)
            try info.write(toFile:"ready",atomically:true,encoding:.utf8)
            if args[1]=="return"{
                let request=try pipe.acceptNearby(fd:accept(fd,nil,nil),key:key)
                guard request == nil,let (id,port)=pipe.returnPC,id.hasPrefix("Desktop-W-"),port==60143 else{fatalError("Invalid PC")}
                let handle=FileHandle(forReadingAtPath:"input")!
                let bytes=try handle.seekToEnd()
                try handle.seek(toOffset:0)
                try pipe.sendBack(name:"Sky-Fox-ABC123",file:PhoneFile("return.bin",Int64(bytes)),source:handle,progress:{_,_ in})
                try handle.close()
                return
            }
            let (_,file)=try pipe.incoming(fd:accept(fd,nil,nil),key:key)
            FileManager.default.createFile(atPath:"output",contents:nil)
            let handle=FileHandle(forWritingAtPath:"output")!
            try pipe.receive(file:file,dest:handle,progress:{_,_ in})
            try handle.close()
            try pipe.saved()
        }else if args[1]=="push" {
            let input=FileHandle(forReadingAtPath:"input")!
            let bytes=try input.seekToEnd()
            try input.seek(toOffset:0)
            try pipe.nearbySend(ip:args[2],port:UInt16(args[3])!,tag:args[4],name:"Sky-Fox-ABC123",file:PhoneFile("සිංහල 🌍.bin",Int64(bytes)),source:input,progress:{_,_ in})
        }else if CommandLine.arguments[1]=="send" {
            let input=FileHandle(forReadingAtPath:"input")!
            let bytes=try input.seekToEnd()
            try input.seek(toOffset:0)
            try pipe.send(ip:CommandLine.arguments[2],file:PhoneFile("සිංහල 🌍.bin",Int64(bytes)),source:input,
                          offer:{try! $0.write(toFile:"offer",atomically:true,encoding:.utf8)},progress:{_,_ in})
        } else {
            let info=try pipe.connect(String(contentsOfFile:"offer",encoding:.utf8))
            precondition(info.name=="සිංහල 🌍.bin")
            FileManager.default.createFile(atPath:"output",contents:nil)
            let handle=FileHandle(forWritingAtPath:"output")!
            try pipe.receive(file:info,dest:handle,progress:{_,_ in})
            try handle.close()
            try pipe.saved()
        }
    }
}
