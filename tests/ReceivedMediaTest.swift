import Foundation
import Photos

@main struct ReceivedMediaTest {
    static func main() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        var imports = [PHAssetResourceType]()
        let bytes = Data([1, 2, 3])
        for name in ["IMG.JPG", "test.heic", "video.MOV", "two.mp4", "photo.jpg.pdf", "voice.m4a", "noextension"] {
            let file = dir.appendingPathComponent(name)
            try bytes.write(to: file)
            for (enabled,status) in [(false,PHAuthorizationStatus.authorized),(true,.denied),(true,.restricted),(true,.authorized)] {
                let result = await ReceivedMedia.save(file,optedIn: enabled,status: status) { url, kind in
                    precondition(url == file && enabled && status == .authorized)
                    imports.append(kind)
                    if name == "two.mp4" { throw CocoaError(.fileWriteOutOfSpace) }
                }
                if name == "two.mp4" && enabled && status == .authorized {
                    precondition(result?.contains("Couldn’t") == true)
                }
            }
            let intact = try Data(contentsOf: file)
            precondition(intact == bytes)
        }
        precondition(imports == [.photo,.photo,.video,.video])
        print("Gallery routing, denial, disabled, import failure and original preservation passed")
    }
}
