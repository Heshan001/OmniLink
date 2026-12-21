import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

// One picker for both the local dashboard and the paired Windows session.
@MainActor final class ImportFiles: ObservableObject {
    enum Source:String,Identifiable {
        case files,photos
        var id:String {rawValue}
    }
    @Published var choose=false
    @Published var source:Source?
    @Published var preparing=false
    @Published var error=""
    private(set) var multiple=false
    private var selection:(([URL])->Void)?
    private var request=UUID()
    private static let folder=FileManager.default.temporaryDirectory.appendingPathComponent("OmniLink-Picks",isDirectory:true)
    init(){try? FileManager.default.removeItem(at:Self.folder)}
    func begin(multiple:Bool,selected:@escaping([URL])->Void){
        guard !preparing,source==nil else{return}
        self.multiple=multiple;selection=selected;choose=true;request=UUID()
    }
    func reset(){
        request=UUID();selection=nil;preparing=false;choose=false;source=nil
    }
    func finish(_ urls:[URL]){
        source=nil;preparing=false
        let callback=selection;selection=nil
        if !urls.isEmpty {callback?(urls)}
    }
    func importPhotos(_ items:[PHPickerResult]){
        source=nil
        guard !items.isEmpty else {finish([]);return}
        preparing=true
        let id=request
        Task {
            var urls=[URL]()
            do {
                for item in items {
                    let provider=item.itemProvider
                    guard let type=provider.registeredTypeIdentifiers.first(where:{
                        guard let t=UTType($0) else{return false}
                        return t.conforms(to:.movie)||t.conforms(to:.image)
                    }) else {throw CocoaError(.fileReadUnsupportedScheme)}
                    // Photo providers delete their URL when the completion handler returns.
                    let dir=Self.folder.appendingPathComponent(UUID().uuidString,isDirectory:true)
                    let copy:URL=try await withCheckedThrowingContinuation { continuation in
                        provider.loadFileRepresentation(forTypeIdentifier:type){ url,problem in
                            do {
                                guard let url else {throw problem ?? CocoaError(.fileReadUnknown)}
                                try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
                                let dest=dir.appendingPathComponent(url.lastPathComponent)
                                try FileManager.default.copyItem(at:url,to:dest)
                                continuation.resume(returning:dest)
                            } catch {continuation.resume(throwing:error)}
                        }
                    }
                    guard request==id else {return}
                    urls.append(copy)
                }
                finish(urls)
            } catch {
                guard request==id else{return}
                finish([]);self.error="Could not load the selected media. Check iCloud access and free space."
            }
        }
    }
    static func releaseCopies(_ urls:[URL]){
        for url in urls where url.deletingLastPathComponent().deletingLastPathComponent().standardizedFileURL.path==folder.standardizedFileURL.path {
            let dir=url.deletingLastPathComponent()
            if UUID(uuidString:dir.lastPathComponent) != nil {try? FileManager.default.removeItem(at:dir)}
        }
    }
}
struct NativePicker:UIViewControllerRepresentable {
    let picker:ImportFiles
    let source:ImportFiles.Source
    @MainActor final class Handler:NSObject,UIDocumentPickerDelegate,PHPickerViewControllerDelegate {
        let picker:ImportFiles
        init(_ picker:ImportFiles){self.picker=picker}
        func documentPickerWasCancelled(_ controller:UIDocumentPickerViewController){picker.finish([])}
        func documentPicker(_ controller:UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]){picker.finish(urls)}
        func picker(_ picker:PHPickerViewController,didFinishPicking results:[PHPickerResult]){self.picker.importPhotos(results)}
    }
    func makeCoordinator()->Handler{Handler(picker)}
    func makeUIViewController(context:Context)->UIViewController{
        if source == .files {
            let view=UIDocumentPickerViewController(forOpeningContentTypes:[.data],asCopy:false)
            view.allowsMultipleSelection=picker.multiple
            view.delegate=context.coordinator;return view
        }
        var settings=PHPickerConfiguration()
        settings.selectionLimit=picker.multiple ? 0 : 1
        settings.filter = .any(of:[.images,.videos])
        settings.preferredAssetRepresentationMode = .current
        let view=PHPickerViewController(configuration:settings)
        view.delegate=context.coordinator;return view
    }
    func updateUIViewController(_ controller:UIViewController,context:Context){}
}

struct ImportPresentation:ViewModifier {
    @ObservedObject var picker:ImportFiles
    func body(content:Content)->some View{
        content
            .confirmationDialog("Choose a source",isPresented:$picker.choose,titleVisibility:.visible){
                Button("Files"){picker.source = .files}
                Button("Photo Library"){picker.source = .photos}
                Button("Cancel",role:.cancel){picker.reset()}
            }
            .sheet(item:$picker.source){source in
                NativePicker(picker:picker,source:source).ignoresSafeArea()
            }
            .overlay {
                if picker.preparing {
                    ProgressView("Preparing media…").padding(25).background(.regularMaterial,in:.rect(cornerRadius:24))
                }
            }
            .alert("Cannot select media",isPresented:Binding(get:{!picker.error.isEmpty},set:{if !$0{picker.error=""}})){
                Button("OK"){picker.error=""}
            }message:{Text(picker.error)}
    }
}
