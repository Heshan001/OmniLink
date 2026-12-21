import Foundation
import SwiftUI
import CryptoKit
import Darwin

@MainActor final class Nearby:NSObject,ObservableObject,NetServiceDelegate,NetServiceBrowserDelegate {
    static let alias:String={
        let prefs=UserDefaults.standard
        if let saved=prefs.string(forKey:"nearby.name"){return saved}
        let label=["Azure","Coral","Mint","Sky","Amber"].randomElement()!+"-"+["Finch","Fox","Panda","Otter","Owl"].randomElement()!+"-"+UUID().uuidString.prefix(6)
        prefs.set(String(label),forKey:"nearby.name")
        return String(label)
    }()
    static let type="_omnilink._tcp."
    @Published private(set) var devices=[Destination]()
    @Published var offer=false
    let incoming=PhoneShare()
    private var service:NetService?
    private var browser:NetServiceBrowser?
    private var pending=[String:NetService]()
    private var listener:DispatchSourceRead?
    private let key=P256.KeyAgreement.PrivateKey()
    private var ident:String {Self.alias+"-I-"+PhonePipe.tag(key.publicKey.x963Representation)}
    // Bonjour seeds direct presence. iPhone only sends unicast on the Wi-Fi subnet.
    private static let channel:UInt16=43783
    private var beacon:DispatchSourceRead?
    private var pulse:Timer?
    private var lastSeen=[String:TimeInterval]()
    private var lastAsked=[String:TimeInterval]()
    private var local:UInt32=0,mask:UInt32=0
    private var localPort:UInt16=0
    private var lastBrowse:TimeInterval=0
    private var advertised=false
    private var now:TimeInterval{ProcessInfo.processInfo.systemUptime}
    private func network(){
        var head:UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head)==0 else{return}
        defer{freeifaddrs(head)}
        var cursor=head
        local=0;mask=0
        while let item=cursor?.pointee{
            cursor=item.ifa_next
            guard String(cString:item.ifa_name)=="en0",let a=item.ifa_addr,let m=item.ifa_netmask,a.pointee.sa_family==AF_INET else{continue}
            local=a.withMemoryRebound(to:sockaddr_in.self,capacity:1){$0.pointee.sin_addr.s_addr.bigEndian}
            mask=m.withMemoryRebound(to:sockaddr_in.self,capacity:1){$0.pointee.sin_addr.s_addr.bigEndian}
            return
        }
    }
    private func allowed(_ ip:String)->Bool{
        var addr=in_addr()
        guard local != 0,mask != 0,inet_pton(AF_INET,ip,&addr)==1 else{return false}
        let v=addr.s_addr.bigEndian
        return (v>>24==10 || v>>16==0xc0a8 || v>>20==0xac1) && v != local && (v & mask)==(local & mask) && (v | mask) != UInt32.max && (v & ~mask) != 0
    }
    private func startBeacon(){
        guard beacon==nil else{return}
        var addr=sockaddr_in()
        addr.sin_family=sa_family_t(AF_INET);addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_port=Self.channel.bigEndian
        let fd=socket(AF_INET,SOCK_DGRAM,0)
        guard fd>=0 else{return}
        var one:Int32=1
        setsockopt(fd,SOL_SOCKET,SO_REUSEADDR,&one,socklen_t(MemoryLayout<Int32>.size))
        let ok=withUnsafePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){bind(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}
        }
        guard ok==0,fcntl(fd,F_SETFL,O_NONBLOCK)==0 else{Darwin.close(fd);return}
        let source=DispatchSource.makeReadSource(fileDescriptor:fd,queue:.main)
        source.setCancelHandler{Darwin.close(fd)}
        source.setEventHandler{[weak self] in self?.readBeacon(fd)}
        beacon=source;source.resume()
    }
    private func ping(_ ip:String,_ kind:String="Q"){
        guard let beacon,allowed(ip) else{return}
        if kind=="Q"{
            if let prior=lastAsked[ip],now-prior<2{return}
            guard lastAsked.count<128 else{return}
            lastAsked[ip]=now
        }
        var addr=sockaddr_in()
        addr.sin_family=sa_family_t(AF_INET);addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_port=Self.channel.bigEndian
        guard inet_pton(AF_INET,ip,&addr.sin_addr)==1 else{return}
        let data=Data("OL2 \(kind) \(ident) \(localPort)".utf8)
        _=withUnsafePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){dest in
                data.withUnsafeBytes{(bytes:UnsafeRawBufferPointer) in
                    Darwin.sendto(Int32(beacon.handle),bytes.baseAddress,bytes.count,0,dest,socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
        }
    }
    private func readBeacon(_ fd:Int32){
        var addr=sockaddr_in(),len=socklen_t(MemoryLayout<sockaddr_in>.size)
        var bytes=[UInt8](repeating:0,count:128)
        let count=withUnsafeMutablePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){src in Darwin.recvfrom(fd,&bytes,128,0,src,&len)}
        }
        guard count>0,count<128,UInt16(bigEndian:addr.sin_port)==Self.channel else{return}
        let ip=String(cString:inet_ntoa(addr.sin_addr))
        guard allowed(ip) else{return}
        let fields=String(decoding:bytes.prefix(count),as:UTF8.self).components(separatedBy:" ")
        guard fields.first=="OL2" else{return}
        if fields.count==3,fields[1]=="H",lastSeen.values.count>0,devices.contains(where:{$0.kind=="Windows" && $0.ip==ip && lastSeen[$0.id] != nil}){
            if !devices.contains(where:{$0.ip==fields[2]}){ping(fields[2])}
            return
        }
        guard fields.count==4,["Q","A","X"].contains(fields[1]),let port=UInt16(fields[3]),port>=1024,
              valid(fields[2]) else{return}
        let id=fields[2]
        if fields[1]=="X"{
            if let route=returns[id],route.until>now{return}
            devices.removeAll{$0.id==id && $0.ip==ip && $0.port==port}
            lastSeen.removeValue(forKey:id);return
        }
        if fields[1]=="Q"{ping(ip,"A")}
        verified[id]=nil
        remember(Destination(id:id,ip:ip,port:port),direct:true)
    }
    private func valid(_ name:String)->Bool{
        name != ident && name.range(of:"^[A-Za-z0-9-]{1,26}-[WIA]-[0-9a-f]{32}$",options:.regularExpression) != nil
    }
    private func remember(_ peer:Destination,direct:Bool){
        if lastSeen[peer.id] != nil && !direct{return}
        if devices.count>=128 && !devices.contains(where:{$0.id==peer.id}){return}
        if direct{lastSeen[peer.id]=now}
        if devices.contains(where:{$0.id==peer.id && $0.ip==peer.ip && $0.port==peer.port}){return}
        if let index=devices.firstIndex(where:{$0.id==peer.id || ($0.name==peer.name && $0.ip==peer.ip)}){
            devices[index]=peer
        }else{devices.append(peer)}
        if peer.kind=="Windows" && verified[peer.id]==nil{lookupPC(peer.ip,peer.port,peer.tag,seed:true)}
    }
    // Only query PCs discovered on this Wi-Fi. Check each new PC directly, one hop deep.
    private var verified=[String:TimeInterval]()
    private var queries=[String:PhonePipe]()
    private var lastLookup=[String:TimeInterval]()
    private func resetQueries(){
        closeReturns()
        for pipe in queries.values{pipe.cancel()}
        queries.removeAll();lastLookup.removeAll();verified.removeAll()
    }
    private func lookupPC(_ ip:String,_ port:UInt16,_ tag:String,seed:Bool){
        guard listener != nil,allowed(ip),port>=1024,queries[ip]==nil,queries.count<8,
              lastLookup.count<64,now-(lastLookup[ip] ?? -60)>6 else{return}
        if !seed && devices.contains(where:{$0.ip==ip && lastSeen[$0.id] != nil && verified[$0.id]==nil}){return}
        let pipe=PhonePipe()
        queries[ip]=pipe;lastLookup[ip]=now
        DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+4){[weak pipe] in pipe?.cancel()}
        DispatchQueue.global(qos:.utility).async{
            let rows=try? pipe.nearbyDirectory(ip:ip,port:port,tag:tag,includePeers:seed)
            DispatchQueue.main.async{[weak self] in
                guard let self,self.queries[ip]===pipe else{return}
                self.queries[ip]=nil
                guard self.allowed(ip),let rows,let id=rows.first,self.valid(id),id.hasSuffix("-W-"+tag) else{return}
                if !seed{
                    self.verified[id]=self.now
                    self.remember(Destination(id:id,ip:ip,port:port),direct:true)
                    self.ping(ip)
                    return
                }
                for row in rows.dropFirst().prefix(12){
                    let f=row.components(separatedBy:" ")
                    guard f.count==3,f[0] != ip,let p=UInt16(f[1]),
                          f[2].range(of:"^[0-9a-f]{32}$",options:.regularExpression) != nil else{continue}
                    self.lookupPC(f[0],p,f[2],seed:false)
                }
            }
        }
    }
    private func findMissingPCs(){
        lastLookup=lastLookup.filter{now-$0.value<6}
        verified=verified.filter{now-$0.value<16}
        for d in devices where d.kind=="Windows" && verified[d.id]==nil{
            lookupPC(d.ip,d.port,d.tag,seed:true)
        }
    }
    private func publish(){
        service?.stop()
        let item=NetService(domain:"local.",type:Self.type,name:ident,port:Int32(localPort))
        service=item;item.delegate=self;item.publish()
    }
    func netServiceDidPublish(_ sender:NetService){if sender===service{advertised=true}}
    func netService(_ sender:NetService,didNotPublish errorDict:[String:NSNumber]){
        if sender===service{advertised=false}
    }
    private func browse(){
        lastBrowse=now
        browser?.stop()
        for item in pending.values{item.stop()}
        pending.removeAll()
        let finder=NetServiceBrowser();browser=finder;finder.delegate=self
        finder.searchForServices(ofType:Self.type,inDomain:"local.")
    }
    // File-provider presentation can suspend the app. Ask the devices that
    // were on Overview to identify themselves again without tearing down Bonjour.
    func refreshRecipients(_ rows:[Destination]){
        guard listener != nil else{return}
        let previous=local
        network()
        if previous != local{
            resetQueries();devices=[];lastSeen.removeAll();advertised=false
            rescan();return
        }
        startBeacon()
        if browser==nil || (devices.isEmpty && now-lastBrowse>3){browse()}
        for peer in rows where allowed(peer.ip){
            if let route=returns[peer.id],route.until>now,route.ip==peer.ip{
                remember(Destination(id:peer.id,ip:route.ip,port:route.port),direct:true)
            }
            ping(peer.ip)
            if peer.kind=="Windows" && !devices.contains(where:{$0.id==peer.id}){
                lookupPC(peer.ip,peer.port,peer.tag,seed:false)
            }
        }
        findMissingPCs()
    }
    func rescan(){
        guard listener != nil else{return}
        let previous=local
        network()
        if previous != local{
            resetQueries();devices=[];lastSeen.removeAll();advertised=false
        }
        startBeacon()
        if !advertised && now-lastBrowse>4{publish()}
        if now-lastBrowse>2{browse()}
        findMissingPCs()
        for peer in devices{ping(peer.ip)}
    }
    private func tick(){
        let previous=local
        network()
        if previous != local{
            resetQueries();devices=[];lastSeen.removeAll();advertised=false;rescan();return
        }
        lastAsked=lastAsked.filter{now-$0.value<3}
        startBeacon()
        if !advertised && now-lastBrowse>6{publish()}
        if now-lastBrowse>32 || (devices.isEmpty && now-lastBrowse>10){browse()}
        let expired=Set(lastSeen.filter{now-$0.value>16}.keys)
        if !expired.isEmpty{devices.removeAll{expired.contains($0.id)};for id in expired{lastSeen[id]=nil}}
        findMissingPCs()
        for peer in devices{ping(peer.ip)}
    }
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
        localPort=UInt16(bigEndian:addr.sin_port)
        network();startBeacon();publish();browse()
        pulse=Timer.scheduledTimer(withTimeInterval:4,repeats:true){[weak self] _ in
            Task{@MainActor in self?.tick()}
        }
    }
    private var handshakes=0
    private var returns=[String:(pipe:PhonePipe,ip:String,port:UInt16,until:TimeInterval)]()
    private func closeReturns(){
        for route in returns.values{route.pipe.finish()}
        returns.removeAll()
    }
    func takeReturn(_ target:Destination)->PhonePipe?{
        guard let route=returns.removeValue(forKey:target.id) else{return nil}
        guard route.until>now,route.ip==target.ip,allowed(target.ip) else{route.pipe.finish();return nil}
        return route.pipe
    }
    private func registerReturn(_ pipe:PhonePipe,_ ip:String,_ id:String,_ port:UInt16){
        guard listener != nil,allowed(ip),valid(id),returns.count<12 || returns[id] != nil else{pipe.finish();return}
        returns[id]?.pipe.finish()
        returns[id]=(pipe,ip,port,now+14)
        remember(Destination(id:id,ip:ip,port:port),direct:true)
        DispatchQueue.main.asyncAfter(deadline:.now()+14){[weak self,weak pipe] in
            guard let self,let pipe,self.returns[id]?.pipe === pipe else{return}
            self.returns[id]=nil;pipe.finish()
        }
    }
    private func acceptOne(_ fd:Int32){
        var addr=sockaddr_in(),len=socklen_t(MemoryLayout<sockaddr_in>.size)
        let client=withUnsafeMutablePointer(to:&addr){p in p.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.accept(fd,$0,&len)}}
        guard client>=0 else{return}
        let n=addr.sin_addr.s_addr.bigEndian
        guard (!offer || incoming.finished),handshakes<4,n>>24==10 || n>>16==0xc0a8 || n>>20==0xac1,fcntl(client,F_SETFL,0)==0 else{Darwin.close(client);return}
        let remoteIP=String(cString:inet_ntoa(addr.sin_addr))
        handshakes+=1
        let pipe=PhonePipe(),pair=key
        DispatchQueue.global().async {
            let result=Result{try pipe.acceptNearby(fd:client,key:pair)}
            DispatchQueue.main.async {
                self.handshakes-=1
                guard case .success(let file)=result,self.listener != nil else{pipe.finish();return}
                if let (id,port)=pipe.returnPC{
                    self.registerReturn(pipe,remoteIP,id,port)
                    return
                }
                guard let file,(!self.offer || self.incoming.finished) else{pipe.finish();return}
                self.incoming.receive("",accepted:(pipe,file.0,file.1))
                self.offer=true
            }
        }
    }
    func stop(){
        for peer in devices{ping(peer.ip,"X")}
        resetQueries()
        pulse?.invalidate();pulse=nil;beacon?.cancel();beacon=nil
        advertised=false;lastSeen.removeAll();lastAsked.removeAll()
        listener?.cancel();listener=nil;service?.stop();service=nil;browser?.stop();browser=nil
        for item in pending.values {item.stop()}
        pending.removeAll();devices=[]
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didFind service:NetService,moreComing:Bool){
        let name=service.name
        guard browser===self.browser,valid(name),pending.count<128 else{return}
        pending[name]=service;service.delegate=self;service.resolve(withTimeout:8)
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didRemove service:NetService,moreComing:Bool){
        guard browser===self.browser else{return}
        pending.removeValue(forKey:service.name)?.stop()
        if lastSeen[service.name]==nil{devices.removeAll{$0.id==service.name}}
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
            guard allowed(ip) else{continue}
            verified[sender.name]=nil
            ping(ip);remember(Destination(id:sender.name,ip:ip,port:port),direct:false);return
        }
    }
}

