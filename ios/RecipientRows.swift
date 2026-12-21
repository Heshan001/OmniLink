import SwiftUI

struct RecipientRows:View {
    let recipients:Recipients
    let live:[Destination]
    let toggle:(String)->Void

    private var rows:some View{
        VStack(spacing:9){
            ForEach(recipients.rows){peer in
                let ready=live.contains(where:{$0.id==peer.id})
                let selected=recipients.selected.contains(peer.id)
                Button{toggle(peer.id)}label:{
                    HStack(spacing:10){
                        Image(systemName:peer.kind=="Windows" ? "desktopcomputer":"iphone")
                            .frame(width:28,height:34).foregroundStyle(.blue)
                        VStack(alignment:.leading,spacing:4){
                            Text(peer.name).font(.headline).lineLimit(2)
                            Text((ready ? peer.kind : "Reconnecting…")+" · "+peer.ip)
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength:2)
                        Image(systemName:selected ? "checkmark.circle.fill":"circle")
                            .font(.title3).foregroundStyle(.blue)
                    }.padding(12).frame(maxWidth:.infinity,minHeight:64)
                    .background(.thinMaterial,in:.rect(cornerRadius:16))
                    .overlay{RoundedRectangle(cornerRadius:16).stroke(.blue.opacity(selected ? 0.8 : 0),lineWidth:1.5)}
                    .contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
            }
        }.fixedSize(horizontal:false,vertical:true)
    }
    var body:some View{
        VStack(spacing:8){
            HStack{
                Text("Nearby devices · "+String(live.count))
                Spacer()
                if !recipients.selected.isEmpty{Text(String(recipients.selected.count)+" selected")}
            }.font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            ViewThatFits(in:.vertical){
                rows
                ScrollView{rows}.scrollIndicators(.visible)
            }.frame(maxHeight:260,alignment:.top)
        }
    }
}
