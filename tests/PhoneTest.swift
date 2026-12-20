import Foundation

@main struct PhoneTest {
    static func main() throws {
        let pipe=PhonePipe()
        defer {pipe.finish()}
        if CommandLine.arguments[1]=="send" {
            let input=FileHandle(forReadingAtPath:"input")!
            let bytes=try input.seekToEnd()
            try input.seek(toOffset:0)
            try pipe.send(ip:CommandLine.arguments[2],file:PhoneFile("සිංහල 🌍.bin",Int64(bytes)),source:input,
                          offer:{try! $0.write(toFile:"offer",atomically:true,encoding:.utf8)},progress:{_,_ in})
        } else {
            let info=try pipe.connect(String(contentsOfFile:"offer",encoding:.utf8))
            precondition(info.name=="සිංහල 🌍.bin")
            FileManager.default.createFile(atPath:"output",contents:nil)
            let handle=FileHandle(forWritingAtPath:"output")!
            try pipe.receive(file:info,dest:handle,progress:{_,_ in})
            try handle.close()
            try pipe.saved()
        }
    }
}
