package app.omnilink.local;

import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.*;

public class Main extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private File pending;
    private String address, fingerprint;
    private LinearLayout root;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView text(String s,int sp,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextColor(0xff172541);v.setTextSize(sp);
        v.setGravity(Gravity.CENTER);v.setPadding(0,dp(9),0,dp(9));
        if(bold)v.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(v,-1,-2);return v;
    }
    private GradientDrawable background(int a,int b){
        GradientDrawable d=new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{a,b});
        d.setCornerRadius(dp(26));d.setStroke(dp(1),0x80ffffff);return d;
    }
    private LinearLayout base(){
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);l.setGravity(Gravity.CENTER);
        l.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{0xffeff8ff,0xffb5d6ff,0xffdad9ff}));
        l.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        return l;
    }
    @Override public void onCreate(Bundle b){super.onCreate(b);start(getIntent().getDataString());}
    private void start(String initial){
        if(web!=null){web.stopLoading();web.removeJavascriptInterface("OmniAndroid");web.destroy();web=null;}
        LinearLayout outer=base();
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);root.setPadding(dp(23),dp(28),dp(23),dp(28));
        root.setBackground(background(0xbaffffff,0x84ffffff));
        LinearLayout.LayoutParams box=new LinearLayout.LayoutParams(-1,-2);box.setMargins(dp(22),0,dp(22),0);
        outer.addView(root,box);setContentView(outer);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.mark);root.addView(logo,dp(76),dp(76));
        text("OmniLink",30,true);
        text("On Windows, select Pair device. Scan the code with your camera or paste the pairing link below.",15,false);
        EditText input=new EditText(this);input.setHint("omnilink://pair/…");input.setSingleLine(true);
        input.setTextSize(15);input.setText(initial);input.setPadding(dp(18),dp(16),dp(18),dp(16));
        input.setBackground(background(0xaaffffff,0xd0ffffff));root.addView(input,-1,-2);
        text("",4,false);
        TextView connect=text("Connect to this PC",16,true);connect.setTextColor(Color.WHITE);
        connect.setBackground(background(0xff298aff,0xff1855e5));connect.setMinHeight(dp(50));
        connect.setOnClickListener(v->pair(input.getText().toString().trim()));
    }
    private void note(String msg){runOnUiThread(()->Toast.makeText(this,msg,Toast.LENGTH_LONG).show());}
    private void pair(String raw){
        Matcher m=Pattern.compile("^omnilink://pair/((?:10\\.\\d{1,3}|192\\.168|172\\.(?:1[6-9]|2[0-9]|3[01]))\\.\\d{1,3}\\.\\d{1,3})/43781/([a-f0-9]{64})/([a-zA-Z0-9_-]{32})$").matcher(raw);
        if(!m.matches()){note("Check the pairing link from your PC.");return;}
        address="https://"+m.group(1)+":43781/"; fingerprint=m.group(2);
        root=base();web=new WebView(this);root.addView(web,-1,-1);setContentView(root);
        web.clearSslPreferences();web.clearCache(true);
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new Exports(),"OmniAndroid");
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !r.getUrl().toString().startsWith(address);}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                if(r.getUrl().toString().startsWith(address))return null;
                return new WebResourceResponse("text/plain","utf-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,SslError error){
                try{
                    if(view==web&&error.getUrl().startsWith(address)&&error.getPrimaryError()==SslError.SSL_UNTRUSTED){
                        byte[] cert=error.getCertificate().getX509Certificate().getEncoded();
                        StringBuilder hex=new StringBuilder();
                        for(byte b:MessageDigest.getInstance("SHA-256").digest(cert))hex.append(String.format(Locale.ROOT,"%02x",b&255));
                        if(fingerprint.equals(hex.toString())){handler.proceed();return;}
                    }
                }catch(Exception ignored){}
                handler.cancel();note("Certificate mismatch. Pair again.");
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest r,WebResourceError error){
                if(r.isForMainFrame()&&view==web){note("Check Wi-Fi and pair again.");view.post(()->start(null));}
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams params){
                if(picker!=null)picker.onReceiveValue(null);picker=cb;
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);startActivityForResult(intent,1);return true;
            }
        });
        web.loadUrl(address+"#join="+m.group(3));
    }
    private class Exports {
        private File temp;private String label;
        @JavascriptInterface public int battery(){return getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);}
        @JavascriptInterface public void disconnect(){runOnUiThread(()->start(null));}
        @JavascriptInterface public void file(String op,String data){
            try{
                if(op.equals("begin")){
                    label=new File(data).getName();temp=File.createTempFile("send",".tmp",getCacheDir());
                }else if(op.equals("chunk")&&temp!=null&&temp.length()<134217728L&&data.length()<44000){
                    try(FileOutputStream out=new FileOutputStream(temp,true)){out.write(Base64.decode(data,Base64.NO_WRAP));}
                }else if(op.equals("finish")&&temp!=null&&pending==null){
                    pending=temp;temp=null;
                    runOnUiThread(()->startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,label),2));
                }
            }catch(Exception e){if(temp!=null)temp.delete();temp=null;note("Could not prepare this file.");}
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==1&&picker!=null){
            ArrayList<Uri> uris=new ArrayList<>();
            if(result==RESULT_OK&&data!=null){
                if(data.getData()!=null)uris.add(data.getData());
                if(data.getClipData()!=null)for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());
            }
            picker.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));picker=null;
        }
        if(code==2&&pending!=null){
            File source=pending;pending=null;
            new Thread(()->{
                try{
                    if(result==RESULT_OK&&data!=null&&data.getData()!=null){
                        try(InputStream in=new FileInputStream(source);OutputStream out=getContentResolver().openOutputStream(data.getData())){
                            byte[] b=new byte[65536];int n;while((n=in.read(b))!=-1)out.write(b,0,n);
                        }note("Copy saved");
                    }
                }catch(Exception e){note("File could not be saved.");}finally{source.delete();}
            }).start();
        }
    }
}
