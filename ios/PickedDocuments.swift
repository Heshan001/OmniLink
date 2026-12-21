import Foundation

enum PickedDocuments {
    enum Problem:Error{case folder,unreadable}

    // The picker imports a copy. Keep it outside the picker's temporary folder
    // until the last recipient has finished, without loading the file into RAM.
    static func prepare(_ urls:[URL],in root:URL)throws->[URL]{
        let fm=FileManager.default
        let tmp=fm.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL.path+"/"
        var folders=[URL]()
        do{
            return try urls.map{url in
                guard url.isFileURL else{throw Problem.unreadable}
                let access=url.startAccessingSecurityScopedResource()
                defer{if access{url.stopAccessingSecurityScopedResource()}}
                let values=try url.resourceValues(forKeys:[.isRegularFileKey,.isDirectoryKey,.isSymbolicLinkKey])
                if values.isDirectory==true{throw Problem.folder}
                guard values.isRegularFile==true,values.isSymbolicLink != true else{throw Problem.unreadable}
                let folder=root.appendingPathComponent(UUID().uuidString,isDirectory:true)
                try fm.createDirectory(at:folder,withIntermediateDirectories:true)
                folders.append(folder)
                let dest=folder.appendingPathComponent(url.lastPathComponent)
                if url.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(tmp){
                    do{try fm.moveItem(at:url,to:dest)}
                    catch{try fm.copyItem(at:url,to:dest)}
                }else{
                    try fm.copyItem(at:url,to:dest)
                }
                let handle=try FileHandle(forReadingFrom:dest)
                try handle.close()
                return dest
            }
        }catch{
            for folder in folders{try? fm.removeItem(at:folder)}
            throw error
        }
    }
}
