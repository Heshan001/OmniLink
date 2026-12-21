import Foundation
import SwiftUI
import CryptoKit
import Darwin

struct Destination:Identifiable {
    let id:String,ip:String,port:UInt16
    var tag:String {String(id.suffix(32))}
    var name:String {String(id.dropLast(35))}
    var kind:String {id.contains("-W-") ? "Windows" : id.contains("-A-") ? "Android" : "iPhone"}
}

@MainActor final class Nearby:NSObject,ObservableObject,NetServiceDelegate,NetServiceBrowserDelegate {
    static let alias:String={
        let prefs=UserDefaults.standard
        if let saved=prefs.string(forKey:"nearby.name"){return saved}
        let label=["Azure","Coral","Mint","Sky","Amber"].randomElement()!+"-"+["Finch","Fox","Panda","Otter","Owl"].randomElement()!+"-"+UUID().uuidString.prefix(6)
        prefs.set(String(label),forKey:"nearby.name")
        return String(label)
    }()
    static let type="_omnilink._tcp."
    @Published var devices=[Destination]()
    @Published var offer=false
    let incoming=PhoneShare()
    private var service:NetService?
    private var browser:NetServiceBrowser?
    private var pending=[String:NetService]()
    private var listener:DispatchSourceRead?
    private let key=P256.KeyAgreement.PrivateKey()
    private var ident:String {Self.alias+"-I-"+PhonePipe.tag(key.publicKey.x963Representation)}
    func start(){
        guard listener==nil else{return}
        var addr=sockaddr_in()
        addr.sin_family=sa_family_t(AF_INET);addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
        let fd=socket(AF_INET,SOCK_STREAM,0)
        guard fd>=0 else{return}
        var len=socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok=withUnsafeMutablePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){
                bind(fd,$0,len)==0 && listen(fd,6)==0 && getsockname(fd,$0,&len)==0
            }
        }
        guard ok,fcntl(fd,F_SETFL,O_NONBLOCK)==0 else{Darwin.close(fd);return}
        let source=DispatchSource.makeReadSource(fileDescriptor:fd,queue:.main)
        source.setCancelHandler{Darwin.close(fd)}
        source.setEventHandler{[weak self] in self?.acceptOne(fd)}
        listener=source;source.resume()
        let item=NetService(domain:"local.",type:Self.type,name:ident,port:Int32(UInt16(bigEndian:addr.sin_port)))
        service=item;item.publish()
        let finder=NetServiceBrowser();browser=finder;finder.delegate=self
        finder.searchForServices(ofType:Self.type,inDomain:"local.")
    }
    private var handshakes=0
    private func acceptOne(_ fd:Int32){
        var addr=sockaddr_in(),len=socklen_t(MemoryLayout<sockaddr_in>.size)
        let client=withUnsafeMutablePointer(to:&addr){p in p.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.accept(fd,$0,&len)}}
        guard client>=0 else{return}
        let n=addr.sin_addr.s_addr.bigEndian
        guard (!offer || incoming.finished),handshakes<4,n>>24==10 || n>>16==0xc0a8 || n>>20==0xac1,fcntl(client,F_SETFL,0)==0 else{Darwin.close(client);return}
        handshakes+=1
        let pipe=PhonePipe(),pair=key
        DispatchQueue.global().async {
            let result=try? pipe.incoming(fd:client,key:pair)
            DispatchQueue.main.async {
                self.handshakes-=1
                guard let result,(!self.offer || self.incoming.finished),self.listener != nil else{pipe.finish();return}
                self.incoming.receive("",accepted:(pipe,result.0,result.1))
                self.offer=true
            }
        }
    }
    func stop(){
        listener?.cancel();listener=nil;service?.stop();service=nil;browser?.stop();browser=nil
        for item in pending.values {item.stop()}
        pending.removeAll();devices=[]
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didFind service:NetService,moreComing:Bool){
        let name=service.name
        guard browser===self.browser,name != ident,name.range(of:"^[A-Za-z0-9-]{1,26}-[WIA]-[0-9a-f]{32}$",options:.regularExpression) != nil,pending.count<128 else{return}
        pending[name]=service;service.delegate=self;service.resolve(withTimeout:8)
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didRemove service:NetService,moreComing:Bool){
        guard browser===self.browser else{return}
        pending.removeValue(forKey:service.name)?.stop();devices.removeAll{$0.id==service.name}
    }
    func netService(_ sender:NetService,didNotResolve errorDict:[String:NSNumber]){
        DispatchQueue.main.asyncAfter(deadline:.now()+5){[weak self,weak sender] in
            guard let self,let sender,self.pending[sender.name]===sender else{return}
            sender.resolve(withTimeout:8)
        }
    }
    func netServiceDidResolveAddress(_ sender:NetService){
        guard pending[sender.name]===sender,let port=UInt16(exactly:sender.port),port>=1024 else{return}
        for data in sender.addresses ?? [] where data.count>=MemoryLayout<sockaddr_in>.size {
            var addr=data.withUnsafeBytes{$0.loadUnaligned(as:sockaddr_in.self)}
            guard addr.sin_family==AF_INET else{continue}
            let ip=String(cString:inet_ntoa(addr.sin_addr))
            devices.removeAll{$0.id==sender.name}
            devices.append(Destination(id:sender.name,ip:ip,port:port));return
        }
    }
}

struct NearbyPicker:View {
    @EnvironmentObject var nearby:Nearby
    let url:URL
    let send:([Destination])->Void
    let cancel:()->Void
    @State private var selected=Set<String>()
    var body:some View{
        let targets=nearby.devices.filter{selected.contains($0.id)}
        VStack(spacing:16){
            Text("Send nearby").font(.title2.bold())
            Text(url.lastPathComponent).lineLimit(2).font(.subheadline)
            Text("You appear as "+Nearby.alias).foregroundStyle(.secondary).font(.footnote)
            if nearby.devices.isEmpty {
                ProgressView().padding(.top,8)
                Text("Looking for OmniLink on this Wi-Fi…").font(.subheadline)
            } else {
                ScrollView{
                    ForEach(nearby.devices){peer in
                        Button{
                            if !selected.insert(peer.id).inserted {selected.remove(peer.id)}
                        }label:{
                            HStack{
                                Image(systemName:peer.kind=="Windows" ? "desktopcomputer":"iphone")
                                VStack(alignment:.leading){
                                    Text(peer.name).font(.headline)
                                    Text(peer.kind+" · "+peer.ip).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName:selected.contains(peer.id) ? "checkmark.circle.fill":"circle")
                            }.padding(12).background(.thinMaterial,in:.rect(cornerRadius:16))
                        }
                    }
                }.frame(maxHeight:230)
            }
            Button("Send to \(targets.count)"){send(targets)}.buttonStyle(.glassProminent).disabled(targets.isEmpty)
            HStack{
                Button("Phone QR"){send([])}
                Spacer()
                Button("Cancel",action:cancel)
            }.buttonStyle(.glass)
        }.padding(22).frame(maxWidth:420).background(.regularMaterial,in:.rect(cornerRadius:28)).padding()
    }
}
