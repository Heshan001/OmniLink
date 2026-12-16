using System;
using System.Linq;
using System.IO;
using System.Net;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Web.Script.Serialization;
using System.Text;
using Map = System.Collections.Generic.Dictionary<string,object>;

// Only the local Node host can speak this line-based stdin/stdout protocol.
// No command interpreter, caller-provided processes, or unrestricted key chords.
class Bridge {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Placement {
        public int length, flags, show;
        public Point min,max;
        public Rect normal;
    }
    delegate bool Callback(IntPtr handle, IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback,IntPtr extra);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h,ref Placement p);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h,ref Placement p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h,int show);
    [DllImport("user32.dll")] static extern bool LockWorkStation();
    [DllImport("user32.dll")] static extern void keybd_event(byte code,byte scan,uint flags,UIntPtr ex);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags,int x,int y,uint data,UIntPtr ex);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static JavaScriptSerializer json=new JavaScriptSerializer();
    static string AppName(IntPtr h) {
        int pid; GetWindowThreadProcessId(h,out pid);
        try {using(var p=Process.GetProcessById(pid)) return p.ProcessName;} catch{return "";}
    }
    class Window {
        public long handle;
        public string app;
        public int ordinal;
        public Placement position;
    }
    static List<Window> Windows(){
        var list=new List<Window>();
        EnumWindows(delegate(IntPtr h,IntPtr _) {
            if(!IsWindowVisible(h)||h==GetShellWindow()||GetWindowTextLengthW(h)==0)return true;
            string app=AppName(h);
            if(app==""||app=="ShellExperienceHost"||app=="SearchHost")return true;
            Placement p=new Placement();p.length=Marshal.SizeOf(p);
            if(GetWindowPlacement(h,ref p)){
                p.flags=0;
                list.Add(new Window{handle=h.ToInt64(),app=app,position=p,ordinal=list.Count(w=>w.app==app)});
            }
            return list.Count<100;
        },IntPtr.Zero);
        return list;
    }
    static readonly Dictionary<string,int> Keys=new Dictionary<string,int>{
        {"volUp",175},{"volDown",174},{"mute",173},{"next",176},{"previous",177},{"play",179},
        {"enter",13},{"backspace",8},{"tab",9},{"slideNext",34},{"slidePrev",33},{"full",122},{"refresh",116},
        {"escape",27},{"left",37},{"up",38},{"right",39},{"down",40},{"space",32}
    };
    static readonly Dictionary<string,int> Ctrl=new Dictionary<string,int>{
        {"copy",67},{"paste",86},{"undo",90},{"save",83},{"redo",89},{"find",70},{"bold",66},{"italic",73},
        {"newTab",84},{"closeTab",87},{"nextTab",9},{"selectAll",65}
    };
    static void Press(string name){
        bool ctrl=Ctrl.ContainsKey(name);byte code=(byte)(ctrl?Ctrl[name]:Keys[name]);
        if(ctrl)keybd_event(17,0,0,UIntPtr.Zero);
        keybd_event(code,0,0,UIntPtr.Zero);keybd_event(code,0,2,UIntPtr.Zero);
        if(ctrl)keybd_event(17,0,2,UIntPtr.Zero);
    }
    [StructLayout(LayoutKind.Sequential)] struct Keyboard { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x,y; public uint data,flags,time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Payload {
        [FieldOffset(0)] public Keyboard keyboard;
        [FieldOffset(0)] public Mouse mouse;
    }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Payload payload; }
    [DllImport("user32.dll")] static extern uint SendInput(uint count,Input[] inputs,int size);
    static bool TypeText(string text){
        if(text.Length==0||text.Length>1024||text.Any(Char.IsControl))throw new ArgumentException();
        var events=new Input[text.Length*2];
        for(int i=0;i<events.Length;i++){
            events[i].type=1;
            events[i].payload.keyboard.scan=text[i/2];
            events[i].payload.keyboard.flags=i%2==0?4u:6u;
        }
        if(SendInput((uint)events.Length,events,Marshal.SizeOf(typeof(Input)))!=events.Length)throw new InvalidOperationException();
        return true;
    }
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h,uint msg,IntPtr wParam,IntPtr lParam);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights,bool inherit,int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr process);
    [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr process);
    class TaskWindow {
        public int pid;
        public string app;
        public long handle,bytes;
        public bool minimized;
    }
    static List<TaskWindow> Tasks(){
        var result=new List<TaskWindow>();
        int session;
        using(var self=Process.GetCurrentProcess())session=self.SessionId;
        foreach(var w in Windows()){
            IntPtr h=new IntPtr(w.handle);
            if(GetWindow(h,4)!=IntPtr.Zero)continue;
            int pid;GetWindowThreadProcessId(h,out pid);
            try{
                using(var p=Process.GetProcessById(pid)){
                    if(p.SessionId!=session||p.ProcessName!=w.app)continue;
                    switch(w.app.ToLowerInvariant()){
                        case "explorer":case "omnilink":case "bridge":case "applicationframehost":
                        case "startmenuexperiencehost":case "textinputhost":case "shellexperiencehost":
                        case "searchhost":case "taskmgr":case "dwm":case "systemsettings":continue;
                    }
                    result.Add(new TaskWindow{pid=pid,handle=w.handle,app=w.app,bytes=p.WorkingSet64,minimized=IsIconic(h)});
                }
            }catch(ArgumentException){}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
        }
        return result.OrderByDescending(w=>w.bytes).ToList();
    }
    static bool ChangeWindow(Map data){
        var w=Tasks().Single(v=>v.pid==Convert.ToInt32(data["pid"])&&v.handle==Convert.ToInt64(data["handle"]));
        var h=new IntPtr(w.handle);
        int pid;GetWindowThreadProcessId(h,out pid);
        if(pid!=w.pid)throw new InvalidOperationException();
        switch((string)data["op"]){
            case "restore":if(w.minimized)ShowWindowAsync(h,9);SetForegroundWindow(h);return true;
            case "minimize":return ShowWindowAsync(h,6);
            case "close":return PostMessageW(h,0x10,IntPtr.Zero,IntPtr.Zero);
            default:throw new ArgumentException();
        }
    }
    static object Trim(){
        int eligible=0,changed=0;long bytes=0;
        foreach(var group in Tasks().GroupBy(w=>w.pid)){
            if(!group.All(w=>w.minimized))continue;
            eligible++;
            var handle=OpenProcess(0x0100|0x1000,false,group.Key);
            if(handle==IntPtr.Zero)continue;
            try{
                using(var p=Process.GetProcessById(group.Key)){
                    if(p.ProcessName!=group.First().app||!group.All(w=>IsIconic(new IntPtr(w.handle))))continue;
                    long before=p.WorkingSet64;
                    if(!EmptyWorkingSet(handle))continue;
                    changed++;p.Refresh();bytes+=Math.Max(0L,before-p.WorkingSet64);
                }
            }catch(ArgumentException){}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
            finally{CloseHandle(handle);}
        }
        return new {eligible=eligible,changed=changed,bytes=bytes};
    }
    static object Run(Map data){
        switch((string)data["cmd"]){
            case "text":return TypeText((string)data["text"]);
            case "tasks":return Tasks();
            case "window":return ChangeWindow(data);
            case "trim":return Trim();
            case "status":
                var drive=new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory));
                var net=System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces()
                  .Where(v=>v.NetworkInterfaceType!=System.Net.NetworkInformation.NetworkInterfaceType.Loopback&&v.OperationalStatus==System.Net.NetworkInformation.OperationalStatus.Up)
                  .Select(v=>v.GetIPv4Statistics()).Sum(v=>v.BytesReceived+v.BytesSent);
                return new {app=AppName(GetForegroundWindow()),disk=Math.Round(100.0-100.0*drive.AvailableFreeSpace/drive.TotalSize),freeGB=drive.AvailableFreeSpace/1073741824,net=net};
            case "capture":return Windows();
            case "restore":
                var targets=json.Deserialize<Window[]>(json.Serialize(data["items"]));
                var current=Windows();int n=0;
                foreach(var target in targets){
                    var w=current.Find(p=>p.handle==target.handle&&p.app==target.app)??current.Find(p=>p.app==target.app&&p.ordinal==target.ordinal);
                    if(w==null)continue;
                    var pos=target.position;pos.length=Marshal.SizeOf(pos);
                    if(SetWindowPlacement(new IntPtr(w.handle),ref pos))n++;
                    current.Remove(w);
                }
                return n;
            case "hide":
                foreach(var w in Windows())ShowWindowAsync(new IntPtr(w.handle),6);
                return true;
            case "lock":if(!LockWorkStation())throw new InvalidOperationException();return true;
            case "key":Press((string)data["key"]);return true;
            case "pointer":
                string button=(string)data["button"];
                if(button=="left"||button=="right"){
                    uint flag=button=="left"?2u:8u;
                    mouse_event(flag,0,0,0,UIntPtr.Zero);mouse_event(flag*2,0,0,0,UIntPtr.Zero);
                } else mouse_event(1,(int)data["x"],(int)data["y"],0,UIntPtr.Zero);
                return true;
            case "link":
                var uri=new Uri((string)data["url"],UriKind.Absolute);
                if((uri.Scheme!="http"&&uri.Scheme!="https")||uri.UserInfo.Length>0)throw new ArgumentException();
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});return true;
            default:throw new ArgumentException();
        }
    }
    static void Certificate(string ip){
        using(var rsa=new RSACng(2048)){
            var request=new CertificateRequest("CN=OmniLink Local",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            var san=new SubjectAlternativeNameBuilder();san.AddIpAddress(IPAddress.Parse(ip));request.CertificateExtensions.Add(san.Build());
            request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection{new Oid("1.3.6.1.5.5.7.3.1")},true));
            using(var cert=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-10),DateTimeOffset.UtcNow.AddDays(30)))
            using(var sha=SHA256.Create()){
                string pass=Guid.NewGuid().ToString("N");
                Console.WriteLine(json.Serialize(new{pass=pass,pfx=Convert.ToBase64String(cert.Export(X509ContentType.Pfx,pass)),fingerprint=BitConverter.ToString(sha.ComputeHash(cert.RawData)).Replace("-","").ToLowerInvariant()}));
            }
        }
    }
    static void Main(string[] args){
        Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
        if(args.Length==2&&args[0]=="certificate"){Certificate(args[1]);return;}
        SetProcessDPIAware();
        string line;
        while((line=Console.ReadLine())!=null){
            string id=null;
            try{
                var r=json.Deserialize<Map>(line);id=(string)r["id"];
                Console.WriteLine(json.Serialize(new{id=id,ok=true,data=Run(r)}));
            }catch{Console.WriteLine(json.Serialize(new{id=id,ok=false}));}
        }
    }
}
