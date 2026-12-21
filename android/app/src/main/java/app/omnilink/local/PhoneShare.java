package app.omnilink.local;

import android.app.AlertDialog;
import android.content.*;
import android.graphics.*;
import android.net.*;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.format.Formatter;
import android.view.*;
import android.widget.*;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;

final class PhoneShare {
    private final Main app;
    private final TextView line,detail,cancel;
    private final ProgressBar bar;
    private final ImageView image;
    private PhonePipe pipe=new PhonePipe();
    private final java.util.List<PhonePipe> channels=new java.util.ArrayList<>();
    private final CountDownLatch consent=new CountDownLatch(1);
    private volatile boolean closed,approved;
    private AlertDialog prompt;
    private int last=-1;
    private boolean sending;
    boolean complete;

    PhoneShare(Main app,TextView line,ImageView image,ProgressBar bar,TextView detail,TextView cancel){
        this.app=app;this.line=line;this.image=image;this.bar=bar;this.detail=detail;this.cancel=cancel;
    }
    void close(){
        closed=true;for(var c:channels)c.close();consent.countDown();pipe.close();
        if(prompt!=null)prompt.dismiss();
    }
    private void update(Runnable job){
        app.runOnUiThread(()->{if(!closed&&!app.isFinishing()&&!app.isDestroyed())job.run();});
    }
    private InetAddress wifi()throws IOException{
        ConnectivityManager cm=app.getSystemService(ConnectivityManager.class);
        for(Network network:cm.getAllNetworks()){
            NetworkCapabilities caps=cm.getNetworkCapabilities(network);
            LinkProperties props=cm.getLinkProperties(network);
            if(props==null||caps==null||!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))continue;
            for(LinkAddress entry:props.getLinkAddresses()){
                InetAddress ip=entry.getAddress();
                if(ip instanceof Inet4Address&&ip.isSiteLocalAddress())return ip;
            }
        }
        throw new IOException();
    }
    private Bitmap qr(String code)throws Exception{
        int size=720;
        var matrix=new QRCodeWriter().encode(code,BarcodeFormat.QR_CODE,size,size);
        int[] pixels=new int[size*size];
        for(int y=0;y<size;y++)for(int x=0;x<size;x++)pixels[y*size+x]=matrix.get(x,y)?0xff101e3d:Color.WHITE;
        return Bitmap.createBitmap(pixels,size,size,Bitmap.Config.ARGB_8888);
    }
    private void progress(long done,long total){
        int percent=total==0?100:(int)(100.0*done/total);
        if(percent==last)return;
        last=percent;
        update(()->{
            image.setVisibility(View.GONE);bar.setVisibility(View.VISIBLE);bar.setProgress(percent);
            line.setText((sending?"Sending  ·  ":"Receiving  ·  ")+percent+"%");
            detail.setText(Formatter.formatFileSize(app,done)+" of "+Formatter.formatFileSize(app,total));
        });
    }
    private void send(Uri uri)throws Exception{
        JSONObject info=Transfer.details(app,uri);
        var file=new PhonePipe.FileInfo(info.getString("name"),info.getLong("size"));
        try(InputStream stream=app.getContentResolver().openInputStream(uri)){
            if(stream==null)throw new IOException();
            pipe.send(wifi(),file,stream,code->{
                Bitmap bitmap=qr(code);
                update(()->{
                    line.setText(file.name+"\n"+Formatter.formatFileSize(app,file.bytes));
                    image.setImageBitmap(bitmap);
                    detail.setText("On the other phone, tap Receive and scan within 2 minutes. Keep this code private.");
                });
            },this::progress);
            Dashboard.record(app,file,"Sent");
        }
    }
    private void receive(String code)throws Exception{
        var file=pipe.connect(code);
        pipe.sender=Uri.parse(code).getPathSegments().get(0);
        receive(file);
    }
    private void receive(PhonePipe.FileInfo file)throws Exception{
        if(file.bytes>Environment.getExternalStorageDirectory().getUsableSpace()){
            finish("Not enough space","Free up storage and try again.");return;
        }
        update(()->{
            prompt=new AlertDialog.Builder(app).setTitle("Incoming file")
                .setMessage((pipe.sender==null?"":"From "+pipe.sender+"\n")+file.name+"\n"+Formatter.formatFileSize(app,file.bytes)+"\n\nAccept to save to Downloads → OmniLink.")
                .setPositiveButton("Accept",(d,n)->{approved=true;consent.countDown();})
                .setNegativeButton("Decline",(d,n)->consent.countDown())
                .setOnCancelListener(d->consent.countDown()).show();
        });
        if(!consent.await(110,TimeUnit.SECONDS)||!approved||closed){finish("Transfer cancelled","No file saved.");return;}
        ContentResolver resolver=app.getContentResolver();
        ContentValues row=new ContentValues();
        row.put(MediaStore.Downloads.DISPLAY_NAME,file.name);
        row.put(MediaStore.Downloads.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS+"/OmniLink");
        row.put(MediaStore.Downloads.IS_PENDING,1);
        Uri dest=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,row);
        if(dest==null)throw new IOException();
        boolean saved=false;
        try{
            try(OutputStream stream=resolver.openOutputStream(dest,"w")){
                if(stream==null)throw new IOException();
                pipe.receive(file,stream,this::progress);
            }
            if(closed)throw new IOException();
            row.clear();row.put(MediaStore.Downloads.IS_PENDING,0);
            if(resolver.update(dest,row,null,null)!=1)throw new IOException();
            saved=true;
        }finally{if(!saved)resolver.delete(dest,null,null);}
        Dashboard.record(app,file,"Received");
        finish("File received","Saved in Downloads → OmniLink\n"+file.name);
        try{pipe.saved();}catch(Exception ignored){}
    }
    private void finish(String title,String message){
        update(()->{
            complete=true;
            if(prompt!=null)prompt.dismiss();
            app.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            image.setVisibility(View.GONE);bar.setVisibility(View.GONE);
            line.setText(title);detail.setText(message);cancel.setText("Done");
        });
    }
    void accept(PhonePipe incoming,PhonePipe.FileInfo file){
        pipe=incoming;
        new Thread(()->{
            try{receive(file);}
            catch(Exception e){finish("Transfer interrupted","Check storage and Wi-Fi.");}
            finally{pipe.close();}
        },"NearbySave").start();
    }
    void multi(Uri uri,java.util.List<Nearby.Peer> peers){
        java.util.Map<String,String> status=new java.util.LinkedHashMap<>();
        String name=Nearby.alias(app);
        for(var peer:peers)status.put(peer.name,"Waiting for approval");
        line.setText("Sending nearby");
        Runnable display=()->{
            StringBuilder text=new StringBuilder();
            for(var item:status.entrySet())text.append(item.getKey()).append(" · ").append(item.getValue()).append("\n");
            detail.setText(text);
        };
        display.run();
        java.util.concurrent.atomic.AtomicInteger remaining=new java.util.concurrent.atomic.AtomicInteger(peers.size());
        for(var target:peers){
            PhonePipe channel=new PhonePipe();channels.add(channel);
            new Thread(()->{
                boolean sent=false;
                try(InputStream stream=app.getContentResolver().openInputStream(uri)){
                    JSONObject info=Transfer.details(app,uri);
                    var file=new PhonePipe.FileInfo(info.getString("name"),info.getLong("size"));
                    int[] last={-1};
                    channel.nearbySend(target.ip,target.port,target.tag,name,file,stream,(done,total)->{
                        int pct=(int)(100.0*done/Math.max(1,total));
                        if(last[0]==pct)return;last[0]=pct;
                        update(()->{status.put(target.name,pct+"%");display.run();});
                    });
                    Dashboard.record(app,file,"Sent");sent=true;
                }catch(Exception ignored){}finally{channel.close();}
                String result=sent?"Sent":"Declined or interrupted";
                update(()->{status.put(target.name,result);display.run();
                    if(remaining.decrementAndGet()==0)finish("Transfer results",detail.getText().toString());});
            },"NearbySend").start();
        }
    }
    void begin(Uri uri,String code){
        sending=uri!=null;
        new Thread(()->{
            try{
                if(sending){send(uri);finish("File sent","The other phone saved your file.");}
                else receive(code);
            }catch(SocketTimeoutException e){finish("Timed out","Choose Send file again for a new code.");}
            catch(Exception e){finish("Transfer interrupted","Use the same private Wi-Fi. Check file access and storage, then try a new code.");}
            finally{pipe.close();}
        },"PhoneShare").start();
    }
}
