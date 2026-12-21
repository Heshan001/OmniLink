import Foundation

struct Destination:Identifiable,Equatable {
    let id:String,ip:String,port:UInt16
    var tag:String {String(id.suffix(32))}
    var name:String {String(id.dropLast(35))}
    var kind:String {id.contains("-W-") ? "Windows" : id.contains("-A-") ? "Android" : "iPhone"}
}

// Retain the order and identity of recipients for one send, including time
// spent in Files or Photos. Old addresses are never used to send a file.
struct Recipients {
    private(set) var rows:[Destination]
    private(set) var selected=Set<String>()
    init(_ peers:[Destination],preferred:String?=nil){
        rows=peers
        if let preferred,peers.contains(where:{$0.id==preferred}){selected.insert(preferred)}
    }
    mutating func merge(_ live:[Destination]){
        for peer in live{
            if let i=rows.firstIndex(where:{$0.id==peer.id}){
                rows[i]=peer
            }else if let i=rows.firstIndex(where:{$0.name==peer.name && $0.ip==peer.ip}){
                // Restarted app, different key. Require a fresh tap.
                selected.remove(rows[i].id)
                rows[i]=peer
            }else if rows.count<128{rows.append(peer)}
        }
    }
    mutating func toggle(_ id:String){
        if !selected.insert(id).inserted{selected.remove(id)}
    }
    func targets(in live:[Destination])->[Destination]{
        let matches=live.filter{selected.contains($0.id)}
        return matches.count==selected.count ? matches : []
    }
}
