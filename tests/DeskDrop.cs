using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;

// Exercise the native file-drop target with WinForms data, without sending real
// input, showing the overlay or invoking a shell file operation.
partial class Desk {
    sealed class TestDesk:Desk {
        public TestDesk(string[] args):base(args){}
        protected override Point DragPosition {get;set;}
        public Point? next;
        public void Slide(int x,int y){DragPosition=new Point(DragPosition.X+x,DragPosition.Y+y);}
        protected override void ContinueOnOtherPC(Point point){next=point;}
    }
    static void Check(bool success,string label){
        if(!success)throw new InvalidOperationException(label);
    }
    static DragEventArgs PayloadFor(string[] paths,bool move){
        var data=new DataObject();
        data.SetData(DataFormats.FileDrop,paths);
        return new DragEventArgs(data,move?4:0,15,16,DragDropEffects.Copy|DragDropEffects.Move,DragDropEffects.None);
    }
    public static void CheckDrop(bool fromMain,string file,string second){
        var original=Console.Out;
        using(var log=new StringWriter())
        using(var desk=new TestDesk(fromMain?new[]{"main","right","3","K","1"}:new[]{"second"})){
            try{
                Console.SetOut(log);
                desk.linked=true;desk.width=1440;desk.height=900;
                desk.SetupShare(new[]{"go","1440","900",fromMain?"right":"left","1","0"});
                var files=new[]{file,second};
                var data=PayloadFor(files,false);
                desk.OnDragEnter(data);
                Check(data.Effect==DragDropEffects.Copy,"bar accepts real files");
                desk.OnDragDrop(data);
                var expected="drag 720 450"+Environment.NewLine+"drop "+Encode(String.Join("\0",files))+Environment.NewLine;
                Check(log.ToString()==expected&&desk.sending&&desk.moveRequest==null,"drop sends the expected paths");
                Check(!desk.CanDrop(data),"busy");
                desk.ShareMessage(new[]{"progress","Sent"});
                Check(!desk.sending&&desk.CanDrop(data),"accept next batch");
                var folder=PayloadFor(new[]{Path.GetDirectoryName(file)},false);
                desk.OnDragDrop(folder);
                Check(folder.Effect==DragDropEffects.None&&!desk.sending,"reject directories");
                data=PayloadFor(files,true);
                desk.OnDragDrop(data);
                Check(data.Effect==DragDropEffects.Copy&&Unchanged(desk.moveRequest),"Shift cannot let Explorer delete before delivery");
                File.AppendAllText(file,"changed");
                Check(!Unchanged(desk.moveRequest),"preserve modified files");
                desk.ShareMessage(new[]{"progress","Cancelled"});
                Check(!desk.sending&&desk.moveRequest==null&&File.Exists(file),"no move on cancellation");
                log.GetStringBuilder().Clear();
                data=PayloadFor(files,false);
                desk.BeginDrag(desk.zone,data);
                Check(desk.dragging&&data.Effect==DragDropEffects.Copy,"edge acquired");
                desk.Slide(fromMain?150:-150,30);
                desk.TrackDrag();
                Point target=desk.remote;
                Check(target.X==(fromMain?154:1285),"project across edge");
                desk.Drop(desk.zone,data);
                Check(!desk.dragging&&desk.sending&&data.Effect==DragDropEffects.Copy,"complete edge drop");
                Check(log.ToString().Contains("drag "+target.X+" "+target.Y+Environment.NewLine+"drop "),"drop at last preview");
                Check(fromMain?desk.next==target:desk.next==null,"correct pointer handoff");
                desk.ShareMessage(new[]{"progress","Sent"});
                log.GetStringBuilder().Clear();
                desk.BeginDrag(desk.zone,PayloadFor(files,false));
                desk.EndDrag(false);
                Check(!desk.sending&&log.ToString().EndsWith("leave"+Environment.NewLine),"cancel drag");
            }finally{Console.SetOut(original);desk.StopShare();}
        }
    }
}
class DeskDropTest {
    [STAThread] static void Main(){
        string file=Path.GetTempFileName(),second=Path.GetTempFileName();
        try{
            Desk.CheckDrop(true,file,second);
            Desk.CheckDrop(false,file,second);
            Console.WriteLine("Native Windows OLE drop, multi-file, both directions, Shift and cancellation passed");
        }finally{File.Delete(file);File.Delete(second);}
    }
}
