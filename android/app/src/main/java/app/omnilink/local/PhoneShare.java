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
    private volatile PhonePipe pipe=new PhonePipe();
    private final java.util.Set<PhonePipe> channels=ConcurrentHashMap.newKeySet();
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
    private void send(Uri uri,int index,int count)throws Exception{
        JSONObject info=Transfer.details(app,uri);
        var file=new PhonePipe.FileInfo(info.getString("name"),info.getLong("size"));
        try(InputStream stream=app.getContentResolver().openInputStream(uri)){
            if(stream==null)throw new IOException();
            pipe.send(wifi(),file,stream,code->{
                Bitmap bitmap=qr(code);
                update(()->{
                    image.setVisibility(View.VISIBLE);bar.setVisibility(View.GONE);
                    line.setText((count>1?"Scan code "+index+" of "+count+"\n":"")+file.name+"\n"+Formatter.formatFileSize(app,file.bytes));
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
        int dot=file.name.lastIndexOf('.');
        String mime=Dashboard.gallery(app)&&dot>0 ? android.webkit.MimeTypeMap.getSingleton()
            .getMimeTypeFromExtension(file.name.substring(dot+1).toLowerCase(java.util.Locale.ROOT)) : null;
        boolean imageFile=mime!=null&&mime.startsWith("image/"),video=mime!=null&&mime.startsWith("video/");
        String folder=imageFile?"Pictures":video?"Movies":"Downloads";
        update(()->{
            prompt=new AlertDialog.Builder(app).setTitle("Incoming file")
                .setMessage((pipe.sender==null?"":"From "+pipe.sender+"\n")+file.name+"\n"+Formatter.formatFileSize(app,file.bytes)+"\n\nAccept to save to "+folder+" → OmniLink.")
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
        Uri dest=null;
        String location="Downloads → OmniLink";
        if(imageFile||video){
            ContentValues media=new ContentValues(row);
            media.put(MediaStore.MediaColumns.MIME_TYPE,mime);
            media.put(MediaStore.MediaColumns.RELATIVE_PATH,(imageFile?Environment.DIRECTORY_PICTURES:Environment.DIRECTORY_MOVIES)+"/OmniLink");
            try{
                dest=resolver.insert(imageFile?MediaStore.Images.Media.EXTERNAL_CONTENT_URI:MediaStore.Video.Media.EXTERNAL_CONTENT_URI,media);
            }catch(RuntimeException unavailable){ /* Some providers reject unsupported formats. */ }
            if(dest!=null)location=folder+" → OmniLink";
        }
        if(dest==null)dest=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,row);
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
        Dashboard.record(app,file,"Received",location);
        finish("File received","Saved in "+location+"\n"+file.name);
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
    void multi(java.util.List<Uri> files,java.util.List<Nearby.Peer> peers){
        java.util.Map<Nearby.Peer,String> status=new java.util.LinkedHashMap<>();
        String name=Nearby.alias(app);
        for(var peer:peers)status.put(peer,"Waiting for approval");
        line.setText("Sending nearby");
        Runnable display=()->{
            StringBuilder text=new StringBuilder();
            for(var item:status.entrySet())text.append(item.getKey().name).append(" · ").append(item.getValue()).append("\n");
            detail.setText(text);
        };
        display.run();
        java.util.concurrent.atomic.AtomicInteger remaining=new java.util.concurrent.atomic.AtomicInteger(peers.size());
        for(var target:peers){
            new Thread(()->{
                int sent=0;
                java.util.List<String> failed=new java.util.ArrayList<>();
                for(int i=0;i<files.size();i++){
                    if(closed)return;
                    Uri uri=files.get(i);
                    String step=(i+1)+" of "+files.size();
                    PhonePipe channel=new PhonePipe();channels.add(channel);
                    String label=step;
                    try(channel){
                        if(closed)return;
                        JSONObject info=Transfer.details(app,uri);
                        var file=new PhonePipe.FileInfo(info.getString("name"),info.getLong("size"));
                        label=file.name;
                        String current=step+" · "+file.name;
                        update(()->{status.put(target,current+"\nWaiting for approval");display.run();});
                        try(InputStream stream=app.getContentResolver().openInputStream(uri)){
                            if(stream==null)throw new IOException();
                            int[] last={-1};
                            channel.nearbySend(target.ip,target.port,target.tag,name,file,stream,(done,total)->{
                                int pct=total==0?100:(int)(100.0*done/total);
                                if(last[0]==pct)return;last[0]=pct;
                                update(()->{status.put(target,current+"\n"+pct+"%");display.run();});
                            });
                        }
                        Dashboard.record(app,file,"Sent");sent++;
                    }catch(Exception ignored){failed.add(label);}
                    finally{channels.remove(channel);}
                }
                String result=sent+" of "+files.size()+" sent"+(failed.isEmpty()?"":"\nDeclined or interrupted · "+String.join(", ",failed));
                update(()->{status.put(target,result);display.run();
                    if(remaining.decrementAndGet()==0)finish("Transfer results",detail.getText().toString());});
            },"NearbySend").start();
        }
    }
    void begin(java.util.List<Uri> files,String code){
        sending=files!=null;
        new Thread(()->{
            try{
                if(sending){
                    int sent=0;
                    for(int i=0;i<files.size();i++){
                        if(closed)return;
                        pipe=new PhonePipe();last=-1;
                        try{
                            if(closed)return;
                            send(files.get(i),i+1,files.size());sent++;
                        }catch(Exception e){
                            if(files.size()==1)throw e;
                        }finally{pipe.close();}
                    }
                    finish("Transfer results",sent+" of "+files.size()+" sent");
                }
                else receive(code);
            }catch(SocketTimeoutException e){finish("Timed out","Choose Send file again for a new code.");}
            catch(Exception e){finish("Transfer interrupted","Use the same private Wi-Fi. Check file access and storage, then try a new code.");}
            finally{pipe.close();}
        },"PhoneShare").start();
    }
}
