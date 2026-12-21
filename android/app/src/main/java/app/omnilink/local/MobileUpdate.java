package app.omnilink.local;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.Locale;

final class MobileUpdate {
    private static final String BASE="https://omnilink-beryl.vercel.app";
    private final Activity app;
    private boolean busy;
    MobileUpdate(Activity activity){app=activity;}
    static String version(Context ctx){
        try{return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(),0).versionName;}
        catch(PackageManager.NameNotFoundException e){return "Unknown";}
    }
    private void ui(Runnable work){
        app.runOnUiThread(()->{
            busy=false;
            if(!app.isFinishing()&&!app.isDestroyed())work.run();
        });
    }
    private void message(String text){Toast.makeText(app,text,Toast.LENGTH_LONG).show();}
    private static InputStream open(String path)throws IOException{
        HttpURLConnection c=(HttpURLConnection)new URL(BASE+path).openConnection();
        c.setConnectTimeout(10000);c.setReadTimeout(20000);c.setUseCaches(false);
        if(c.getResponseCode()!=200)throw new IOException();
        return c.getInputStream();
    }
    void check(){check(false);}
    void check(boolean silent){
        if(busy||app.isFinishing()||app.isDestroyed())return;
        busy=true;if(!silent)message("Checking for updates…");
        new Thread(()->{
            try(InputStream stream=open("/mobile.json")){
                ByteArrayOutputStream payload=new ByteArrayOutputStream();
                byte[] buf=new byte[4096];int n;
                while((n=stream.read(buf))!=-1){payload.write(buf,0,n);if(payload.size()>16384)throw new IOException();}
                JSONObject data=new JSONObject(payload.toString("UTF-8"));
                String next=data.getString("version"),hash=data.getString("android");
                int code=data.getInt("androidCode");
                if(!next.matches("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}")||!hash.matches("[a-f0-9]{64}"))throw new IOException();
                long installed=app.getPackageManager().getPackageInfo(app.getPackageName(),0).getLongVersionCode();
                ui(()->{
                    if(code<=installed){if(!silent)message("OmniLink "+version(app)+" is up to date.");return;}
                    new AlertDialog.Builder(app).setTitle("OmniLink "+next+" is available")
                        .setMessage("Download the APK and review the update in the Android installer?")
                        .setNegativeButton("Later",null).setPositiveButton("Download",(d,i)->download(next,hash,code)).show();
                });
            }catch(Exception e){ui(()->{if(!silent)message("Could not check for updates. Check your internet connection.");});}
        },"UpdateCheck").start();
    }
    private void download(String next,String hash,int code){
        if(busy)return;
        busy=true;message("Downloading and verifying update…");
        new Thread(()->{
            File dir=new File(app.getCacheDir(),"updates");
            File file=new File(dir,"OmniLink.apk");
            try{
                if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                try(InputStream in=open("/downloads/OmniLink-Android-"+next+".apk");OutputStream out=new FileOutputStream(file)){
                    int n;long size=0;byte[] block=new byte[65536];
                    while((n=in.read(block))!=-1){
                        size+=n;if(size>128L*1024*1024)throw new IOException();
                        digest.update(block,0,n);out.write(block,0,n);
                    }
                }
                StringBuilder hex=new StringBuilder();
                for(byte b:digest.digest())hex.append(String.format(Locale.ROOT,"%02x",b&255));
                if(!hash.equals(hex.toString()))throw new IOException();
                PackageManager pm=app.getPackageManager();
                PackageInfo pkg=pm.getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
                if(pkg==null||!app.getPackageName().equals(pkg.packageName)||!next.equals(pkg.versionName)||
                    pkg.getLongVersionCode()!=code||pkg.signingInfo==null||pkg.signingInfo.hasMultipleSigners()||
                    !pm.hasSigningCertificate(app.getPackageName(),pkg.signingInfo.getApkContentsSigners()[0].toByteArray(),PackageManager.CERT_INPUT_RAW_X509))
                    throw new IOException();
                ui(()->install(file));
            }catch(Exception e){file.delete();ui(()->message("Could not verify this update. The current app was kept."));}
        },"UpdateDownload").start();
    }
    private void install(File file){
        try{
            if(!app.getPackageManager().canRequestPackageInstalls()){
                new AlertDialog.Builder(app).setTitle("Allow this update?")
                    .setMessage("Android needs permission to install apps from OmniLink. Review the permission in Settings, then return and tap Check for updates again.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Settings",(d,i)->app.startActivity(
                        new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+app.getPackageName())))).show();
                return;
            }
            Uri uri=FileProvider.getUriForFile(app,app.getPackageName()+".updates",file);
            app.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        }catch(Exception e){message("Open the downloads page to install this update.");}
    }
}
