using System;
using System.Text;
using System.IO;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

partial class Desk {
    [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr h);
    [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    const string Exclude="ExcludeClipboardContentFromMonitorProcessing";
    const int TextLimit=1024*1024;
    static string Encode(string value){return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));}
    static string Decode(string value){return Encoding.UTF8.GetString(Convert.FromBase64String(value));}
    bool clipEnabled,dragging,previewing,sending;
    FileInfo[] moveRequest;
    // Only local OLE drag data can populate this request. Never return Move to
    // Explorer: the receiver has not saved anything at the time of DragDrop.
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct ShellOperation {
        public IntPtr owner;public uint operation;public IntPtr from,to;public ushort flags;
        [MarshalAs(UnmanagedType.Bool)]public bool aborted;
        public IntPtr mappings,title;
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SHFileOperationW(ref ShellOperation operation);
    static FileInfo[] Snapshot(string[] paths){
        try{
            var files=Array.ConvertAll(paths,p=>new FileInfo(p));
            foreach(var f in files){
                if(!f.Exists||f.FullName.IndexOfAny(new[]{'*','?'})>=0||f.FullName.Length>=260||f.FullName.StartsWith(@"\\")||
                    (f.Attributes&FileAttributes.ReparsePoint)!=0||
                    new DriveInfo(f.FullName.Substring(0,3)).DriveType!=DriveType.Fixed)return null;
                // FileInfo.Exists populated the cached metadata for later comparison.
            }
            return files;
        }catch(IOException){return null;}catch(UnauthorizedAccessException){return null;}
    }
    static bool Unchanged(FileInfo[] files){
        if(files==null||files.Length==0)return false;
        var now=Snapshot(Array.ConvertAll(files,f=>f.FullName));
        if(now==null)return false;
        for(int i=0;i<files.Length;i++)
            if(now[i].Length!=files[i].Length||now[i].LastWriteTimeUtc!=files[i].LastWriteTimeUtc||
                now[i].CreationTimeUtc!=files[i].CreationTimeUtc)return false;
        return true;
    }
    void FinishMove(FileInfo[] files){
        if(closing||!linked||!Unchanged(files)){Notice("Originals kept");return;}
        if(main&&(mouse||keyboard))Home();
        var paths=Array.ConvertAll(files,f=>f.FullName);
        var label=paths.Length==1?paths[0]:paths.Length+" files, including "+paths[0];
        if(MessageBox.Show(this,"The other PC reported saving the files. Check its Desktop first.\n\n"+
            label+"\n\nMove the originals on this PC to the Recycle Bin? Choose No to keep both copies.",
            "OmniLink • Finish move",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes||
            closing||!linked||!Unchanged(files)){Notice("Originals kept");return;}
        // Use the Windows shell with its confirmation UI and a permanent-delete
        // warning if the volume cannot recycle. Never accept a folder or wildcard.
        var op=new ShellOperation{owner=Handle,operation=3,flags=0x5040,
            from=Marshal.StringToHGlobalUni(String.Join("\0",paths)+"\0\0")};
        try{
            bool ok=SHFileOperationW(ref op)==0&&!op.aborted;
            Notice(ok?"Moved":"Check originals");
        }finally{Marshal.FreeHGlobal(op.from);}
    }
    uint sequence;
    int retries;
    string incomingText,edge,notice;
    long noticeUntil;
    Overlay zone,ghost;
    Point target,origin,remote,homePoint;
    Rectangle strip;

    // Neither the drag surface nor the remote preview may take keyboard focus.
    sealed class Overlay:Form {
        public Overlay(){
            StartPosition=FormStartPosition.Manual;FormBorderStyle=FormBorderStyle.None;
            ShowInTaskbar=false;TopMost=true;DoubleBuffered=true;
        }
        protected override bool ShowWithoutActivation {get{return true;}}
        protected override CreateParams CreateParams {
            get{var p=base.CreateParams;p.ExStyle|=0x08000080;return p;}
        }
    }
    void SetupShare(string[] fields){
        edge=fields[3];
        if(fields[5]=="1"){
            sequence=GetClipboardSequenceNumber();
            clipEnabled=AddClipboardFormatListener(Handle);
            if(!clipEnabled){Emit("clipError");Close();return;}
        }
        if(fields[4]=="1"){
            strip=Strip(edge,bounds);
            // A second OLE target for users who cannot reach the configured edge.
            AllowDrop=true;
            DragEnter+=(s,e)=>{e.Effect=CanDrop(e)?DragDropEffects.Copy:DragDropEffects.None;};
            DragDrop+=(s,e)=>{
                e.Effect=DragDropEffects.None;
                if(!CanDrop(e)||dragging)return;
                Emit("drag "+width/2+" "+height/2);
                if(!SendDrop(e))Emit("leave");
            };
            zone=new Overlay{Bounds=strip,BackColor=Color.DeepSkyBlue,Opacity=.55,AllowDrop=true};
            zone.DragEnter+=BeginDrag;
            zone.DragOver+=(s,e)=>{if(dragging){e.Effect=DragDropEffects.Copy;TrackDrag();}};
            zone.DragLeave+=(s,e)=>EndDrag(false);
            zone.DragDrop+=Drop;
            ghost=new Overlay{Size=new Size(188,38),Opacity=.97};
            ghost.Paint+=(s,e)=>TextRenderer.DrawText(e.Graphics,ghost.Text,Font,ghost.ClientRectangle,
                Color.White,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
        }
        Invalidate();
    }
    void StopShare(){
        if(clipEnabled)RemoveClipboardFormatListener(Handle);
        clipEnabled=false;incomingText=null;dragging=previewing=sending=false;moveRequest=null;
        if(zone!=null){zone.Dispose();ghost.Dispose();}
    }
    string ShareLabel(){
        if(clock.ElapsedMilliseconds<noticeUntil)return notice;
        if(clipEnabled)return zone!=null?"Files + text":"Text sync";
        return zone!=null?"File drop":"Desk Link";
    }
    void Notice(string value){
        notice=value;noticeUntil=clock.ElapsedMilliseconds+4000;Invalidate();
    }
    // Read only changes made during this session. A local copy supersedes
    // a queued remote write. Mark received text so it cannot bounce back.
    void ClipboardChanged(){
        uint next=GetClipboardSequenceNumber();
        if(next==sequence)return;
        sequence=next;incomingText=null;retries=12;
    }
    void ProcessClipboard(){
        if(!clipEnabled||retries==0)return;
        retries--;
        try{
            if(incomingText!=null){
                var data=new DataObject();
                data.SetText(incomingText,TextDataFormat.UnicodeText);
                data.SetData(Exclude,false,new System.IO.MemoryStream(new byte[]{1,0,0,0}));
                Clipboard.SetDataObject(data,true,1,5);
                sequence=GetClipboardSequenceNumber();incomingText=null;retries=0;
                Notice("Text received");return;
            }
            var current=Clipboard.GetDataObject();
            if(current==null){if(retries==0)Notice("Clipboard busy");return;}
            if(!current.GetDataPresent(DataFormats.FileDrop,false)&&
               !current.GetDataPresent(Exclude,false)&&
               !current.GetDataPresent("CanIncludeInClipboardHistory",false)&&
               !current.GetDataPresent("CanUploadToCloudClipboard",false)&&
               current.GetDataPresent(DataFormats.UnicodeText,true)){
                var value=current.GetData(DataFormats.UnicodeText,true) as string;
                if(!String.IsNullOrEmpty(value)&&value.IndexOf('\0')<0){
                    if(Encoding.UTF8.GetByteCount(value)>TextLimit)Notice("Text too large");
                    else {Emit("clip "+Encode(value));Notice("Text sent");}
                }
            }
            retries=0;
        }catch(ExternalException){if(retries==0){incomingText=null;Notice("Clipboard busy");}}
    }
    static Rectangle Strip(string edge,Rectangle screen){
        int w=Math.Min(36,Math.Min(screen.Width,screen.Height)/3);
        if(edge=="left"||edge=="right")
            return new Rectangle(edge=="left"?screen.Left:screen.Right-w,screen.Top,w,screen.Height);
        return new Rectangle(screen.Left,edge=="above"?screen.Top:screen.Bottom-w,screen.Width,w);
    }
    void TickShare(){
        ProcessClipboard();
        if(notice!=null&&clock.ElapsedMilliseconds>=noticeUntil){notice=null;Invalidate();}
        if(zone==null)return;
        if(dragging){TrackDrag();return;}
        // Arm as soon as the drag starts. Waiting until the cursor reaches
        // a narrow strip misses a fast drag, especially on the second PC.
        if(!sending&&!previewing&&!(main&&mouse)&&((MouseButtons&MouseButtons.Left)!=0||heldButtons.Contains(1)))
            ArmZone();
        else if(zone.Visible)zone.Hide();
    }
    void ArmZone(){
        if(zone==null||zone.Visible||dragging||previewing||sending||closing)return;
        zone.Show(this);
    }
    bool CanDrop(DragEventArgs e){
        return !closing&&linked&&zone!=null&&!sending&&!previewing&&!(main&&mouse)&&
            (e.AllowedEffect&DragDropEffects.Copy)!=0&&e.Data!=null&&e.Data.GetDataPresent(DataFormats.FileDrop);
    }
    // Explorer owns the drag until release. Keep the same OLE target alive
    // while the user steers its preview over the receiving screen.
    protected virtual Point DragPosition {
        get{return Cursor.Position;}
        set{Cursor.Position=value;}
    }
    protected virtual void ContinueOnOtherPC(Point destination){
        BeginInvoke(new Action(()=>EnterRemote(destination)));
    }
    void BeginDrag(object sender,DragEventArgs e){
        e.Effect=DragDropEffects.None;
        if(!CanDrop(e))return;
        e.Effect=DragDropEffects.Copy;
        if(dragging)return;
        homePoint=new Point(e.X,e.Y);
        remote=Entry(edge,homePoint,bounds,width,height);
        var screen=Screen.FromPoint(homePoint).Bounds;
        origin=new Point(screen.Left+screen.Width/2,screen.Top+screen.Height/2);
        dragging=true;zone.Opacity=.02;zone.Bounds=bounds;
        DragPosition=origin;
        Emit("drag "+remote.X+" "+remote.Y);
    }
    void TrackDrag(){
        var p=DragPosition;
        if(p==origin)return;
        remote=new Point(Clamp(remote.X+p.X-origin.X,width-1),Clamp(remote.Y+p.Y-origin.Y,height-1));
        DragPosition=origin;
        Emit("drag "+remote.X+" "+remote.Y);
    }
    void Drop(object sender,DragEventArgs e){
        e.Effect=DragDropEffects.None;
        if(!dragging)return;
        TrackDrag();
        EndDrag(SendDrop(e));
    }
    bool SendDrop(DragEventArgs e){
        try{
            var names=e.Data.GetData(DataFormats.FileDrop) as string[];
            if(names==null||names.Length==0||!Array.TrueForAll(names,System.IO.File.Exists)){
                Notice("Files only");return false;
            }
            moveRequest=(e.KeyState&4)!=0?Snapshot(names):null;
            sending=true;
            Emit("drop "+Encode(String.Join("\0",names)));
            e.Effect=DragDropEffects.Copy;
            return true;
        }catch(ExternalException){Notice("Drop failed");return false;}
    }
    void EndDrag(bool sent){
        if(!dragging)return;
        dragging=false;zone.Hide();zone.Bounds=strip;zone.Opacity=.55;
        if(!sent)Emit("leave");
        changed=clock.ElapsedMilliseconds;armed=false;edgeSince=-1;
        if(sent&&main){
            // Wait for the shell to release its capture before taking input.
            ContinueOnOtherPC(remote);
        }else DragPosition=homePoint;
    }
    void Preview(Point point){
        target=new Point(bounds.Left+Clamp(point.X-bounds.Left,bounds.Width-1),
            bounds.Top+Clamp(point.Y-bounds.Top,bounds.Height-1));
        var screen=Screen.FromPoint(target).Bounds;
        bool right=target.X+ghost.Width<=screen.Right;
        int top=Math.Max(screen.Top,Math.Min(target.Y-ghost.Height/2,screen.Bottom-ghost.Height));
        ghost.Location=new Point(right?target.X+1:target.X-ghost.Width,top);
        // The only destination is the agreed Desktop folder. A maximized
        // window, taskbar or wallpaper utility must not invalidate the drop.
        string label=right?"◀   Release to Desktop":"Release to Desktop   ▶";
        if(ghost.Text!=label){ghost.Text=label;ghost.Invalidate();}
        if(!ghost.Visible)ghost.BackColor=Color.FromArgb(0,117,98);
        if(!ghost.Visible)ghost.Show(this);
        previewing=true;
    }
    bool ShareMessage(string[] fields){
        switch(fields[0]){
            case "clip":
                if(clipEnabled){incomingText=Decode(fields[1]);retries=12;ProcessClipboard();}
                return true;
            case "progress":
                if(sending&&(fields[1]=="Sent"||fields[1]=="Cancelled"||fields[1]=="Busy")){
                    var files=moveRequest;
                    sending=false;moveRequest=null;
                    if(fields[1]=="Sent"&&files!=null){
                        BeginInvoke(new Action(()=>FinishMove(files)));
                    }
                }
                Notice(fields[1]+(fields.Length>2?" "+fields[2]+"%":""));return true;
            case "drag":
                if(zone!=null&&!dragging&&!(main&&mouse&&previewing))
                    Preview(new Point(bounds.Left+int.Parse(fields[1]),bounds.Top+int.Parse(fields[2])));
                return true;
            case "leave":case "land":
                bool drop=fields[0]=="land",accept=drop&&previewing&&zone!=null;
                if(previewing){
                    ghost.Hide();previewing=false;
                    if(drop&&main&&mouse){
                        ReleaseMouse();
                        if(follow&&keyboard)SwitchKeys(false);
                        Cursor.Position=target;Status();
                    }else if(drop&&!main)Cursor.Position=target;
                }
                if(drop){Emit(accept?"accept":"declined");if(!accept)Notice("Cancelled");}
                return true;
        }
        return false;
    }
}
