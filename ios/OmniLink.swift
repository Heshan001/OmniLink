import SwiftUI
import WebKit
import CryptoKit
import Security

@main
struct OmniLink: App {
    @StateObject private var client = Client()
    @State private var link = ""
    @State private var showInput = false

    var body: some Scene {
        WindowGroup {
            ZStack {
                LinearGradient(colors: [Color(red: 0.90, green: 0.96, blue: 1), Color(red: 0.66, green: 0.81, blue: 1), Color(red: 0.88, green: 0.84, blue: 1)], startPoint: .topLeading, endPoint: .bottomTrailing)
                    .ignoresSafeArea()
                if let view = client.web {
                    Browser(view: view)
                        .id(ObjectIdentifier(view))
                        .safeAreaInset(edge: .bottom, spacing: 0) {
                            if client.ready { bar } else { Button("Back to pairing") { client.reset(); link = "" }.buttonStyle(.glass).padding(8) }
                        }
                } else {
                    VStack(spacing: 20) {
                        Image(systemName: "link")
                            .font(.system(size: 45, weight: .medium)).foregroundStyle(.white)
                            .frame(width: 94, height: 94)
                            .background(.blue.gradient, in: .rect(cornerRadius: 26))
                        Text("OmniLink").font(.largeTitle.bold())
                        Text("On Windows, choose Pair device. Scan the code with your iPhone camera on the same Wi-Fi.")
                            .multilineTextAlignment(.center).foregroundStyle(.secondary)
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
                    }.padding(32).environment(\.colorScheme, .light)
                }
            }
            .onOpenURL { url in
                guard url.scheme == "omnilink" else { return }
                client.reset()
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
    @Published var sharing = false
    private(set) var fileURL: URL?
    private var buffer = Data()
    private var host = ""
    private var pin = ""
    func reset() {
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
        config.userContentController.add(self,name:"omni")
        let view=WKWebView(frame:.zero,configuration:config)
        view.navigationDelegate=self
        view.scrollView.contentInsetAdjustmentBehavior = .never
        web=view
        view.load(URLRequest(url:endpoint))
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
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        guard webView === web else {return}
        reset();message="Connection failed. Check local network access and scan a new code."
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive event:WKScriptMessage) {
        guard event.frameInfo.isMainFrame,event.frameInfo.securityOrigin.host==host else {return}
        if let text=event.body as? String {
            if text=="disconnect" {reset();return}
            page=Self.tabs.contains(where:{$0.key==text}) ? text : "more"
            ready=true
            UIDevice.current.isBatteryMonitoringEnabled=true
            let percent=Int(UIDevice.current.batteryLevel*100)
            web?.evaluateJavaScript("window.omniBattery?.(\(percent))")
        } else if let packet=event.body as? [String:String],let value=packet["value"] {
            switch packet["op"] {
            case "begin":
                clearExport()
                let name=(value as NSString).lastPathComponent
                guard !name.isEmpty, name != ".",name != ".." else{return}
                let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
                do {try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true);fileURL=dir.appendingPathComponent(name)}catch{return}
            case "chunk":
                if let chunk=Data(base64Encoded:value), buffer.count+chunk.count<=134217728 {buffer.append(chunk)}else{clearExport()}
            case "finish":
                guard let url=fileURL else{return}
                do {try buffer.write(to:url,options:.completeFileProtection);buffer.removeAll();sharing=true}catch{clearExport()}
            default:break
            }
        }
    }
    func clearExport(){
        if let file=fileURL {try? FileManager.default.removeItem(at:file.deletingLastPathComponent())}
        fileURL=nil;buffer.removeAll()
    }
}
