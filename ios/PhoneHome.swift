import SwiftUI
import WebKit
import UniformTypeIdentifiers
import VisionKit
import AVFoundation
import CoreImage.CIFilterBuiltins

struct PhoneHome: View {
    let picker:ImportFiles
    let updates:()->Void
    var pair:(Bool)->Void
    @StateObject private var transfer=PhoneShare()
    @EnvironmentObject var nearby:Nearby
    private struct Selection{
        let url:URL,recipients:Recipients
    }
    @State private var chosen:Selection?
    @State private var scanning=false
    @State private var problem=""
    @State private var sharing=false
    var body: some View {
        Group {
        if transfer.active {
        ScrollView {
            VStack(spacing:18) {
                Image(systemName:"link")
                    .font(.system(size:36,weight:.semibold)).foregroundStyle(.white)
                    .frame(width:74,height:74).background(.blue.gradient,in:.rect(cornerRadius:21))
                Text("OmniLink").font(.largeTitle.bold())
                status
            }.frame(maxWidth:500).padding(24)
                .glassEffect(.regular,in:.rect(cornerRadius:34))
                .padding(.horizontal,20).padding(.vertical,36)
        }.scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.center,for:.alignment)
        } else {
            OverviewScreen(nearby:nearby) { action in
                if action=="send" || action.hasPrefix("send:"){
                    let id=action=="send" ? nil : String(action.dropFirst(5))
                    let initial=Recipients(nearby.devices,preferred:id)
                    picker.begin(multiple:false){urls in
                        guard let url=urls.first else{return}
                        var recipients=initial
                        recipients.merge(nearby.devices)
                        problem="";chosen=Selection(url:url,recipients:recipients)
                    }
                    return
                }
                switch action {
                case "rescan": nearby.rescan()
                case "updates": updates()
                case "receive": scan()
                case "control","pair": pair(action=="control")
                default: break
                }
            }
        }
        }
        .alert("OmniLink",isPresented:Binding(get:{!problem.isEmpty},set:{if !$0 {problem=""}})){
            Button("OK"){problem=""}
        } message:{Text(problem)}
        .overlay {
            if let selection=chosen {
                let url=selection.url
                ZStack {
                    Color.black.opacity(0.28).ignoresSafeArea()
                    NearbyPicker(url:url,initial:selection.recipients,send:{targets in
                        chosen=nil
                        if targets.isEmpty {transfer.send(url)} else {transfer.sendNearby(url,targets,nearby)}
                    },cancel:{chosen=nil;ImportFiles.releaseCopies([url])})
                }
            }
        }
        .sheet(isPresented:$scanning){
            ZStack(alignment:.bottom){
                PairScanner(prefix:"omnilink://send/") { code in
                    scanning=false
                    if let code {problem="";transfer.receive(code)}
                    else {problem="Cannot start the camera. Try again."}
                }.ignoresSafeArea()
                VStack {
                    Text("Scan the code on the sending phone.").padding().background(.regularMaterial,in:Capsule())
                    Button("Cancel"){scanning=false}.buttonStyle(.glass)
                }.padding()
            }
        }
        .sheet(isPresented:$sharing){if let file=transfer.savedURL {Share(file:file)}}
        .onDisappear {if !sharing {transfer.stop()} }
    }
    private func scan(){
        Task {
            if DataScannerViewController.isSupported,await AVCaptureDevice.requestAccess(for:.video),DataScannerViewController.isAvailable {
                scanning=true
            }else {problem="Allow camera access in Settings to scan a phone’s code."}
        }
    }
    @ViewBuilder private var status:some View {
        Text(transfer.title).font(.title2.bold())
        if let qr=transfer.image {
            Image(uiImage:qr).interpolation(.none).resizable().scaledToFit().frame(maxWidth:290).privacySensitive()
        }
        if let value=transfer.fraction {
            ProgressView(value:value).tint(.blue)
            Text(value,format:.percent.precision(.fractionLength(0))).monospacedDigit()
        }
        Text(transfer.detail).multilineTextAlignment(.center).foregroundStyle(.secondary)
        if transfer.waiting {
            Button("Accept"){transfer.approve()}.buttonStyle(.glassProminent).controlSize(.large)
        }
        if transfer.savedURL != nil {
            Button("Share or open",systemImage:"square.and.arrow.up"){sharing=true}.buttonStyle(.glassProminent)
        }
        Button(transfer.finished ? "Done":transfer.waiting ? "Decline":"Cancel"){transfer.stop()}.buttonStyle(.glass).controlSize(.large)
    }
}

