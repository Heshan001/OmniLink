import Foundation

// One worker per recipient. Open just the current file and a fresh channel
// for each offer, so the receiver can independently accept or decline.
struct FileBatch {
    struct Route {
        let pipe:PhonePipe
        let destination:Destination?
        let returning:Bool
    }
    static func send(_ urls:[URL],alias:String,
                     next:(Int)->Route?,
                     offer:(Int,String,PhoneFile)->Void,
                     progress:(Int,Int)->Void,
                     completed:(Int,PhoneFile?)->Void){
        for (index,url) in urls.enumerated(){
            guard let route=next(index) else{return}
            let pipe=route.pipe
            defer{pipe.finish()}
            let access=url.startAccessingSecurityScopedResource()
            defer{if access{url.stopAccessingSecurityScopedResource()}}
            do{
                let source=try FileHandle(forReadingFrom:url)
                defer{try? source.close()}
                let info=try PhoneFile(url.lastPathComponent,Int64(try source.seekToEnd()))
                try source.seek(toOffset:0)
                var last = -1
                func report(_ done:Int64,_ total:Int64){
                    let pct=total==0 ? 100 : Int(100*Double(done)/Double(total))
                    if pct != last{last=pct;progress(index,pct)}
                }
                if let target=route.destination{
                    if route.returning{
                        try pipe.sendBack(name:alias,file:info,source:source,progress:report)
                    }else{
                        try pipe.nearbySend(ip:target.ip,port:target.port,tag:target.tag,name:alias,file:info,source:source,progress:report)
                    }
                }else{
                    try pipe.send(ip:PhonePipe.wifi(),file:info,source:source,
                                  offer:{offer(index,$0,info)},progress:report)
                }
                completed(index,info)
            }catch{
                completed(index,nil)
            }
        }
    }
}
