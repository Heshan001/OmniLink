using System;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Win32;

// A session control window. Keyboard events come only from this
// focused form. No global keyboard listener, input history or log.
partial class Desk : Form, IMessageFilter {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr w,int id,uint mod,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr w,int id);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern uint SendInput(uint count,Input[] data,int size);
    [StructLayout(LayoutKind.Sequential)] struct Keyboard {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
    [StructLayout(LayoutKind.Sequential)] struct Mouse {public int x,y;public uint data,flags,time;public UIntPtr extra;}
    [StructLayout(LayoutKind.Explicit)] struct Payload {
        [FieldOffset(0)]public Mouse mouse;
        [FieldOffset(0)]public Keyboard key;
    }
    [StructLayout(LayoutKind.Sequential)] struct Input {public uint type;public Payload data;}
    // Use relative mouse counts only while this session owns the remote cursor.
    // The clipped WinForms surface still handles clicks, wheel and absolute devices.
    [StructLayout(LayoutKind.Sequential)] struct RawDevice {
        public ushort page,usage;public uint flags;public IntPtr target;
    }
    [StructLayout(LayoutKind.Sequential)] struct RawHeader {
        public uint type,size;public IntPtr device,param;
    }
    [StructLayout(LayoutKind.Sequential)] struct RawPacket {
        public RawHeader header;public ushort flags,padding;
        public uint buttons,rawButtons;public int dx,dy;public uint extra;
    }
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(RawDevice[] list,uint count,uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr handle,uint command,out RawPacket data,ref uint size,uint header);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action,uint value,out int speed,uint flags);
    bool rawRegistered,relative;
    double speedFactor=1,restX,restY;
    void RawMode(bool on){
        relative=false;restX=restY=0;
        if(!on&&!rawRegistered)return;
        var device=new RawDevice{page=1,usage=2,flags=on?0x100u:1u,target=on?Handle:IntPtr.Zero};
        rawRegistered=RegisterRawInputDevices(new[]{device},1,(uint)Marshal.SizeOf(typeof(RawDevice)))&&on;
        int speed;
        speedFactor=on&&SystemParametersInfo(0x70,0,out speed,0)?Math.Max(.1,Math.Min(2,speed/10.0)):1;
    }
    static int Pixels(int delta,double factor,ref double rest){
        double exact=delta*factor+rest;
        int whole=(int)Math.Truncate(exact);
        rest=exact-whole;
        return whole;
    }
    void RawMove(IntPtr handle){
        RawPacket packet;
        uint size=(uint)Marshal.SizeOf(typeof(RawPacket));
        if(GetRawInputData(handle,0x10000003,out packet,ref size,(uint)Marshal.SizeOf(typeof(RawHeader)))!=size||
            packet.header.type!=0)return;
        if((packet.flags&1)!=0){relative=false;return;}
        if(packet.dx==0&&packet.dy==0)return;
        relative=true;
        MoveBy(Pixels(packet.dx,speedFactor,ref restX),Pixels(packet.dy,speedFactor,ref restY));
    }
    readonly HashSet<int> heldKeys=new HashSet<int>(),heldButtons=new HashSet<int>();
    readonly Timer timer=new Timer{Interval=12};
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Rectangle bounds=SystemInformation.VirtualScreen;
    readonly string[] args;
    readonly bool main,follow;
    readonly string side;
    bool linked,mouse,keyboard,hidden,closing,armed;
    bool barHidden,barShortcut;
    NotifyIcon indicator;
    ContextMenuStrip indicatorMenu;
    readonly ToolTip hints=new ToolTip();
    int width,height,x,y;
    Point anchor;
    IntPtr previous;
    long edgeSince=-1,heartbeat,changed;
    protected override bool ShowWithoutActivation {get{return true;}}
    Desk(string[] input){
        args=input;main=args[0]=="main";side=main?args[1]:"";
        follow=main&&args[4]=="1";
        Text="OmniLink • Desk Link";TopMost=true;FormBorderStyle=FormBorderStyle.None;
        BackColor=Color.FromArgb(18,33,60);ForeColor=Color.White;DoubleBuffered=true;
        StartPosition=FormStartPosition.Manual;
        var work=Screen.PrimaryScreen.WorkingArea;
        Bounds=new Rectangle(work.Left+(work.Width-376)/2,work.Top+12,376,66);
        Font=new Font("Segoe UI",10,FontStyle.Regular);
        timer.Tick+=(s,e)=>TickSession();
        Deactivate+=(s,e)=>{if(main&&keyboard&&!closing)Home();};
        MouseMove+=(s,e)=>{
            if(barHidden||main&&mouse)return;
            int button=BarButton(e.Location,ClientSize.Width);
            string hint=button==1?(barShortcut?"Hide bar (Ctrl + Alt + H)":"Hide bar on this PC"):
                button==2?"Disconnect both PCs":"";
            if(hints.GetToolTip(this)!=hint)hints.SetToolTip(this,hint);
        };
        MouseClick+=(s,e)=>{
            if(!linked||barHidden||main&&mouse||e.Button!=MouseButtons.Left)return;
            int button=BarButton(e.Location,ClientSize.Width);
            if(button==1)SetBar(true);
            else if(button==2)Close();
        };
    }
    static int BarButton(Point p,int width){
        if(p.Y<0||p.Y>=34||p.X<width-72||p.X>=width)return 0;
        return p.X<width-36?1:2;
    }
    void SetBar(bool hide){
        barHidden=hide;
        hints.SetToolTip(this,"");
        RefreshBar();
        Emit("bar "+(barHidden?"1":"0")+" "+(barShortcut?"1":"0"));
    }
    // Keep this HWND and its keyboard focus. A transparent layered window passes
    // local clicks through. During remote mouse control its clipped input area
    // must still receive messages, so use the smallest nonzero alpha there.
    static double BarOpacity(bool folded,bool capture){
        return folded?(capture?1.0/255.0:0.0):1.0;
    }
    void RefreshBar(){
        if(closing)return;
        double alpha=BarOpacity(barHidden,main&&mouse);
        if(Opacity!=alpha)Opacity=alpha;
        if(indicator!=null){
            indicator.Text="Desk Link active · Mouse "+(mouse?"PC 2":"PC 1")+" · Keys "+(keyboard?"PC 2":"PC 1");
            indicator.Visible=barHidden;
        }
        Invalidate();
    }
    void PrepareBar(){
        barShortcut=RegisterHotKey(Handle,3,0x4003,(uint)Keys.H);
        indicatorMenu=new ContextMenuStrip();
        indicatorMenu.Items.Add("Show Desk Link bar",null,(s,e)=>SetBar(false));
        indicatorMenu.Items.Add("Disconnect both PCs",null,(s,e)=>Close());
        indicator=new NotifyIcon{Icon=Icon,ContextMenuStrip=indicatorMenu};
        indicator.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)SetBar(false);};
        SetBar(false);
    }
    protected override void OnPaint(PaintEventArgs e){
        base.OnPaint(e);
        string text=main?(mouse?"Mouse → PC 2":"Mouse · Local")+(keyboard?"     Keys → PC 2":"     Keys · Local"):
          (mouse||keyboard?"Receiving input from main PC":"Desk Link • Ready");
        using(var f=new Font(Font,FontStyle.Bold))e.Graphics.DrawString(text,f,Brushes.White,14,9);
        e.Graphics.DrawString(ShareLabel()+"    /    Ctrl + Alt + F11 to stop",Font,Brushes.LightSkyBlue,14,35);
        if(!mouse||!main){
            using(var pen=new Pen(Color.White,1.6f)){
                int a=ClientSize.Width-54,b=ClientSize.Width-18;
                e.Graphics.DrawLine(pen,a-6,18,a+6,18);
                e.Graphics.DrawLine(pen,b-4,14,b+4,22);
                e.Graphics.DrawLine(pen,b+4,14,b-4,22);
            }
        }
    }
    protected override void OnShown(EventArgs e){
        base.OnShown(e);
        uint key=main?(args[3].Length>1?(uint)(111+int.Parse(args[3].Substring(1))):args[3][0]):0;
        if(!RegisterHotKey(Handle,1,0x4003,122)||(main&&!RegisterHotKey(Handle,2,0x4000|uint.Parse(args[2]),key))){
            Emit("conflict");Close();return;
        }
        SystemEvents.SessionSwitch+=SessionChanged;
        Application.AddMessageFilter(this);
        var reader=new System.Threading.Thread(Read);
        reader.IsBackground=true;reader.Start();
        Emit("folder "+Encode(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)));
        Emit("ready "+bounds.Width+" "+bounds.Height);
        timer.Start();
    }
    void SessionChanged(object sender,SessionSwitchEventArgs e){
        if(e.Reason==SessionSwitchReason.SessionLock||e.Reason==SessionSwitchReason.RemoteDisconnect)Close();
    }
    // Keep the latest consecutive position when the UI thread is behind.
    // Buttons, keyboard and drag boundaries are ordering barriers.
    sealed class Motion {public string line;}
    readonly object gate=new object();
    Motion pending;
    void Dispatch(string command){
        bool point=command.StartsWith("p ",StringComparison.Ordinal);
        lock(gate){
            if(point&&pending!=null){pending.line=command;return;}
            pending=null;
            if(!point){BeginInvoke(new Action<string>(MessageFromHost),command);return;}
            var item=pending=new Motion{line=command};
            BeginInvoke(new Action(()=>{
                string value;
                lock(gate){if(pending==item)pending=null;value=item.line;}
                MessageFromHost(value);
            }));
        }
    }
    void Read(){
        try{
            for(;;){
                var command=Console.ReadLine();
                if(command==null)break;
                Dispatch(command);
            }
        }catch{}
        try{BeginInvoke(new Action(Close));}catch{}
    }
    void Emit(string value){
        try{Console.WriteLine(value);Console.Out.Flush();}catch{Close();}
    }
    static int Clamp(int v,int max){return Math.Min(max,Math.Max(0,v));}
    static int Absolute(int pixel,int size){return (int)(((long)pixel*65536+32768)/size);}
    static int Scale(int v,int src,int dest){return Clamp((int)Math.Round(v*(dest-1.0)/(src-1)),dest-1);}
    // Orientation is always from the main computer's point of view.
    static Point Entry(string side,Point p,Rectangle from,int w,int h){
        int a=Scale(p.X-from.Left,from.Width,w),b=Scale(p.Y-from.Top,from.Height,h);
        if(side=="right")a=4;if(side=="left")a=w-5;
        if(side=="below")b=4;if(side=="above")b=h-5;
        return new Point(a,b);
    }
    static bool Back(string side,int a,int b,int w,int h){
        return side=="right"?a<0:side=="left"?a>=w:side=="below"?b<0:b>=h;
    }
    bool AtEdge(Point p){
        if(side=="left")return p.X==bounds.Left;
        if(side=="right")return p.X==bounds.Right-1;
        if(side=="above")return p.Y==bounds.Top;
        return p.Y==bounds.Bottom-1;
    }
    void TickSession(){
        long now=clock.ElapsedMilliseconds;
        if(now-heartbeat>4500||bounds!=SystemInformation.VirtualScreen){Close();return;}
        if(!linked)return;
        TickShare();
        if(!main||dragging||previewing&&!mouse)return;
        if(mouse){
            if(!RectangleToScreen(ClientRectangle).Contains(Cursor.Position)){Home();return;}
            return;
        }
        var p=Cursor.Position;
        if(!AtEdge(p)||MouseButtons!=MouseButtons.None||now-changed<90){
            armed=!AtEdge(p);edgeSince=-1;
        }else if(armed){
            if(edgeSince<0)edgeSince=now;
            if(now-edgeSince>=30)EnterRemote(Entry(side,p,bounds,width,height));
        }
    }
    void EnterRemote(Point entry){
        if(closing||!linked||!main||mouse)return;
        x=entry.X;y=entry.Y;mouse=true;armed=false;edgeSince=-1;
        RefreshBar();
        anchor=PointToScreen(new Point(ClientSize.Width/2,ClientSize.Height/2));
        var clip=RectangleToScreen(ClientRectangle);clip.Inflate(-3,-3);
        Cursor.Clip=clip;Cursor.Position=anchor;Cursor.Hide();hidden=true;
        RawMode(true);
        Emit("p "+x+" "+y);
        if(follow&&!keyboard)SwitchKeys(true);
        else Status();
    }
    void MoveRemote(){
        if(relative)return;
        Point p=Cursor.Position;
        if(p==anchor)return;
        Cursor.Position=anchor;
        MoveBy(p.X-anchor.X,p.Y-anchor.Y);
    }
    void MoveBy(int dx,int dy){
        if(dx==0&&dy==0)return;
        if(previewing){
            Preview(new Point(target.X+dx,target.Y+dy));return;
        }
        int a=x+dx,b=y+dy;
        if(Back(side,a,b,width,height)&&MouseButtons==MouseButtons.None){
            ReleaseMouse();
            if(follow&&keyboard)SwitchKeys(false);
            Status();return;
        }
        a=Clamp(a,width-1);b=Clamp(b,height-1);
        if(a==x&&b==y)return;
        x=a;y=b;
        Emit("p "+x+" "+y);
    }
    void ReleaseMouse(){
        if(!main||!mouse)return;
        RawMode(false);mouse=false;changed=clock.ElapsedMilliseconds;
        Cursor.Clip=Rectangle.Empty;
        if(hidden){Cursor.Show();hidden=false;}
        RefreshBar();
        int a=Scale(x,width,bounds.Width),b=Scale(y,height,bounds.Height);
        if(side=="right")a=bounds.Width-12;if(side=="left")a=11;
        if(side=="above")b=11;if(side=="below")b=bounds.Height-12;
        Cursor.Position=new Point(bounds.Left+a,bounds.Top+b);
        if(!closing)Emit("mouse");
    }
    void SwitchKeys(bool on){
        if(on){
            var window=GetForegroundWindow();
            if(window!=Handle)previous=window;
            Activate();SetForegroundWindow(Handle);
            keyboard=GetForegroundWindow()==Handle;
            if(!keyboard&&mouse&&follow){
                // Windows can deny foreground activation. Never silently redirect
                // typing to a different app when automatic handoff was requested.
                Emit("focus");
            }
        }else{
            keyboard=false;Emit("keys");
            if(previous!=IntPtr.Zero&&GetForegroundWindow()==Handle)SetForegroundWindow(previous);
        }
        Status();
    }
    void Home(){
        keyboard=false;ReleaseMouse();Emit("reset");Status();
    }
    void Status(){
        RefreshBar();Emit("status "+(mouse?"1":"0")+" "+(keyboard?"1":"0"));
    }
    protected override void WndProc(ref Message m){
        if(m.Msg==0xFF&&rawRegistered&&main&&linked&&mouse&&!closing)RawMove(m.LParam);
        if(m.Msg==0x31D&&clipEnabled&&!closing)ClipboardChanged();
        if(m.Msg==0x312){
            if(m.WParam.ToInt32()==1)Close();
            else if(linked&&m.WParam.ToInt32()==3)SetBar(!barHidden);
            else if(linked&&main&&m.WParam.ToInt32()==2)SwitchKeys(!keyboard);
            return;
        }
        if(m.Msg==0x21&&main&&mouse&&!keyboard){m.Result=new IntPtr(3);return;}
        base.WndProc(ref m);
    }
    public bool PreFilterMessage(ref Message m){
        if(!linked||!main||closing)return false;
        if(keyboard&&m.HWnd==Handle&&GetForegroundWindow()==Handle&&(m.Msg==256||m.Msg==257||m.Msg==260||m.Msg==261)){
            int vk=m.WParam.ToInt32();
            if(vk>=8&&vk<=254&&vk!=91&&vk!=92){
                Emit("k "+vk+" "+((m.LParam.ToInt64()>>24)&1)+" "+((m.Msg==256||m.Msg==260)?1:0));
                return true;
            }
        }
        if(!mouse||m.HWnd!=Handle)return false;
        if(m.Msg==512){MoveRemote();return true;}
        if(m.Msg==522){Emit("w "+(short)(m.WParam.ToInt64()>>16));return true;}
        if(m.Msg>=513&&m.Msg<=521){
            int btn=(m.Msg-513)/3+1;
            Emit("b "+btn+" "+((m.Msg-513)%3==1?0:1));return true;
        }
        return false;
    }
    static bool Send(Input e){
        return SendInput(1,new[]{e},Marshal.SizeOf(typeof(Input)))==1;
    }
    void Key(int code,bool down){
        int vk=code&255;
        if(vk<8||vk>=255||vk==91||vk==92)return;
        if(!down&&!heldKeys.Remove(code))return;
        Input e=new Input();e.type=1;
        e.data.key.vk=(ushort)vk;e.data.key.flags=(uint)((down?0:2)|(code>>8));
        if(Send(e)&&down)heldKeys.Add(code);
    }
    void Button(int button,bool down){
        if(button<1||button>3)return;
        if(!down&&!heldButtons.Remove(button))return;
        Input e=new Input();
        e.data.mouse.flags=(uint)((down?2:4)<<((button-1)*2));
        if(Send(e)&&down){
            heldButtons.Add(button);
            if(button==1)ArmZone();
        }
    }
    void Release(string kind){
        if(kind!="mouse")foreach(int code in heldKeys.ToArray())Key(code,false);
        if(kind!="keys")foreach(int btn in heldButtons.ToArray())Button(btn,false);
    }
    void MessageFromHost(string line){
        if(closing)return;
        if(line=="quit"){Close();return;}
        if(line=="ping"){heartbeat=clock.ElapsedMilliseconds;return;}
        var fields=line.Split(' ');
        if(!linked&&fields[0]=="go"){
            width=int.Parse(fields[1]);height=int.Parse(fields[2]);linked=true;SetupShare(fields);
            if(!closing)PrepareBar();
            return;
        }
        if(linked&&(line=="bar 1"||line=="bar 0")){SetBar(line=="bar 1");return;}
        if(!linked||ShareMessage(fields)||main)return;
        switch(fields[0]){
            case "status":
                mouse=fields[1]=="1";keyboard=fields[2]=="1";RefreshBar();break;
            case "reset":case "keys":case "mouse":Release(line);break;
            case "p":
                if(dragging)break;
                int px=Clamp(int.Parse(fields[1]),bounds.Width-1),py=Clamp(int.Parse(fields[2]),bounds.Height-1);
                // Send a real absolute move while the button is held so that
                // Explorer receives drag motion in the same input stream.
                if(heldButtons.Contains(1)){
                    Input move=new Input();
                    move.data.mouse.flags=0xC001; // MOVE | ABSOLUTE | VIRTUALDESK
                    move.data.mouse.x=Absolute(px,bounds.Width);
                    move.data.mouse.y=Absolute(py,bounds.Height);
                    if(Send(move))break;
                }
                SetCursorPos(bounds.Left+px,bounds.Top+py);break;
            case "k":
                int vk=int.Parse(fields[1]);
                if(vk<255&&keyboard)Key(vk+(fields[2]=="1"?256:0),fields[3]=="1");
                break;
            case "b":if(mouse)Button(int.Parse(fields[1]),fields[2]=="1");break;
            case "w":
                if(!mouse)break;
                Input e=new Input();e.data.mouse.flags=0x800;
                e.data.mouse.data=unchecked((uint)int.Parse(fields[1]));Send(e);break;
        }
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        closing=true;timer.Stop();StopShare();Application.RemoveMessageFilter(this);
        SystemEvents.SessionSwitch-=SessionChanged;
        UnregisterHotKey(Handle,1);UnregisterHotKey(Handle,2);
        if(barShortcut)UnregisterHotKey(Handle,3);
        if(indicator!=null)indicator.Dispose();
        if(indicatorMenu!=null)indicatorMenu.Dispose();
        hints.Dispose();
        if(main){
            ReleaseMouse();
            if(keyboard&&previous!=IntPtr.Zero&&GetForegroundWindow()==Handle)SetForegroundWindow(previous);
        }else Release("reset");
        base.OnFormClosing(e);
    }
    static int Geometry(){
        var rect=new Rectangle(-1920,-300,3840,2160);
        if(Entry("right",new Point(1919,1859),rect,1280,720)!=new Point(4,719))return 1;
        if(Entry("left",new Point(-1920,-300),rect,1280,720)!=new Point(1275,0))return 2;
        if(Entry("above",new Point(-1920,-300),rect,1280,720)!=new Point(0,715))return 3;
        if(Entry("below",new Point(1919,1859),rect,1280,720)!=new Point(1279,4))return 4;
        if(!Back("right",-1,30,80,90)||!Back("left",80,30,80,90)||
           !Back("above",20,90,80,90)||!Back("below",20,-1,80,90))return 5;
        foreach(var side in new[]{"right","left","above","below"})
            if(Back(side,40,50,80,90))return 6;
        if(Strip("right",rect).Right!=1920||Strip("above",rect).Top!=-300)return 7;
        if(Strip("left",rect).Left!=-1920||Strip("below",rect).Bottom!=1860)return 8;
        if(Decode(Encode("සිංහල 📎"))!="සිංහල 📎")return 9;
        if(BarButton(new Point(322,18),376)!=1||BarButton(new Point(358,18),376)!=2)return 10;
        if(BarButton(new Point(300,18),376)!=0||BarButton(new Point(358,46),376)!=0)return 11;
        if(BarOpacity(true,false)!=0||BarOpacity(false,true)!=1||(byte)(BarOpacity(true,true)*255)!=1)return 12;
        double rest=0;
        if(Pixels(1,.5,ref rest)!=0||Pixels(1,.5,ref rest)!=1||Pixels(-5,1,ref rest)!=-5)return 13;
        if(Marshal.SizeOf(typeof(RawPacket))!=24+Marshal.SizeOf(typeof(RawHeader)))return 14;
        foreach(var n in new[]{720,1080,1920,3840,7680})
            for(int i=0;i<n;i++)if(Absolute(i,n)*n/65536!=i)return 15;
        if(!Unchanged(Snapshot(new[]{Application.ExecutablePath}))||
            Unchanged(null)||Snapshot(new[]{Application.StartupPath})!=null)return 16;
        return 0;
    }
    [STAThread] static int Main(string[] args){
        if(args.Length==1&&args[0]=="geometry")return Geometry();
        if(!(args.Length==1&&args[0]=="second"||args.Length==5&&args[0]=="main"))return 1;
        SetProcessDPIAware();Application.EnableVisualStyles();
        using(var window=new Desk(args))Application.Run(window);
        return 0;
    }
}