struct NearbyPicker:View {
    @EnvironmentObject var nearby:Nearby
    let urls:[URL]
    @State private var review=false
    let send:([Destination])->Void
    let cancel:()->Void
    @State private var recipients:Recipients

    init(urls:[URL],initial:Recipients,send:@escaping([Destination])->Void,cancel:@escaping()->Void){
        self.urls=urls;self.send=send;self.cancel=cancel
        _recipients=State(initialValue:initial)
    }
    private func refresh(){
        recipients.merge(nearby.devices)
        nearby.refreshRecipients(recipients.rows)
    }
    var body:some View{
        let live=nearby.devices
        let targets=recipients.targets(in:live)
        let waiting = !recipients.selected.isEmpty && targets.isEmpty
        VStack(spacing:14){
            HStack{
                Text("Send nearby").font(.title2.bold())
                Spacer()
                Button("Refresh",systemImage:"arrow.clockwise"){refresh()}.labelStyle(.iconOnly)
            }
            if urls.count==1{
                Text(urls[0].lastPathComponent).lineLimit(2).font(.subheadline)
            }else{
                Button{review=true}label:{
                    Label(String(urls.count)+" files selected",systemImage:"doc.on.doc")
                    Image(systemName:"chevron.right").font(.caption)
                }.font(.subheadline.weight(.semibold))
                .sheet(isPresented:$review){
                    NavigationStack{
                        List(urls.indices,id:\.self){index in
                            Label(urls[index].lastPathComponent,systemImage:"doc")
                        }
                        .navigationTitle(String(urls.count)+" files")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar{Button("Done"){review=false}}
                    }.presentationDetents([.medium,.large])
                }
            }
            Text("You appear as "+Nearby.alias).foregroundStyle(.secondary).font(.footnote)
            if recipients.rows.isEmpty {
                ProgressView().padding(.top,8)
                Text("Looking for OmniLink on this Wi-Fi…").font(.subheadline)
            } else {
                RecipientRows(recipients:recipients,live:live){id in
                    recipients.toggle(id)
                    if !live.contains(where:{$0.id==id}){refresh()}
                }
            }
            Button(waiting ? "Waiting for devices" : "Send to "+String(targets.count)){
                let current=recipients.targets(in:nearby.devices)
                if !current.isEmpty{send(current)}else{refresh()}
            }.buttonStyle(.glassProminent).disabled(targets.isEmpty)
            HStack{
                Button(urls.count>1 ? "QR per file" : "Phone QR"){send([])}
                Spacer()
                Button("Cancel",action:cancel)
            }.buttonStyle(.glass)
        }.padding(22).frame(maxWidth:420).background(.regularMaterial,in:.rect(cornerRadius:28)).padding()
        .onAppear{refresh()}
        .onChange(of:nearby.devices){_,peers in recipients.merge(peers)}
    }
}
