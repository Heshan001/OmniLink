using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Text;
using System.Text.RegularExpressions;

static class Launcher {
    static Process host;
    static NotifyIcon tray;
    static string url;
    static StringBuilder errors=new StringBuilder();
    static void Open(){
        if(url==null)return;
        foreach(var root in new[]{Environment.SpecialFolder.ProgramFilesX86,Environment.SpecialFolder.ProgramFiles,Environment.SpecialFolder.LocalApplicationData}){
            var edge=Path.Combine(Environment.GetFolderPath(root),@"Microsoft\Edge\Application\msedge.exe");
            if(!File.Exists(edge))continue;
            Process.Start(new ProcessStartInfo(edge,"--app="+url){UseShellExecute=false});
            return;
        }
        Process.Start(new ProcessStartInfo(url){UseShellExecute=true});
    }
    static readonly string root=AppDomain.CurrentDomain.BaseDirectory;
    static readonly string slots=Path.Combine(root,".omnilink");
    static readonly string pointer=Path.Combine(slots,"current.txt");
    static bool ValidSlot(string value){
        return value!=null&&Regex.IsMatch(value,@"\A[a-f0-9]{32}\z");
    }
    static string Resolve(string slot){
        if(!ValidSlot(slot))return root;
        string dir=Path.Combine(slots,slot);
        if(!File.Exists(Path.Combine(dir,"server.mjs"))||!File.Exists(Path.Combine(dir,@"runtime\node.exe")))return root;
        return dir;
    }
    static void Promote(string slot){
        string temp=pointer+"."+Guid.NewGuid().ToString("N");
        File.WriteAllText(temp,slot);
        if(File.Exists(pointer))File.Replace(temp,pointer,null);
        else File.Move(temp,pointer);
    }
    [STAThread] static void Main(string[] args){
        Application.EnableVisualStyles();
        string candidate=args.Length==2&&args[0]=="--try-update"&&ValidSlot(args[1])?args[1]:null;
        string current=File.Exists(pointer)?File.ReadAllText(pointer).Trim():null;
        string dir=Resolve(candidate??current),next=null;
        bool fallback=false;
        if(candidate!=null&&dir==root){candidate=null;dir=Resolve(current);}
        host=new Process{StartInfo=new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),"server.mjs --host --tray"){
            CreateNoWindow=true,WorkingDirectory=dir,UseShellExecute=false,
            RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true
        }};
        host.StartInfo.EnvironmentVariables.Remove("NODE_OPTIONS");
        host.StartInfo.EnvironmentVariables.Remove("OMNI_PORT");
        host.StartInfo.EnvironmentVariables["OMNI_ROOT"]=root;
        var context=new ApplicationContext();
        var dispatcher=new Control();
        var handle=dispatcher.Handle;
        var menu=new ContextMenuStrip();
        menu.Items.Add("Open OmniLink",null,(s,e)=>Open());
        menu.Items.Add("Stop sharing and quit",null,(s,e)=>context.ExitThread());
        tray=new NotifyIcon{Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath),Text="OmniLink · Local sharing",ContextMenuStrip=menu,Visible=true};
        tray.DoubleClick+=(s,e)=>Open();
        host.OutputDataReceived+=(s,e)=>{
            if(e.Data!=null&&e.Data.StartsWith("update:")&&ValidSlot(e.Data.Substring(7)))next=e.Data.Substring(7);
            if(e.Data!=null&&e.Data.StartsWith("http://127.0.0.1:43780/#admin=")){
                string ready=e.Data;
                dispatcher.BeginInvoke(new Action(()=>{
                    if(candidate!=null){
                        try{Promote(candidate);}
                        catch{fallback=true;context.ExitThread();return;}
                    }
                    url=ready;Open();
                }));
            }
        };
        host.ErrorDataReceived+=(s,e)=>{if(e.Data!=null&&errors.Length<900)errors.AppendLine(e.Data);};
        host.EnableRaisingEvents=true;
        host.Exited+=(s,e)=>dispatcher.BeginInvoke(new Action(()=>{
            if(candidate!=null&&url==null)fallback=true;
            else if(host.ExitCode!=0&&host.ExitCode!=42)MessageBox.Show("Host could not start. Check whether OmniLink is already running.\n"+errors.ToString(),"OmniLink");
            context.ExitThread();
        }));
        try{
            host.Start();host.BeginOutputReadLine();host.BeginErrorReadLine();
            Application.Run(context);
        }catch(Exception e){
            if(candidate!=null&&url==null)fallback=true;
            else MessageBox.Show(e.Message,"OmniLink");
        }
        finally{
            tray.Visible=false;tray.Dispose();
            try{if(!host.HasExited){host.StandardInput.Close();if(!host.WaitForExit(1500))host.Kill();}}catch{}
            try{if(!host.HasExited||host.ExitCode!=42)next=null;}catch{next=null;}
            host.Dispose();
        }
        if(fallback){
            MessageBox.Show("The update could not start. Reopening the previous version.","OmniLink");
            Process.Start(Application.ExecutablePath);
        }else if(ValidSlot(next))Process.Start(Application.ExecutablePath,"--try-update "+next);
    }
}
