package app.omnilink.local;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.system.Os;
import android.system.StructStatVfs;
import java.io.*;
import java.lang.ref.WeakReference;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
import org.json.*;

public class Transfer extends Service {
    static volatile boolean active;
    static WeakReference<Main> screen=new WeakReference<>(null);
    private static final long GB=1000000000L;
    private final ExecutorService pool=Executors.newFixedThreadPool(4);
    private volatile boolean stop;
    private Thread worker;
    private String base,pin,token;
    private SSLSocketFactory tls;
    private PowerManager.WakeLock wake;
    private NotificationManager nm;
    private static final class Failure extends IOException {Failure(String msg){super(msg);}}
    static JSONObject details(Context context,Uri uri)throws Exception{
        try(Cursor c=context.getContentResolver().query(uri,null,null,null,null)){
            if(c==null||!c.moveToFirst())throw new IOException();
            int column=c.getColumnIndexOrThrow(OpenableColumns.SIZE),date=c.getColumnIndex("last_modified");
            if(c.isNull(column)||c.getLong(column)<0)throw new IOException();
            return new JSONObject().put("name",c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)))
                .put("size",c.getLong(column)).put("stamp",date<0?"":c.getString(date));
        }
    }
    @Override public IBinder onBind(Intent i){return null;}
    Notification note(String title,String text,int percent){
        PendingIntent cancel=PendingIntent.getService(this,0,new Intent(this,Transfer.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder n=new Notification.Builder(this,"quick").setSmallIcon(R.drawable.mark).setOnlyAlertOnce(true)
           .setContentTitle(title).setContentText(text).setContentIntent(open);
        if(percent>=0)n.setProgress(100,percent,false).setOngoing(true).addAction(new Notification.Action.Builder(null,"Stop",cancel).build());
        return n.build();
    }
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(i==null||"stop".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        if(worker!=null)return START_NOT_STICKY;
        active=true;
        nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("quick","QuickSend",NotificationManager.IMPORTANCE_LOW));
        startForeground(30,note("QuickSend","Preparing transfer",0));
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"OmniLink:QuickSend");
        wake.acquire(6L*60*60*1000);
        worker=new Thread(()->{
            boolean ok=false;String message="Transfer stopped";
            try{
                base=i.getStringExtra("root")+"turbo/";pin=i.getStringExtra("pin");
                JSONObject p=new JSONObject(i.getStringExtra("request"));
                token=p.getString("token");tls=socketFactory();
                if(p.has("id")){
                    runFile(i.getData(),null,p.getString("id"));message="Saved to selected document";
                }else{
                    ArrayList<Uri> files=i.getParcelableArrayListExtra("files");
                    if(files==null||files.isEmpty())throw new Failure("Choose files first.");
                    for(Uri file:files)runFile(file,p.getJSONArray("to"),null);
                    message="Sent to PC";
                }
                ok=true;
            }catch(Exception e){
                Throwable cause=e instanceof ExecutionException?e.getCause():e;
                if(!stop)message=cause instanceof Failure?cause.getMessage():"Check Wi-Fi and local storage. Select the same file to retry.";
            }finally{
                Main m=screen.get();
                try{if(m!=null)m.emit(new JSONObject().put("event",ok?"done":"error").put("message",message));
                    nm.notify(31,note("OmniLink",message,-1));}catch(Exception ignored){}
                stopSelf();
            }
        },"QuickSend");
        worker.start();return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId,int type){stopSelf();}
    @Override public void onDestroy(){
        active=false;stop=true;if(worker!=null)worker.interrupt();pool.shutdownNow();
        if(wake!=null&&wake.isHeld())wake.release();
        super.onDestroy();
    }
    static String hash(byte[] data)throws GeneralSecurityException{
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder h=new StringBuilder();
        for(byte b:digest)h.append(String.format(Locale.ROOT,"%02x",b&255));return h.toString();
    }
    SSLSocketFactory socketFactory()throws Exception{
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String type)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String type)throws CertificateException{
                try{if(chain.length>0&&pin.equals(hash(chain[0].getEncoded())))return;}
                catch(Exception ignored){}
                throw new CertificateException("PC certificate mismatch");
            }
        }},null);
        return ctx.getSocketFactory();
    }
    void check()throws InterruptedIOException{
        if(stop||Thread.currentThread().isInterrupted())throw new InterruptedIOException();
    }
    byte[] request(String route,byte[] data,String sha,int length)throws Exception{
        for(int attempt=0;;attempt++){
            check();
            HttpsURLConnection c=(HttpsURLConnection)new URL(base+route).openConnection();
            try{
                c.setSSLSocketFactory(tls);c.setInstanceFollowRedirects(false);c.setRequestMethod("POST");
                c.setConnectTimeout(10000);c.setReadTimeout("start".equals(route)?125000:35000);
                c.setRequestProperty("Authorization","Bearer "+token);c.setRequestProperty("X-Omni","1");
                if(sha!=null)c.setRequestProperty("X-Digest",sha);
                c.setDoOutput(true);c.setFixedLengthStreamingMode(data.length);
                try(OutputStream out=c.getOutputStream()){out.write(data);}
                if(c.getResponseCode()!=200){
                    try(InputStream err=c.getErrorStream()){
                        if(err!=null)throw new Failure(new JSONObject(new String(readAll(err),"UTF-8")).optString("error","Transfer failed"));
                    }
                    throw new Failure("Check the Windows host.");
                }
                try(InputStream in=c.getInputStream()){
                    if(length<0)return readAll(in);
                    byte[] bytes=new byte[length];new DataInputStream(in).readFully(bytes);
                    if(!hash(bytes).equals(c.getHeaderField("X-Digest")))throw new Failure("Verification failed");
                    return bytes;
                }
            }catch(IOException ex){
                if(ex instanceof Failure||ex instanceof SSLException||attempt>=3)throw ex;
                Thread.sleep(1000L<<attempt);
            }finally{c.disconnect();}
        }
    }
    byte[] readAll(InputStream in)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] buf=new byte[65536];int n;
        while((n=in.read(buf))!=-1)out.write(buf,0,n);
        return out.toByteArray();
    }
    JSONObject json(String path,JSONObject p)throws Exception{
        return new JSONObject(new String(request(path,p.toString().getBytes("UTF-8"),null,-1),"UTF-8"));
    }
    byte[] read(FileChannel ch,long pos,int len)throws Exception{
        ByteBuffer b=ByteBuffer.allocate(len);
        while(b.hasRemaining()){check();if(ch.read(b,pos+b.position())<=0)throw new EOFException();}
        return b.array();
    }
    void progress(String name,long done,long size,double rate,int lanes,String phase)throws Exception{
        int percent=(int)(100.0*done/Math.max(1,size));
        nm.notify(30,note((size>=GB?"Turbo":"QuickSend")+" • "+percent+"%",phase+String.format(Locale.ROOT," • %.1f MB/s",rate/1e6),percent));
        Main m=screen.get();
        if(m!=null)m.emit(new JSONObject().put("event","progress").put("name",name).put("bytes",done)
          .put("total",size).put("rate",rate).put("lanes",lanes).put("phase",phase));
    }

    void runFile(Uri uri,JSONArray to,String download)throws Exception{
        boolean receive=download!=null;
        JSONObject p=receive?new JSONObject().put("id",download):details(this,uri);
        if(!receive)p.put("bytes",p.getLong("size")).put("to",to);
        if(!receive)progress(p.getString("name"),0,p.getLong("size"),0,1,"Waiting for PC approval");
        JSONObject info=json(receive?"info":"start",p);
        String id=info.getString("id"),name=info.getString("name");
        long size=info.getLong("bytes");int block=info.getInt("block");
        if(!id.matches("[A-Za-z0-9_-]{32}")||size<0||(block!=4194304&&block!=16777216))throw new Failure("Invalid file details");
        boolean turbo=size>=GB;
        SharedPreferences prefs=getSharedPreferences("partials",0);
        File log=new File(getFilesDir(),id+".log");
        JSONObject hashes=receive?new JSONObject():info.getJSONObject("hashes");
        try(ParcelFileDescriptor fd=getContentResolver().openFileDescriptor(uri,receive?"rw":"r");
            FileInputStream input=new ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(fd.getFileDescriptor()));
            FileOutputStream output=receive?new ParcelFileDescriptor.AutoCloseOutputStream(ParcelFileDescriptor.dup(fd.getFileDescriptor())):null){
            FileChannel in=input.getChannel(),out=receive?output.getChannel():null;
            try{in.position(0);}catch(IOException e){throw new Failure("Choose a seekable local document or use compatibility mode.");}
            if(receive){
                if(turbo&&uri.toString().equals(prefs.getString(id,null))&&log.exists()){
                    try(BufferedReader rows=new BufferedReader(new FileReader(log))){
                        String row;while((row=rows.readLine())!=null){
                            String[] parts=row.split(" ");if(parts.length==2)hashes.put(parts[0],parts[1]);
                        }
                    }
                }else{
                    if(in.size()!=0)throw new Failure("Choose a new empty destination.");
                    if(log.exists()&&!log.delete())throw new IOException();
                    if(turbo)prefs.edit().putString(id,uri.toString()).commit();
                }
            }
            long done=0;
            List<Integer> todo=new ArrayList<>();
            for(int i=0;(long)i*block<size;i++){
                check();long pos=(long)i*block;int len=(int)Math.min(block,size-pos);
                String expected=hashes.optString(""+i,"");
                if(!expected.isEmpty()&&in.size()>=pos+len&&hash(read(in,pos,len)).equals(expected)){
                    done+=len;if(i%8==0)progress(name,done,size,0,1,"Verifying");
                }else if(!expected.isEmpty()&&!receive)throw new Failure("File changed. Choose the original file or rename this copy.");
                else todo.add(i);
            }
            if(receive){
                StructStatVfs disk=Os.fstatvfs(fd.getFileDescriptor());
                if(disk.f_bavail*disk.f_frsize<size-done)throw new Failure("Not enough free space at destination.");
            }
            int lanes=1,step=0;
            double previous=0,rate=0;
            String phase=receive?"Receiving":"Sending";
            progress(name,done,size,0,lanes,phase);
            CompletionService<Integer> batch=new ExecutorCompletionService<>(pool);
            for(int next=0;next<todo.size();){
                int count=Math.min(lanes,todo.size()-next);
                long start=System.nanoTime(),moved=0;
                for(int k=0;k<count;k++){
                    int index=todo.get(next++);long pos=(long)index*block;
                    int len=(int)Math.min(block,size-pos);
                    batch.submit(()->{
                        check();
                        String query="?id="+id+"&index="+index;
                        if(receive){
                            byte[] bytes=request("get"+query,new byte[0],null,len);
                            ByteBuffer b=ByteBuffer.wrap(bytes);
                            while(b.hasRemaining()){check();if(out.write(b,pos+b.position())<=0)throw new IOException();}
                            if(turbo){
                                String row=index+" "+hash(bytes)+"\n";
                                synchronized(log){try(FileWriter f=new FileWriter(log,true)){f.write(row);}}
                            }
                        }else{
                            byte[] data=read(in,pos,len);
                            request("put"+query,data,hash(data),-1);
                        }
                        return len;
                    });
                }
                for(int k=0;k<count;k++){
                    int n=batch.take().get();done+=n;moved+=n;
                    double current=moved*1e9/Math.max(1,System.nanoTime()-start);
                    progress(name,done,size,rate>0?rate:current,lanes,phase);
                }
                rate=moved*1e9/Math.max(1,System.nanoTime()-start);
                if(turbo&&count==lanes){
                    if(step==0&&lanes<4){previous=rate;lanes*=2;step=1;}
                    else if(step==1&&rate<previous*1.04){lanes/=2;step=2;}
                    else if(step==1&&lanes<4){previous=rate;lanes*=2;}
                    else step=step>=10?0:step+1;
                }
            }
            check();
            JSONObject ref=new JSONObject().put("id",id);
            if(receive){
                out.truncate(size);out.force(true);
                if(out.size()!=size)throw new Failure("Incomplete file.");
                log.delete();prefs.edit().remove(id).apply();
                try{json("received",ref);}catch(Exception ignored){}
            }else{
                if(!details(this,uri).optString("stamp").equals(p.optString("stamp")))throw new Failure("Source changed during transfer.");
                json("finish",ref);
            }
        }
        if(receive)try{getContentResolver().releasePersistableUriPermission(uri,Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);}catch(Exception ignored){}
    }
}