@MainActor final class PhoneShare:ObservableObject {
    @Published var active=false
    @Published var waiting=false
    @Published var finished=false
    @Published var title=""
    @Published var detail=""
    @Published var image:UIImage?
    @Published var fraction:Double?
    @Published var savedURL:URL?
    private var group=[PhonePipe]()
    private var results=[String:String]()
    private var current:PhonePipe?
    private var incoming:PhoneFile?
    private var consent:DispatchSemaphore?
    private func begin(_ text:String)->PhonePipe {
        stop()
        let pipe=PhonePipe()
        current=pipe;active=true;title=text
        detail="Keep both apps open on the same Wi-Fi."
        UIApplication.shared.isIdleTimerDisabled=true
        return pipe
    }
    func stop(){
        group.forEach{$0.cancel()};group=[];results=[:]
        current?.cancel();current=nil
        consent?.signal();consent=nil;incoming=nil
        active=false;waiting=false;finished=false;image=nil;fraction=nil;savedURL=nil
        UIApplication.shared.isIdleTimerDisabled=false
    }
    func approve(){
        guard waiting,let signal=consent else{return}
        waiting=false;title="Receiving";signal.signal();consent=nil
    }
    private func display(_ code:String,_ file:PhoneFile){
        let filter=CIFilter.qrCodeGenerator()
        filter.message=Data(code.utf8)
        filter.correctionLevel="M"
        guard let output=filter.outputImage else {stop();return}
        let scaled=output.transformed(by:CGAffineTransform(scaleX:10,y:10))
        let extent=scaled.extent.insetBy(dx:-40,dy:-40)
        let canvas=scaled.composited(over:CIImage(color:.white).cropped(to:extent))
        guard let qr=CIContext().createCGImage(canvas,from:extent) else {stop();return}
        image=UIImage(cgImage:qr);title="Ready to send"
        detail=file.name+"\nOn the other phone, tap Receive and scan within 2 minutes. Keep this code private."
    }
    private func end(_ pipe:PhonePipe,_ heading:String,_ text:String,_ url:URL?=nil){
        guard current===pipe else {return}
        consent=nil;incoming=nil;waiting=false;finished=true;image=nil;fraction=nil
        title=heading;detail=text;savedURL=url
        UIApplication.shared.isIdleTimerDisabled=false
    }
    private func update(_ pipe:PhonePipe,_ text:String,_ value:Double){
        guard current===pipe,!finished else{return}
        image=nil;fraction=value;title=text;detail="Keep both apps open on the same Wi-Fi."
    }
    private nonisolated func progress(_ pipe:PhonePipe,_ text:String)->PhonePipe.Progress{
        var last = -1
        return {done,total in
            let value=total==0 ? 1.0 : Double(done)/Double(total)
            let step=Int(value*100)
            if step==last {return}
            last=step
            DispatchQueue.main.async {self.update(pipe,text,value)}
        }
    }
    private nonisolated func failure(_ pipe:PhonePipe,_ error:Error){
        let message:String
        switch error {
        case PipeError.expired:message="The code expired. Choose Send file again."
        case PipeError.file:message="Check file access and available storage."
        default:message="Check Local Network access, Wi-Fi and free storage. Try a new code."
        }
        DispatchQueue.main.async {self.end(pipe,"Transfer interrupted",message)}
    }
    func send(_ url:URL){
        let pipe=begin("Preparing file")
        DispatchQueue.global(qos:.userInitiated).async {
            defer {pipe.finish()}
            defer {Task { @MainActor in ImportFiles.releaseCopies([url]) }}
            let access=url.startAccessingSecurityScopedResource()
            defer {if access {url.stopAccessingSecurityScopedResource()}}
            do {
                let values=try url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey])
                guard values.isRegularFile==true,let count=values.fileSize else {throw PipeError.file}
                let file=try PhoneFile(url.lastPathComponent,Int64(count))
                let source=try FileHandle(forReadingFrom:url)
                defer {try? source.close()}
                try pipe.send(ip:PhonePipe.wifi(),file:file,source:source,offer:{ code in
                    DispatchQueue.main.async {if self.current===pipe {self.display(code,file)}}
                },progress:self.progress(pipe,"Sending"))
                DispatchQueue.main.async {PhoneLog.record(file.name,file.bytes,"Sent");self.end(pipe,"File sent","The other phone saved your file.")}
            }catch {self.failure(pipe,error)}
        }
    }
    func sendNearby(_ url:URL,_ targets:[Destination],_ nearby:Nearby){
        let session=begin("Sending nearby")
        let queue=DispatchGroup(),alias=Nearby.alias
        for target in targets{
            let back=nearby.takeReturn(target)
            let pipe=back ?? PhonePipe()
            group.append(pipe)
            results[target.name]="Waiting for approval"
            queue.enter()
            DispatchQueue.global(qos:.userInitiated).async {
                defer{pipe.finish();queue.leave()}
                let access=url.startAccessingSecurityScopedResource()
                defer{if access{url.stopAccessingSecurityScopedResource()}}
                do{
                    let file=try FileHandle(forReadingFrom:url)
                    defer{try? file.close()}
                    let info=try PhoneFile(url.lastPathComponent,Int64(try file.seekToEnd()))
                    try file.seek(toOffset:0)
                    var last = -1
                    let report:PhonePipe.Progress={done,total in
                        let pct=Int(100*Double(done)/Double(max(1,total)))
                        if pct==last{return};last=pct
                        DispatchQueue.main.async {self.mark(session,target.name,"\(pct)%")}
                    }
                    if back != nil{try pipe.sendBack(name:alias,file:info,source:file,progress:report)}
                    else{try pipe.nearbySend(ip:target.ip,port:target.port,tag:target.tag,name:alias,file:info,source:file,progress:report)}
                    DispatchQueue.main.async {
                        PhoneLog.record(info.name,info.bytes,"Sent")
                        self.mark(session,target.name,"Sent")
                    }
                }catch{DispatchQueue.main.async {self.mark(session,target.name,"Declined or interrupted")}}
            }
        }
        detail=results.map{$0.key+" · "+$0.value}.joined(separator:"\n")
        queue.notify(queue:.main){
            ImportFiles.releaseCopies([url])
            self.end(session,"Transfer results",self.detail)
        }
    }
    private func mark(_ session:PhonePipe,_ name:String,_ status:String){
        guard current===session else{return}
        results[name]=status
        detail=results.map{$0.key+" · "+$0.value}.joined(separator:"\n")
    }
    func receive(_ code:String,accepted:(PhonePipe,String,PhoneFile)?=nil){
        let initial=begin("Connecting")
        let pipe=accepted?.0 ?? initial
        current=pipe
        let gate=DispatchSemaphore(value:0)
        consent=gate
        DispatchQueue.global(qos:.userInitiated).async {
            defer {pipe.finish()}
            do {
                let file=try accepted?.2 ?? pipe.connect(code)
                let manager=FileManager.default
                let docs=try manager.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
                if let free=try docs.resourceValues(forKeys:[.volumeAvailableCapacityKey]).volumeAvailableCapacity,Int64(free)<file.bytes {throw PipeError.file}
                DispatchQueue.main.async {
                    guard self.current===pipe else {return}
                    self.waiting=true;self.title="From "+(accepted?.1 ?? String(code.dropFirst("omnilink://send/".count).prefix(while:{$0 != "/"})))
                    self.detail=file.name+"\n"+ByteCountFormatter.string(fromByteCount:file.bytes,countStyle:.file)+"\nAccept to save in Files → On My iPhone → OmniLink."
                }
                guard gate.wait(timeout:.now()+110) == .success else {throw PipeError.expired}
                let temporary=manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                guard manager.createFile(atPath:temporary.path,contents:nil,attributes:[.protectionKey:FileProtectionType.complete]) else {throw PipeError.file}
                defer {try? manager.removeItem(at:temporary)}
                let handle=try FileHandle(forWritingTo:temporary)
                defer {try? handle.close()}
                try pipe.receive(file:file,dest:handle,progress:self.progress(pipe,"Receiving"))
                try handle.close()
                let safeName=file.name.hasPrefix(".") ? "_"+file.name : file.name
                let target=docs.appendingPathComponent(safeName)
                let final=manager.fileExists(atPath:target.path) ? docs.appendingPathComponent(String(UUID().uuidString.prefix(6))+"-"+safeName) : target
                try manager.moveItem(at:temporary,to:final)
                DispatchQueue.main.async {PhoneLog.record(final.lastPathComponent,file.bytes,"Received");self.end(pipe,"File received","Files → On My iPhone → OmniLink\n"+final.lastPathComponent,final)}
                try? pipe.saved()
            }catch {self.failure(pipe,error)}
        }
    }
}

