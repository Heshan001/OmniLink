import SwiftUI
import AppKit

@main struct RecipientLayout{
    @MainActor static func main() throws{
        _=NSApplication.shared
        let peers=[
            Destination(id:"Ocean-Hawk-001122-W-"+String(repeating:"1",count:32),ip:"192.168.1.4",port:4184),
            Destination(id:"Lime-Falcon-334455-W-"+String(repeating:"2",count:32),ip:"192.168.1.3",port:52166)
        ]
        var selected=Recipients(peers)
        for peer in peers{selected.toggle(peer.id)}
        for width in [320,393]{
            let content=RecipientRows(recipients:selected,live:peers,toggle:{_ in})
                .environment(\.font,.system(size:17))
                .padding(22).frame(width:CGFloat(width)-32)
                .background(Color(white:0.93))
            let renderer=ImageRenderer(content:content)
            renderer.scale=2
            guard let image=renderer.cgImage else{fatalError("Could not render recipient rows")}
            let bitmap=NSBitmapImageRep(cgImage:image)
            let png=bitmap.representation(using:.png,properties:[:])!
            try png.write(to:URL(fileURLWithPath:"recipients-\(width).png"))
            print("SwiftUI recipient view at \(width) points rendered")
        }
    }
}
