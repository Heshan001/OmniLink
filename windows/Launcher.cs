using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Text;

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
    [STAThread] static void Main(){
        Application.EnableVisualStyles();
        string dir=AppDomain.CurrentDomain.BaseDirectory;
        host=new Process{StartInfo=new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),"server.mjs --host --tray"){
            CreateNoWindow=true,WorkingDirectory=dir,UseShellExecute=false,
            RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true
        }};
        host.StartInfo.EnvironmentVariables.Remove("NODE_OPTIONS");
        host.StartInfo.EnvironmentVariables.Remove("OMNI_PORT");
        var context=new ApplicationContext();
        var dispatcher=new Control();
        var handle=dispatcher.Handle;
        var menu=new ContextMenuStrip();
        menu.Items.Add("Open OmniLink",null,(s,e)=>Open());
        menu.Items.Add("Stop sharing and quit",null,(s,e)=>context.ExitThread());
        tray=new NotifyIcon{Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath),Text="OmniLink · Local sharing",ContextMenuStrip=menu,Visible=true};
        tray.DoubleClick+=(s,e)=>Open();
        host.OutputDataReceived+=(s,e)=>{
            if(e.Data!=null&&e.Data.StartsWith("http://127.0.0.1:43780/#admin=")){
                url=e.Data;dispatcher.BeginInvoke(new Action(Open));
            }
        };
        host.ErrorDataReceived+=(s,e)=>{if(e.Data!=null&&errors.Length<900)errors.AppendLine(e.Data);};
        host.EnableRaisingEvents=true;
        host.Exited+=(s,e)=>dispatcher.BeginInvoke(new Action(()=>{
            if(host.ExitCode!=0)MessageBox.Show("Host could not start. Check whether OmniLink is already running.\n"+errors.ToString(),"OmniLink");
            context.ExitThread();
        }));
        try{
            host.Start();host.BeginOutputReadLine();host.BeginErrorReadLine();
            Application.Run(context);
        }catch(Exception e){MessageBox.Show(e.Message,"OmniLink");}
        finally{
            tray.Visible=false;tray.Dispose();
            try{if(!host.HasExited){host.StandardInput.Close();if(!host.WaitForExit(1500))host.Kill();}}catch{}
            host.Dispose();
        }
    }
}
