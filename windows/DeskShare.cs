using System;
using System.Text;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

partial class Desk {
    [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr h);
    [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window,uint flag);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder name,int size);
    const string Exclude="ExcludeClipboardContentFromMonitorProcessing";
    const int TextLimit=1024*1024;
    static string Encode(string value){return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));}
    static string Decode(string value){return Encoding.UTF8.GetString(Convert.FromBase64String(value));}
    bool clipEnabled,dragging,previewing;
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
        clipEnabled=false;incomingText=null;dragging=previewing=false;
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
        const int w=14;
        if(edge=="left"||edge=="right")
            return new Rectangle(edge=="left"?screen.Left:screen.Right-w,screen.Top,w,screen.Height);
        return new Rectangle(screen.Left,edge=="above"?screen.Top:screen.Bottom-w,screen.Width,w);
    }
    void TickShare(){
        ProcessClipboard();
        if(notice!=null&&clock.ElapsedMilliseconds>=noticeUntil){notice=null;Invalidate();}
        if(zone==null)return;
        if(dragging){TrackDrag();return;}
        var near=strip;near.Inflate(180,180);
        bool show=!previewing&&!(main&&mouse)&&near.Contains(Cursor.Position)&&
            ((MouseButtons&MouseButtons.Left)!=0||heldButtons.Contains(1));
        if(show&&!zone.Visible)zone.Show(this);
        else if(!show&&zone.Visible)zone.Hide();
    }
    // Keep the Explorer drag alive on its original desktop. Only the projected
    // position crosses the link until the user releases over a valid destination.
    void BeginDrag(object sender,DragEventArgs e){
        e.Effect=DragDropEffects.None;
        if(previewing||(e.AllowedEffect&DragDropEffects.Copy)==0||!e.Data.GetDataPresent(DataFormats.FileDrop))return;
        e.Effect=DragDropEffects.Copy;
        if(dragging)return;
        homePoint=new Point(e.X,e.Y);
        remote=Entry(edge,homePoint,bounds,width,height);
        var screen=Screen.FromPoint(homePoint).Bounds;
        origin=new Point(screen.Left+screen.Width/2,screen.Top+screen.Height/2);
        dragging=true;zone.Opacity=.02;zone.Bounds=bounds;
        Cursor.Position=origin;
        Emit("drag "+remote.X+" "+remote.Y);
    }
    void TrackDrag(){
        var p=Cursor.Position;
        if(p==origin)return;
        remote=new Point(Clamp(remote.X+p.X-origin.X,width-1),Clamp(remote.Y+p.Y-origin.Y,height-1));
        Cursor.Position=origin;
        Emit("drag "+remote.X+" "+remote.Y);
    }
    void Drop(object sender,DragEventArgs e){
        e.Effect=DragDropEffects.None;
        if(!dragging)return;
        bool sent=false;
        try{
            TrackDrag();
            var names=e.Data.GetData(DataFormats.FileDrop) as string[];
            if(names==null||names.Length==0||!Array.TrueForAll(names,System.IO.File.Exists)){
                Notice("Files only");return;
            }
            Emit("drop "+Encode(String.Join("\0",names)));
            sent=true;e.Effect=DragDropEffects.Copy;
        }catch(ExternalException){Notice("Drop failed");}
        finally{EndDrag(sent);}
    }
    void EndDrag(bool sent){
        if(!dragging)return;
        dragging=false;zone.Hide();zone.Bounds=strip;zone.Opacity=.55;
        if(!sent)Emit("leave");
        changed=clock.ElapsedMilliseconds;armed=false;edgeSince=-1;
        Cursor.Position=homePoint;
    }
    bool AtDesktop(){
        var root=GetAncestor(WindowFromPoint(target),2);
        if(root==Handle)return true;
        var name=new StringBuilder(128);
        GetClassName(root,name,name.Capacity);
        return name.ToString()=="Progman"||name.ToString()=="WorkerW";
    }
    void Preview(Point point){
        target=new Point(bounds.Left+Clamp(point.X-bounds.Left,bounds.Width-1),
            bounds.Top+Clamp(point.Y-bounds.Top,bounds.Height-1));
        var screen=Screen.FromPoint(target).Bounds;
        bool right=target.X+ghost.Width<=screen.Right;
        int top=Math.Max(screen.Top,Math.Min(target.Y-ghost.Height/2,screen.Bottom-ghost.Height));
        // Keep the actual drop pixel outside the preview for WindowFromPoint.
        ghost.Location=new Point(right?target.X+1:target.X-ghost.Width,top);
        bool valid=AtDesktop();
        string label=valid?"Release to Desktop":"Move to Desktop";
        ghost.Text=right?"◀   "+label:label+"   ▶";
        ghost.BackColor=valid?Color.FromArgb(0,117,98):Color.FromArgb(29,57,99);
        ghost.Invalidate();
        if(!ghost.Visible)ghost.Show(this);
        previewing=true;
    }
    bool ShareMessage(string[] fields){
        switch(fields[0]){
            case "clip":
                if(clipEnabled){incomingText=Decode(fields[1]);retries=12;ProcessClipboard();}
                return true;
            case "progress":
                Notice(fields[1]+(fields.Length>2?" "+fields[2]+"%":""));return true;
            case "drag":
                if(zone!=null&&!dragging&&!(main&&mouse&&previewing))
                    Preview(new Point(bounds.Left+int.Parse(fields[1]),bounds.Top+int.Parse(fields[2])));
                return true;
            case "leave":case "land":
                bool drop=fields[0]=="land",accept=drop&&previewing&&AtDesktop();
                if(previewing){
                    ghost.Hide();previewing=false;
                    if(main&&mouse){
                        ReleaseMouse();
                        if(follow&&keyboard)SwitchKeys(false);
                        Cursor.Position=target;Status();
                    }
                }
                if(drop){Emit(accept?"accept":"declined");if(!accept)Notice("Cancelled");}
                return true;
        }
        return false;
    }
}
