import AppKit
for scale in [2,3] {
    let size=NSSize(width:CGFloat(60*scale),height:CGFloat(60*scale))
    let image=NSImage(size:size)
    image.lockFocus()
    NSGradient(starting:NSColor.systemCyan,ending:NSColor.systemIndigo)!.draw(in:NSRect(origin:.zero,size:size),angle:-60)
    let symbol=NSImage(systemSymbolName:"link",accessibilityDescription:nil)!
    let config=NSImage.SymbolConfiguration(paletteColors:[.white])
    let s=CGFloat(scale)
    symbol.withSymbolConfiguration(config)!.draw(in:NSRect(x:9*s,y:10*s,width:42*s,height:40*s))
    image.unlockFocus()
    let bitmap=NSBitmapImageRep(data:image.tiffRepresentation!)!
    try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]+"/Icon@\(scale)x.png"))
}
