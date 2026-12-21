import Foundation
import CryptoKit
import Darwin

struct PhoneFile {
    let name: String
    let bytes: Int64
    init(_ raw: String, _ count: Int64) throws {
        let safe = raw.replacingOccurrences(of: #"[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]"#, with:"_",options:.regularExpression)
            .trimmingCharacters(in:.whitespacesAndNewlines)
        guard !safe.allSatisfy({$0 == "."}), safe.utf8.count <= 255, count >= 0 else { throw PipeError.file }
        name=safe
        bytes=count
    }
}
enum PipeError: Error { case network, file, invalidCode, expired, cancelled }

// Wire format shared with Android PhonePipe. Only the worker closes descriptors.
// Cancellation interrupts blocking I/O but never recycles a descriptor under a worker.
final class PhonePipe {
    private let lock=NSLock()
    private var descriptors=Set<Int32>()
    private var stopped=false
    private var peer:Int32 = -1
    private var sequence:UInt64=0
    private var key=SymmetricKey(size:.bits256)
    private let block=256*1024
    typealias Progress=(Int64,Int64)->Void
    func cancel(){
        lock.lock();defer{lock.unlock()}
        stopped=true
        for fd in descriptors { _=Darwin.shutdown(fd,SHUT_RDWR) }
    }
    private func track(_ fd:Int32)throws ->Int32{
        guard fd >= 0 else {throw PipeError.network}
        lock.lock();defer{lock.unlock()}
        if stopped {Darwin.close(fd);throw PipeError.cancelled}
        descriptors.insert(fd)
        var one:Int32=1
        setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&one,socklen_t(MemoryLayout<Int32>.size))
        return fd
    }
    private func closeFD(_ fd:Int32){
        lock.lock();defer{lock.unlock()}
        if descriptors.remove(fd) != nil {Darwin.close(fd)}
    }
    func finish(){
        lock.lock();defer{lock.unlock()}
        for fd in descriptors {Darwin.close(fd)}
        descriptors.removeAll()
    }
    private func timeout(_ seconds:Int){
        var t=timeval(tv_sec:seconds,tv_usec:0)
        setsockopt(peer,SOL_SOCKET,SO_RCVTIMEO,&t,socklen_t(MemoryLayout<timeval>.size))
        setsockopt(peer,SOL_SOCKET,SO_SNDTIMEO,&t,socklen_t(MemoryLayout<timeval>.size))
    }
    private func rawWrite(_ data:Data)throws{
        try data.withUnsafeBytes { (ptr:UnsafeRawBufferPointer) in
            var offset=0
            while offset<ptr.count {
                let n=Darwin.send(peer,ptr.baseAddress!.advanced(by:offset),ptr.count-offset,0)
                if n<0 && errno==EINTR {continue}
                guard n>0 else {throw PipeError.network}
                offset+=n
            }
        }
    }
    private func rawRead(_ count:Int)throws ->Data{
        var data=Data(count:count)
        try data.withUnsafeMutableBytes { (ptr:UnsafeMutableRawBufferPointer) in
            var offset=0
            while offset<count {
                let n=Darwin.recv(peer,ptr.baseAddress!.advanced(by:offset),count-offset,0)
                if n<0 && errno==EINTR {continue}
                guard n>0 else {throw PipeError.network}
                offset+=n
            }
        }
        return data
    }
    private func handshake(_ secret:Data,sending:Bool)throws{
        timeout(10)
        var one:Int32=1
        setsockopt(peer,Int32(IPPROTO_TCP),TCP_NODELAY,&one,socklen_t(MemoryLayout<Int32>.size))
        let local=SymmetricKey(size:.bits256).withUnsafeBytes{ Data($0) }
        try rawWrite(local)
        let remote=try rawRead(32)
        let both=sending ? local+remote : remote+local
        key=SymmetricKey(data:Data(HMAC<SHA256>.authenticationCode(for:both,using:SymmetricKey(data:secret))))
        sequence=0
        if sending {try expect(1)} else {try write(Data([1]))}
        timeout(120)
    }
    private func nonce()throws ->AES.GCM.Nonce{
        defer{sequence+=1}
        return try AES.GCM.Nonce(data:Data(count:4)+withUnsafeBytes(of:sequence.bigEndian){Data($0)})
    }
    private func write(_ bytes:Data)throws{
        let sealed=try AES.GCM.seal(bytes,using:key,nonce:nonce())
        let count=UInt32(bytes.count+16).bigEndian
        try rawWrite(withUnsafeBytes(of:count){Data($0)}+sealed.ciphertext+sealed.tag)
    }
    private func read(_ maxCount:Int)throws ->Data{
        let n=try rawRead(4).reduce(0){($0<<8)|Int($1)}
        guard n>=17,n<=maxCount+16 else {throw PipeError.network}
        let bytes=try rawRead(n)
        let box=try AES.GCM.SealedBox(nonce:nonce(),ciphertext:bytes.dropLast(16),tag:bytes.suffix(16))
        return try AES.GCM.open(box,using:key)
    }
    private func expect(_ value:UInt8)throws{
        guard try read(1)==Data([value]) else {throw PipeError.network}
    }
    private static func address(_ ip:String,_ port:UInt16)throws ->sockaddr_in{
        var addr=sockaddr_in()
        addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family=sa_family_t(AF_INET)
        addr.sin_port=port.bigEndian
        guard inet_pton(AF_INET,ip,&addr.sin_addr)==1 else {throw PipeError.invalidCode}
        let n=addr.sin_addr.s_addr.bigEndian
        guard n>>24==10 || n>>16==0xc0a8 || n>>20==0xac1 else {throw PipeError.invalidCode}
        return addr
    }
    static func wifi()throws ->String{
        var head:UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head)==0 else {throw PipeError.network}
        defer{freeifaddrs(head)}
        var cursor=head
        while let item=cursor?.pointee {
            cursor=item.ifa_next
            guard String(cString:item.ifa_name)=="en0",let addr=item.ifa_addr,Int32(addr.pointee.sa_family)==AF_INET else {continue}
            var buf=[CChar](repeating:0,count:Int(INET_ADDRSTRLEN))
            if getnameinfo(addr,socklen_t(addr.pointee.sa_len),&buf,socklen_t(buf.count),nil,0,NI_NUMERICHOST)==0 {return String(cString:buf)}
        }
        throw PipeError.network
    }
    func send(ip:String,file:PhoneFile,source:FileHandle,offer:(String)->Void,progress:Progress)throws{
        var addr=try Self.address(ip,0)
        let server=try track(socket(AF_INET,SOCK_STREAM,0))
        var len=socklen_t(MemoryLayout<sockaddr_in>.size)
        let status=withUnsafeMutablePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){ ptr -> Int32 in
                guard Darwin.bind(server,ptr,len)==0,listen(server,2)==0 else{return -1}
                return getsockname(server,ptr,&len)
            }
        }
        guard status==0 else {throw PipeError.network}
        let secret=SymmetricKey(size:.bits256).withUnsafeBytes{Data($0)}
        let token=secret.map{String(format:"%02x",$0)}.joined()
        offer("omnilink://send/\(ip)/\(UInt16(bigEndian:addr.sin_port))/\(token)")
        let deadline=ProcessInfo.processInfo.systemUptime+120
        while true {
            lock.lock();let stop=stopped;lock.unlock()
            if stop {throw PipeError.cancelled}
            guard ProcessInfo.processInfo.systemUptime<deadline else {throw PipeError.expired}
            var pollFD=pollfd(fd:server,events:Int16(POLLIN),revents:0)
            if poll(&pollFD,1,500)==0 {continue}
            peer=try track(accept(server,nil,nil))
            do {try handshake(secret,sending:true);break}
            catch {closeFD(peer)}
        }
        closeFD(server)
        try push(file,source,progress)
    }
    private func push(_ file:PhoneFile,_ source:FileHandle,_ progress:Progress)throws{
        try write(withUnsafeBytes(of:file.bytes.bigEndian){Data($0)}+Data(file.name.utf8))
        try expect(2)
        var done:Int64=0
        progress(0,file.bytes)
        while done<file.bytes {
            guard let data=try source.read(upToCount:min(block,Int(file.bytes-done))),!data.isEmpty else {throw PipeError.file}
            try write(data)
            done+=Int64(data.count);progress(done,file.bytes)
        }
        try expect(3)
    }
    func connect(_ code:String)throws ->PhoneFile{
        guard code.hasPrefix("omnilink://send/") else {throw PipeError.invalidCode}
        let fields=code.dropFirst("omnilink://send/".count).components(separatedBy:"/")
        guard fields.count==3,let port=UInt16(fields[1]),port>=1024,fields[2].utf8.count==64,
              fields[2].utf8.allSatisfy({(48...57).contains($0)||(97...102).contains($0)}) else {throw PipeError.invalidCode}
        var addr=try Self.address(fields[0],port)
        let hex=Array(fields[2])
        var secret=Data()
        for i in stride(from:0,to:64,by:2){guard let b=UInt8(String(hex[i...i+1]),radix:16) else{throw PipeError.invalidCode};secret.append(b)}
        peer=try track(socket(AF_INET,SOCK_STREAM,0))
        timeout(15)
        let status=withUnsafePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.connect(peer,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}
        }
        guard status==0 else {throw PipeError.network}
        try handshake(secret,sending:false)
        return try metadata()
    }
    private func metadata()throws ->PhoneFile{
        let meta=try read(263)
        guard meta.count>8,let name=String(data:meta.dropFirst(8),encoding:.utf8) else {throw PipeError.file}
        return try PhoneFile(name,meta.prefix(8).reduce(Int64(0)){($0<<8)|Int64($1)})
    }
    func receive(file:PhoneFile,dest:FileHandle,progress:Progress)throws{
        try write(Data([2]))
        var done:Int64=0
        progress(0,file.bytes)
        while done<file.bytes {
            let part=try read(min(block,Int(file.bytes-done)))
            try dest.write(contentsOf:part)
            done+=Int64(part.count);progress(done,file.bytes)
        }
        try dest.synchronize()
    }
    static func tag(_ data:Data)->String {SHA256.hash(data:data).prefix(16).map{String(format:"%02x",$0)}.joined()}
    private var remoteTag=""
    private func exchange(_ local:P256.KeyAgreement.PrivateKey,sending:Bool,expected:String?,discovery:Bool=false)throws {
        timeout(discovery ? 3 : 8)
        if !discovery{try rawWrite(local.publicKey.x963Representation)}
        let other=try rawRead(65)
        remoteTag=Self.tag(other)
        if let expected, remoteTag != expected {throw PipeError.network}
        let secret=try local.sharedSecretFromKeyAgreement(with:P256.KeyAgreement.PublicKey(x963Representation:other))
        if discovery{try rawWrite(local.publicKey.x963Representation)}
        try handshake(secret.withUnsafeBytes{Data($0)},sending:sending)
    }
    // A discovery query reads the PC key before sending any bytes. It never offers a file.
    func nearbyDirectory(ip:String,port:UInt16,tag:String,includePeers:Bool)throws ->[String]{
        defer{finish()}
        var addr=try Self.address(ip,port)
        peer=try track(socket(AF_INET,SOCK_STREAM,0))
        timeout(3)
        let status=withUnsafePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.connect(peer,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}
        }
        guard status==0 else{throw PipeError.network}
        try exchange(P256.KeyAgreement.PrivateKey(),sending:true,expected:tag,discovery:true)
        timeout(3)
        try write(Data((includePeers ? "?nearby" : "?self").utf8))
        let data=try read(1024)
        guard let text=String(data:data,encoding:.ascii) else{throw PipeError.network}
        return text.components(separatedBy:"\n")
    }
    func nearbySend(ip:String,port:UInt16,tag:String,name:String,file:PhoneFile,source:FileHandle,progress:Progress)throws{
        var addr=try Self.address(ip,port)
        peer=try track(socket(AF_INET,SOCK_STREAM,0))
        timeout(10)
        let status=withUnsafePointer(to:&addr){p in
            p.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.connect(peer,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}
        }
        guard status==0 else{throw PipeError.network}
        try exchange(P256.KeyAgreement.PrivateKey(),sending:true,expected:tag)
        try write(Data(name.utf8))
        try push(file,source,progress)
    }
    // The PC has already dialled this listener and proved its advertised identity.
    // Leave the same channel open for a single user-initiated send in return.
    private(set) var returnPC:(String,UInt16)?
    func sendBack(name:String,file:PhoneFile,source:FileHandle,progress:Progress)throws{
        guard returnPC != nil else{throw PipeError.network}
        returnPC=nil
        try write(Data(name.utf8))
        try push(file,source,progress)
    }
    func incoming(fd:Int32,key:P256.KeyAgreement.PrivateKey)throws->(String,PhoneFile){
        guard let offer=try acceptNearby(fd:fd,key:key) else{throw PipeError.network}
        return offer
    }
    func acceptNearby(fd:Int32,key:P256.KeyAgreement.PrivateKey)throws->(String,PhoneFile)?{
        peer=try track(fd)
        try exchange(key,sending:false,expected:nil)
        timeout(6)
        guard let name=String(data:try read(26),encoding:.utf8) else{throw PipeError.network}
        if name=="?return"{
            let fields=String(decoding:try read(80),as:UTF8.self).components(separatedBy:" ")
            guard fields.count==2,fields[0].range(of:"^[A-Za-z0-9-]{1,26}-W-"+remoteTag+"$",options:.regularExpression) != nil,
                  let port=UInt16(fields[1]),port>=1024 else{throw PipeError.network}
            returnPC=(fields[0],port)
            timeout(120)
            try write(Data([4]))
            return nil
        }
        timeout(120)
        guard name.range(of:"^[A-Za-z0-9-]{1,26}$",options:.regularExpression) != nil else{throw PipeError.network}
        return (name,try metadata())
    }
    func saved()throws{try write(Data([3]))}
}