private enum PhoneLog {
    static let prefs=UserDefaults.standard
    static var remember:Bool { prefs.object(forKey:"direct.remember") as? Bool ?? true }
    static var history:[[String:Any]] { prefs.array(forKey:"direct.history") as? [[String:Any]] ?? [] }
    static func record(_ name:String,_ bytes:Int64,_ direction:String){
        guard remember else {return}
        var records=history
        records.insert(["name":name,"bytes":bytes,"direction":direction,"time":Date().timeIntervalSince1970*1000],at:0)
        prefs.set(Array(records.prefix(20)),forKey:"direct.history")
    }
}

private struct OverviewScreen:UIViewRepresentable {
    @ObservedObject var nearby:Nearby
    var action:(String)->Void
    @MainActor final class Bridge:NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        var action:(String)->Void
        weak var web:WKWebView?
        var peers=[[String:String]]()
        init(_ action:@escaping (String)->Void){ self.action=action }
        @objc func refresh(){
            let device=UIDevice.current
            device.isBatteryMonitoringEnabled=true
            let disk=try? FileManager.default.attributesOfFileSystem(forPath:NSHomeDirectory())
            let ip=(try? PhonePipe.wifi()) ?? ""
            let data:[String:Any]=[
                "version":BuildInfo.version,"name":Nearby.alias,"ios":true,"os":"iOS "+device.systemVersion,
                "battery":Int((device.batteryLevel*100).rounded()),"ip":ip,"wifi":!ip.isEmpty,
                "total":(disk?[.systemSize] as? NSNumber)?.int64Value ?? 0,
                "free":(disk?[.systemFreeSize] as? NSNumber)?.int64Value ?? 0,
                "remember":PhoneLog.remember,"dark":PhoneLog.prefs.bool(forKey:"direct.dark"),
                "peers":peers,"history":PhoneLog.history
            ]
            web?.callAsyncJavaScript("window.overview?.(data)",arguments:["data":data],in:nil,in:.page,completionHandler:nil)
        }
        func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage){
            guard message.frameInfo.isMainFrame,message.webView===web,let task=message.body as? String else {return}
            let prefs=PhoneLog.prefs
            switch task {
            case "theme":prefs.set(!prefs.bool(forKey:"direct.dark"),forKey:"direct.dark")
            case "remember":prefs.set(!PhoneLog.remember,forKey:"direct.remember")
            case "confirm":prefs.removeObject(forKey:"direct.history")
            case "refresh":break
            default:action(task);return
            }
            refresh()
        }
        func webView(_ webView:WKWebView,decidePolicyFor nav:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
            decisionHandler(nav.request.url?.isFileURL==true && nav.navigationType == .other ? .allow:.cancel)
        }
    }
    func makeCoordinator()->Bridge{Bridge(action)}
    func makeUIView(context:Context)->WKWebView{
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(context.coordinator,name:"dashboard")
        let web=WKWebView(frame:.zero,configuration:config)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isOpaque=false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.navigationDelegate=context.coordinator
        context.coordinator.web=web
        NotificationCenter.default.addObserver(context.coordinator,selector:#selector(Bridge.refresh),name:UIApplication.didBecomeActiveNotification,object:nil)
        let dir=Bundle.main.bundleURL.appendingPathComponent("dashboard",isDirectory:true)
        web.loadFileURL(dir.appendingPathComponent("index.html"),allowingReadAccessTo:dir)
        return web
    }
    func updateUIView(_ view:WKWebView,context:Context){
        let bridge=context.coordinator
        bridge.action=action
        let peers=nearby.devices.map{["id":$0.id,"name":$0.name,"kind":$0.kind,"ip":$0.ip]}
        if bridge.peers != peers{bridge.peers=peers;bridge.refresh()}
    }
    static func dismantleUIView(_ view:WKWebView,coordinator:Bridge){
        NotificationCenter.default.removeObserver(coordinator)
        view.configuration.userContentController.removeScriptMessageHandler(forName:"dashboard")
        view.stopLoading()
    }
}
