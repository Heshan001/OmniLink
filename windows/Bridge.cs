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
    static object Run(Map data){
        switch((string)data["cmd"]){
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
