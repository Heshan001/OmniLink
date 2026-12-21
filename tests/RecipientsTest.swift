import Foundation

@main struct RecipientsTest{
    static func main(){
        let laptop=Destination(id:"Blue-Lynx-A00001-W-"+String(repeating:"a",count:32),ip:"192.168.1.4",port:4184)
        let desktop=Destination(id:"Gold-Falcon-B00002-W-"+String(repeating:"b",count:32),ip:"192.168.1.3",port:52166)
        let both=[laptop,desktop]
        var selection=Recipients(both,preferred:laptop.id)
        precondition(selection.targets(in:both)==[laptop])
        selection.toggle(desktop.id)
        for visible in [[laptop],[desktop],[]]{
            selection.merge(visible)
            precondition(selection.rows==both && selection.selected.count==2)
            precondition(selection.targets(in:visible).isEmpty)
        }
        let fresh=Destination(id:laptop.id,ip:laptop.ip,port:57290)
        selection.merge([desktop,fresh])
        precondition(selection.rows==[fresh,desktop])
        precondition(selection.targets(in:[fresh,desktop])==[fresh,desktop])
        let restart=Destination(id:laptop.name+"-W-"+String(repeating:"c",count:32),ip:laptop.ip,port:57012)
        selection.merge([desktop,restart])
        precondition(selection.rows==[restart,desktop])
        precondition(selection.selected==[desktop.id])
        print("Two Windows recipients retained through picker, partial and empty refreshes, endpoint changes and a PC restart")
    }
}
