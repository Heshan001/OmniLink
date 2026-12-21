import SwiftUI
import CryptoKit

enum BuildInfo {
    static let version=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "Unknown"
    static let base="https://omnilink-beryl.vercel.app"
    static func latest()async throws->Release{
            let request=URLRequest(url:URL(string:BuildInfo.base+"/mobile.json")!,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
            let (data,response)=try await URLSession.shared.data(for:request)
            guard (response as? HTTPURLResponse)?.statusCode==200 else {throw URLError(.badServerResponse)}
            let next=try JSONDecoder().decode(BuildInfo.Release.self,from:data)
            guard next.version.range(of:#"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$"#,options:.regularExpression) != nil,next.ios.count==64 else {throw URLError(.badServerResponse)}
            return next
    }
    struct Release:Decodable {
        let version:String
        let ios:String
    }
}
struct MobileUpdate:View {
    @Environment(\.dismiss) var dismiss
    @State private var release:BuildInfo.Release?
    @State private var download:URL?
    @State private var busy=false
    @State private var message="Checking for updates…"
    var body:some View {
        NavigationStack {
            VStack(spacing:20){
                Image(systemName:"arrow.down.circle.fill").font(.system(size:58)).foregroundStyle(.blue)
                Text("OmniLink "+BuildInfo.version).font(.title2.bold())
                Text(message).multilineTextAlignment(.center)
                if busy {ProgressView()}
                else if let url=download {
                    ShareLink(item:url){Label("Open in signing app or save",systemImage:"square.and.arrow.up")}.buttonStyle(.glassProminent)
                } else if let release {
                    Button("Download IPA · "+release.version){Task{await fetch(release)}}.buttonStyle(.glassProminent)
                } else {
                    Button("Check again"){Task{await check()}}.buttonStyle(.glass)
                }
                Text("This IPA is unsigned. Sign it with your own certificate and install it with your signing app.").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }.padding(22).navigationTitle("Software updates").navigationBarTitleDisplayMode(.inline)
                .toolbar{Button("Done"){dismiss()}}
        }.task{await check()}
    }
    private func check()async{
        guard !busy else{return}
        busy=true;defer{busy=false}
        do {
            let next=try await BuildInfo.latest()
            if next.version.compare(BuildInfo.version,options:.numeric) == .orderedDescending{
                release=next;message="Version "+next.version+" is available."
            }else {message="You’re up to date."}
        }catch {message="Could not check for updates. Check your internet connection and try again."}
    }
    private func fetch(_ release:BuildInfo.Release)async{
        guard !busy else{return}
        busy=true;defer{busy=false}
        message="Downloading and verifying IPA…"
        do{
            let name="OmniLink-iOS-"+release.version+"-unsigned.ipa"
            let (file,response)=try await URLSession.shared.download(from:URL(string:BuildInfo.base+"/downloads/"+name)!)
            guard (response as? HTTPURLResponse)?.statusCode==200,
                  SHA256.hash(data:try Data(contentsOf:file,options:.mappedIfSafe)).map({String(format:"%02x",$0)}).joined()==release.ios else {throw URLError(.cannotDecodeContentData)}
            let target=FileManager.default.temporaryDirectory.appendingPathComponent(name)
            if FileManager.default.fileExists(atPath:target.path){try FileManager.default.removeItem(at:target)}
            try FileManager.default.moveItem(at:file,to:target)
            download=target;message="IPA verified. Open it in your signing app to complete the update."
        }catch{message="Could not download a verified IPA. Please try again."}
    }
}
