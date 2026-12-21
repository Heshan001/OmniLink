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
    @Published var preparation="Preparing selection…"
    @Published var error=""
    private var selection:(([URL])->Void)?
    private var request=UUID()
    private static let folder=FileManager.default.temporaryDirectory.appendingPathComponent("OmniLink-Picks",isDirectory:true)
    init(){try? FileManager.default.removeItem(at:Self.folder)}
    func begin(selected:@escaping([URL])->Void){
        guard !preparing,source==nil else{return}
        preparation="Preparing selection…"
        selection=selected;choose=true;request=UUID()
    }
    func reset(){
        request=UUID();selection=nil;preparing=false;choose=false;source=nil
    }
    func finish(_ urls:[URL]){
        source=nil;preparing=false
        let callback=selection;selection=nil
        if !urls.isEmpty {callback?(urls)}
    }
    func importDocuments(_ urls:[URL]){
        source=nil
        guard !urls.isEmpty else{finish([]);return}
        preparing=true
        let id=request,folder=Self.folder
        Task{
            let result=await Task.detached(priority:.userInitiated){
                Result{try PickedDocuments.prepare(urls,in:folder)}
            }.value
            guard request==id else{if case .success(let files)=result{Self.releaseCopies(files)};return}
            switch result{
            case .success(let files): finish(files)
            case .failure(let problem):
                finish([])
                self.error=(problem as? PickedDocuments.Problem) == .folder
                    ? "Choose a file inside the folder. To share a whole folder, compress it in Files first."
                    : "Could not open the selected file. Check that it has downloaded and there is space on this iPhone."
            }
        }
    }
    func importPhotos(_ items:[PHPickerResult]){
        source=nil
        guard !items.isEmpty else {finish([]);return}
        preparing=true
        let id=request
        Task {
            var urls=[URL]()
            do {
                for (index,item) in items.enumerated() {
                    guard request==id else{Self.releaseCopies(urls);return}
                    preparation="Preparing "+String(index+1)+" of "+String(items.count)+"…"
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
                            } catch {try? FileManager.default.removeItem(at:dir);continuation.resume(throwing:error)}
                        }
                    }
                    urls.append(copy)
                    guard request==id else {Self.releaseCopies(urls);return}
                }
                finish(urls)
            } catch {
                Self.releaseCopies(urls)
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
        func documentPicker(_ controller:UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]){picker.importDocuments(urls)}
        func picker(_ picker:PHPickerViewController,didFinishPicking results:[PHPickerResult]){self.picker.importPhotos(results)}
    }
    func makeCoordinator()->Handler{Handler(picker)}
    func makeUIViewController(context:Context)->UIViewController{
        if source == .files {
            let view=UIDocumentPickerViewController(forOpeningContentTypes:[.item,.data,.content],asCopy:true)
            view.allowsMultipleSelection=true
            view.delegate=context.coordinator;return view
        }
        var settings=PHPickerConfiguration()
        settings.selectionLimit=0
        settings.selection = .ordered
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
                    VStack(spacing:14){
                        ProgressView(picker.preparation)
                        Button("Cancel",role:.cancel){picker.reset()}
                    }.padding(25).background(.regularMaterial,in:.rect(cornerRadius:24))
                }
            }
            .alert("Cannot open selection",isPresented:Binding(get:{!picker.error.isEmpty},set:{if !$0{picker.error=""}})){
                Button("OK"){picker.error=""}
            }message:{Text(picker.error)}
    }
}
