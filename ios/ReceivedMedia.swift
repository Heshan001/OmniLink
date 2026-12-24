import Foundation
import Photos
import UniformTypeIdentifiers

enum ReceivedMedia {
    private static let key = "direct.saveToPhotos"
    static var enabled: Bool { UserDefaults.standard.bool(forKey: key) }
    static var access: PHAuthorizationStatus { PHPhotoLibrary.authorizationStatus(for: .addOnly) }
    static var blocked: Bool { access == .denied || access == .restricted }

    @MainActor static func toggle() async {
        if enabled {
            UserDefaults.standard.set(false, forKey: key)
            return
        }
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        UserDefaults.standard.set(status == .authorized || status == .limited, forKey: key)
    }

    static func kind(_ name: String) -> PHAssetResourceType? {
        guard let type = UTType(filenameExtension: (name as NSString).pathExtension.lowercased()) else { return nil }
        if type.conforms(to: .image) { return .photo }
        if type.conforms(to: .movie) { return .video }
        return nil
    }

    // Only call with a completed file in Documents. PhotoKit validates the resource
    // and copies it, so a rejected import never affects the original or the sender.
    static func save(_ url: URL, optedIn: Bool, status: PHAuthorizationStatus,
                     add: (URL, PHAssetResourceType) async throws -> Void) async -> String? {
        guard optedIn, let resource = kind(url.lastPathComponent) else { return nil }
        guard status == .authorized || status == .limited else {
            return "Photos access is off. Check Settings → Apps → OmniLink → Photos."
        }
        do {
            try await add(url, resource)
            return "Added to Photos"
        } catch {
            return "Couldn’t add to Photos. Check the file format and free space."
        }
    }

    static func save(_ url: URL) async -> String? {
        guard enabled else { return nil }
        return await save(url, optedIn: true, status: access) { file, kind in
            try await PHPhotoLibrary.shared().performChanges {
                let options = PHAssetResourceCreationOptions()
                options.shouldMoveFile = false
                PHAssetCreationRequest.forAsset().addResource(with: kind, fileURL: file, options: options)
            }
        }
    }
}
