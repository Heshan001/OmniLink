import SwiftUI
import UniformTypeIdentifiers
import VisionKit
import AVFoundation
import WebKit
import CryptoKit
import Security

@main
struct OmniLink: App {
    @StateObject private var nearby=Nearby()
    @Environment(\.scenePhase) private var phase
    @State private var nextVersion=""
    @State private var checked=false
    @StateObject private var client = Client()
    @AppStorage("direct.dark") private var dark=false
    @State private var link = ""
    @State private var showInput = false
    @State private var scanning = false
    @State private var pairing = false

    var body: some Scene {
        WindowGroup {
            ZStack {
                LinearGradient(colors: dark ? [Color(red:0.05,green:0.09,blue:0.16),Color(red:0.09,green:0.15,blue:0.26)] : [Color(red: 0.90, green: 0.96, blue: 1), Color(red: 0.66, green: 0.81, blue: 1), Color(red: 0.88, green: 0.84, blue: 1)], startPoint: .topLeading, endPoint: .bottomTrailing)
                    .ignoresSafeArea()
                if let view = client.web {
                    Browser(view: view)
                        .id(ObjectIdentifier(view))
                        .safeAreaInset(edge: .bottom, spacing: 0) {
                            if client.ready { bar } else { HStack { if client.loading { ProgressView("Connecting…") }; Button("Back to pairing") { client.reset(); link = "" }.buttonStyle(.glass).padding(8) } }
                        }
                } else if !pairing {
                    PhoneHome(picker:client.picker,updates:{client.updates=true}) { remote in client.openRemote=remote;pairing=true }
                } else {
                    ScrollView {
                    VStack(spacing: 20) {
                        Image(systemName: "link")
                            .font(.system(size: 45, weight: .medium)).foregroundStyle(.white)
                            .frame(width: 94, height: 94)
                            .background(.blue.gradient, in: .rect(cornerRadius: 26))
                        Text("OmniLink").font(.largeTitle.bold())
                        Text("On Windows, choose Pair device. Use the same Wi-Fi on both devices.")
                            .multilineTextAlignment(.center).foregroundStyle(.secondary)
                        if DataScannerViewController.isSupported {
                            Button("Scan QR code", systemImage: "qrcode.viewfinder") {
                                Task {
                                    if await AVCaptureDevice.requestAccess(for: .video), DataScannerViewController.isAvailable {
                                        scanning=true
                                    } else { client.message="Camera unavailable. Paste the pairing link or enable camera access." }
                                }
                            }.buttonStyle(.glassProminent).controlSize(.large)
                        }
                        if showInput || !link.isEmpty {
                            TextField("omnilink://pair/…", text: $link)
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .padding().glassEffect(.regular, in: .rect(cornerRadius: 18))
                            Button("Connect to this PC") { client.open(link) }
                                .buttonStyle(.glassProminent).controlSize(.large)
                        } else {
                            Button("Enter pairing link") { showInput = true }
                                .buttonStyle(.glass).controlSize(.large)
                        }
                        if !client.message.isEmpty { Text(client.message).font(.callout) }
                        Button("Back to Home") { client.reset(); link="";showInput=false;pairing=false }
                            .buttonStyle(.glass).controlSize(.large)
                    }.padding(32)
                    }
                }
            }
            .environmentObject(nearby)
            .onChange(of:phase,initial:true){_,value in
                if value == .active {nearby.start()} else if value == .background {nearby.stop()}
            }
            .sheet(isPresented:$nearby.offer,onDismiss:{nearby.incoming.stop()}){
                IncomingSheet(share:nearby.incoming).interactiveDismissDisabled()
            }
            .task{
                guard !checked else{return};checked=true
                if let release=try? await BuildInfo.latest(),release.version.compare(BuildInfo.version,options:.numeric) == .orderedDescending {nextVersion=release.version}
            }
            .alert("OmniLink "+nextVersion+" available",isPresented:Binding(get:{!nextVersion.isEmpty},set:{if !$0{nextVersion=""}})){
                Button("Review update"){client.updates=true}
                Button("Later",role:.cancel){}
            }message:{Text("Download the new IPA and sign it before installing.")}
            .preferredColorScheme(dark ? .dark : .light)
            .modifier(ImportPresentation(picker:client.picker))
            .sheet(isPresented:$client.updates){MobileUpdate()}
            .onChange(of:client.web != nil) { wasOpen,isOpen in
                if wasOpen && !isOpen && client.message.isEmpty { pairing=false;link="";showInput=false }
            }
            .sheet(isPresented: $scanning) {
                ZStack(alignment:.bottom) {
                    PairScanner { code in
                        scanning=false
                        if let code { link=code;client.open(code) }
                        else { client.message="Cannot scan right now. Enter the pairing link." }
                    }.ignoresSafeArea()
                    Button("Cancel") { scanning=false }.buttonStyle(.glass).padding()
                }
            }
            .onOpenURL { url in
                guard url.scheme == "omnilink",url.host == "pair" else { return }
                client.reset()
                pairing=true
                link = url.absoluteString
                showInput = true
            }
            .sheet(isPresented: $client.sharing, onDismiss: { client.clearExport() }) {
                if let file = client.fileURL { Share(file: file) }
            }
        }
    }
    private var bar: some View {
        GlassEffectContainer(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(Client.tabs, id: \.key) { tab in
                    Button { client.select(tab.key) } label: {
                        VStack(spacing: 3) {
                            Image(systemName: tab.image).font(.system(size: 18, weight: .medium))
                            Text(tab.name).font(.caption2.weight(.medium)).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(client.page == tab.key ? Color.blue.opacity(0.14) : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(client.page == tab.key ? Color.blue : Color.primary)
                }
            }.padding(6).glassEffect(.regular, in: .capsule)
        }.padding(.horizontal, 12).padding(.vertical, 5)
    }
}

struct PairScanner: UIViewControllerRepresentable {
    var prefix="omnilink://pair/"
    let scanned: (String?) -> Void
    @MainActor final class Receiver: NSObject, DataScannerViewControllerDelegate {
        let prefix:String
        let scanned: (String?) -> Void
        var done = false
        init(prefix:String,scanned: @escaping (String?) -> Void) {self.prefix=prefix;self.scanned = scanned }
        func dataScanner(_ scanner: DataScannerViewController, didAdd added: [RecognizedItem], allItems: [RecognizedItem]) {
            for item in added {
                if !done, case .barcode(let barcode) = item, let code = barcode.payloadStringValue, code.hasPrefix(prefix) {
                    done=true;scanner.stopScanning();scanned(code);return
                }
            }
        }
    }
    func makeCoordinator() -> Receiver { Receiver(prefix:prefix,scanned: scanned) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner=DataScannerViewController(recognizedDataTypes:[.barcode(symbologies:[.qr])], qualityLevel:.fast,recognizesMultipleItems:false,isHighFrameRateTrackingEnabled:false,isHighlightingEnabled:true)
        scanner.delegate=context.coordinator
        DispatchQueue.main.async { do { try scanner.startScanning() } catch { scanned(nil) } }
        return scanner
    }
    func updateUIViewController(_ uiViewController:DataScannerViewController, context:Context) {}
    static func dismantleUIViewController(_ controller:DataScannerViewController, coordinator:Receiver) { controller.stopScanning() }
}

struct Browser: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
struct Share: UIViewControllerRepresentable {
    let file: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [file], applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
@MainActor
final class Client: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandler {
    struct Tab {
        let key: String
        let image: String
        let name: String
    }
    static let tabs = [
        Tab(key:"home", image:"house", name:"Overview"), Tab(key:"transfer", image:"arrow.left.arrow.right", name:"Transfers"),
        Tab(key:"remote", image:"appletvremote.gen4", name:"Remote"), Tab(key:"vault", image:"lock.shield", name:"Vault"),
        Tab(key:"more", image:"ellipsis", name:"More")
    ]
    @Published var web: WKWebView?
    @Published var message = ""
    @Published var page = "home"
    @Published var ready = false
    var openRemote=false
    let picker=ImportFiles()
    @Published var updates=false
    @Published var loading=false
    private var selection: [URL] = []
    private let transfer = TransferController()
    override init() {
        super.init()
        transfer.report = { [weak self] event in self?.emit(event) }
    }
    private func emit(_ event:[String:Any]) {
        web?.callAsyncJavaScript("window.omniTransfer?.(event)",arguments:["event":event],in:nil,in:.page,completionHandler:nil)
    }
    func picked(_ urls:[URL]) {
        guard web != nil,!urls.isEmpty else{return}
        ImportFiles.releaseCopies(selection)
        selection=urls
        var files=[[String:Any]]()
        for url in urls {
            let access=url.startAccessingSecurityScopedResource()
            defer { if access {url.stopAccessingSecurityScopedResource()} }
            guard let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize else {
                selection=[];emit(["event":"error","message":"Choose a readable local file."]);return
            }
            files.append(["name":url.lastPathComponent,"size":size])
        }
        emit(["event":"picked","files":files])
    }
    @Published var sharing = false
    private(set) var fileURL: URL?
    private var output: FileHandle?
    private var host = ""
    private var pin = ""
    func reset() {
        transfer.stop();picker.reset();ImportFiles.releaseCopies(selection);selection=[];loading=false
        clearExport()
        web?.configuration.userContentController.removeScriptMessageHandler(forName:"omni")
        web?.stopLoading()
        web = nil
        ready = false
        message = ""
    }
    func open(_ value: String) {
        guard let url=URL(string:value.trimmingCharacters(in:.whitespacesAndNewlines)),
              url.scheme=="omnilink", url.host=="pair" else { message="Check the pairing link."; return }
        let fields=url.pathComponents
        guard fields.count==5,fields[2]=="43781",
              fields[1].range(of:#"^(10\.\d+|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.\d{1,3}\.\d{1,3}$"#,options:.regularExpression) != nil,
              fields[3].range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil,
              fields[4].range(of:"^[a-zA-Z0-9_-]{32}$",options:.regularExpression) != nil,
              let endpoint=URL(string:"https://\(fields[1]):43781/#join=\(fields[4])") else { message="Request a new code from the PC.";return }
        host=fields[1]; pin=fields[3]
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let key="device."+host
        let identity=UserDefaults.standard.string(forKey:key) ?? UUID().uuidString
        UserDefaults.standard.set(identity,forKey:key)
        let dark=UserDefaults.standard.bool(forKey:"direct.dark")
        config.userContentController.addUserScript(WKUserScript(source:"window.omniAlias='\(Nearby.alias)';window.omniVersion='\(BuildInfo.version)';window.omniDark=\(dark);window.omniDevice='\(identity)'",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        config.userContentController.add(self,name:"omni")
        let view=WKWebView(frame:.zero,configuration:config)
        view.navigationDelegate=self
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.isOpaque=false
        loading=true;web=view
        view.load(URLRequest(url:endpoint,timeoutInterval:12))
    }
    func select(_ key:String) {
        guard Self.tabs.contains(where:{$0.key==key}) else {return}
        web?.evaluateJavaScript("window.omniPage('\(key)')")
    }
    func webView(_ webView:WKWebView, decidePolicyFor navigationAction:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        let url=navigationAction.request.url
        decisionHandler(url?.host==host && url?.scheme=="https" && url?.port==43781 ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,didReceive challenge:URLAuthenticationChallenge,
                 completionHandler:@escaping (URLSession.AuthChallengeDisposition, URLCredential?)->Void) {
        guard challenge.protectionSpace.host==host,challenge.protectionSpace.authenticationMethod==NSURLAuthenticationMethodServerTrust,
              let trust=challenge.protectionSpace.serverTrust,
              let chain=SecTrustCopyCertificateChain(trust) as? [SecCertificate], let leaf=chain.first,
              SHA256.hash(data:SecCertificateCopyData(leaf) as Data).map({String(format:"%02x",$0)}).joined()==pin
        else {completionHandler(.cancelAuthenticationChallenge,nil);return}
        completionHandler(.useCredential,URLCredential(trust:trust))
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
        if webView===web {loading=false}
    }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        guard webView === web else {return}
        reset();message="Connection failed. Check local network access and scan a new code."
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive event:WKScriptMessage) {
        guard event.frameInfo.isMainFrame,event.frameInfo.securityOrigin.host==host else {return}
        if let prefs=event.body as? [String:Any],let dark=prefs["appearance"] as? Bool {
            UserDefaults.standard.set(dark,forKey:"direct.dark");return
        }
        if let p=event.body as? [String:Any],let op=p["transfer"] as? String {
            switch op {
            case "pick": picker.begin(multiple:true){[weak self] files in self?.picked(files)}
            case "stop": transfer.stop()
            case "run":
                guard let token=p["token"] as? String else{return}
                transfer.start(host:host,pin:pin,token:token,urls:selection,to:p["to"] as? [String] ?? [],download:p["id"] as? String)
            default: break
            }
            return
        }
        if let text=event.body as? String {
            if text=="phoneUpdate"{updates=true;return}
            if text=="haptic" { UIImpactFeedbackGenerator(style:.light).impactOccurred();return }
            if text=="disconnect" {reset();return}
            page=Self.tabs.contains(where:{$0.key==text}) ? text : "more"
            ready=true
            if openRemote {openRemote=false;select("remote")}
            UIDevice.current.isBatteryMonitoringEnabled=true
            let percent=Int(UIDevice.current.batteryLevel*100)
            web?.evaluateJavaScript("window.omniBattery?.(\(percent))")
        } else if let packet=event.body as? [String:String],let value=packet["value"] {
            var ok=false
            defer { web?.evaluateJavaScript(ok ? "window.omniAck(true)" : "window.omniAck(false)") }
            do {
                switch packet["op"] {
                case "begin":
                    clearExport()
                    let name=(value as NSString).lastPathComponent
                    guard !name.isEmpty,name != ".",name != ".." else{return}
                    let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
                    try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
                    let dest=dir.appendingPathComponent(name)
                    try Data().write(to:dest,options:.completeFileProtection)
                    fileURL=dest
                    output=try FileHandle(forWritingTo:dest)
                case "chunk":
                    guard let handle=output,let chunk=Data(base64Encoded:value) else{return}
                    try handle.write(contentsOf:chunk)
                case "finish":
                    guard let handle=output else{return}
                    try handle.close();output=nil;sharing=true
                case "abort": clearExport()
                default:return
                }
                ok=true
            } catch {clearExport()}
        }
    }
    func clearExport(){
        try? output?.close();output=nil
        if let file=fileURL {try? FileManager.default.removeItem(at:file.deletingLastPathComponent())}
        fileURL=nil
    }
}
struct IncomingSheet:View {
    @Environment(\.dismiss) var dismiss
    @ObservedObject var share:PhoneShare
    var body:some View{
        VStack(spacing:22){
            Image(systemName:"arrow.down.doc.fill").font(.largeTitle).foregroundStyle(.blue)
            Text(share.title).font(.title2.bold())
            ScrollView{Text(share.detail).multilineTextAlignment(.center).frame(maxWidth:.infinity)}.frame(maxHeight:160)
            if let value=share.fraction {ProgressView(value:value)}
            if share.waiting{Button("Accept"){share.approve()}.buttonStyle(.glassProminent)}
            Button(share.finished ? "Done":share.waiting ? "Decline":"Cancel"){share.stop();dismiss()}.buttonStyle(.glass)
        }.padding(24).presentationDetents([.medium,.large])
    }
}
