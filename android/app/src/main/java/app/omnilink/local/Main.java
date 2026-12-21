package app.omnilink.local;

import android.app.Activity;
import org.json.*;
import java.lang.ref.WeakReference;
import android.provider.Settings;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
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

    private EditText linkInput;
    private boolean awaitingOverlay, review, sessionReady;
    private String incoming;
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        home();receive(getIntent());updater.check(true);
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);receive(i);}
    private void receive(Intent i){
        if(Intent.ACTION_VIEW.equals(i.getAction())&&i.getDataString()!=null){
            if(direct!=null){note("Finish the current transfer first.");return;}
            if(web==null)start(i.getDataString());
            else new android.app.AlertDialog.Builder(this).setTitle("Pair another PC?")
                .setMessage("This will leave your current session.")
                .setNegativeButton("Cancel",null).setPositiveButton("Pair",(d,n)->start(i.getDataString())).show();
            return;
        }
        if("app.omnilink.REVIEW".equals(i.getAction())&&Bubble.reviewRequested){
            Bubble.reviewRequested=false;review=true;
            if(hasWindowFocus())reviewClipboard();
        }else if(Intent.ACTION_SEND.equals(i.getAction())||Intent.ACTION_PROCESS_TEXT.equals(i.getAction())){
            acceptText(i.getCharSequenceExtra(Intent.ACTION_SEND.equals(i.getAction())?Intent.EXTRA_TEXT:Intent.EXTRA_PROCESS_TEXT));
        }
    }
    private void acceptText(CharSequence text){
        Matcher match=Pattern.compile("(?i)https?://[^\\s<>\"\\p{Cntrl}]+").matcher(text==null?"":text);
        if(!match.find()){note("Use Share → OmniLink, or copy a website or video link first.");return;}
        incoming=match.group();
        if(incoming.length()>8192){incoming=null;note("Link too long.");return;}
        if(web==null||!sessionReady)note("Choose Connect to PC to review this link.");
        deliver();
    }
    private void reviewClipboard(){
        review=false;
        ClipboardManager cb=getSystemService(ClipboardManager.class);
        ClipData clip=cb.getPrimaryClip();
        acceptText(clip!=null&&clip.getItemCount()>0?clip.getItemAt(0).getText():null);
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(focus&&review)reviewClipboard();
    }
    private void deliver(){
        if(incoming==null||!sessionReady||web==null)return;
        String s=incoming;incoming=null;
        web.evaluateJavascript("window.omniReview("+org.json.JSONObject.quote(s)+")",null);
    }
    private void toggleOverlay(){
        if(Bubble.showing){stopService(new Intent(this,Bubble.class));note("Floating shortcut off");return;}
        new android.app.AlertDialog.Builder(this).setTitle("Enable floating shortcut?")
            .setMessage("Show a draggable OmniLink button over other apps. Copy a link and tap it to review the URL. Hold the button to hide it.")
            .setNegativeButton("Cancel",null).setPositiveButton("Enable",(d,n)->{
                if(Settings.canDrawOverlays(this))startForegroundService(new Intent(this,Bubble.class));
                else{
                    awaitingOverlay=true;
                    startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())));
                }
            }).show();
    }
    @Override protected void onResume(){
        super.onResume();
        if(onHome&&dashboard!=null)dashboard.refresh();
        if(awaitingOverlay){
            awaitingOverlay=false;
            if(Settings.canDrawOverlays(this))startForegroundService(new Intent(this,Bubble.class));
            else note("Permission off. You can still use Share → OmniLink.");
        }
    }

    private PhoneShare direct;
    private final MobileUpdate updater=new MobileUpdate(this);
    void appearance(boolean dark){
        getSharedPreferences("phone-overview",0).edit().putBoolean("dark",dark).apply();
        int color=dark?0xff0d1729:0xffe1eeff;
        if(root!=null)root.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
        getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }
    private Dashboard dashboard;
    private boolean pendingRemote;
    private boolean onHome,scanPhone;
    @Override public void onBackPressed(){
        if(onHome&&dashboard!=null){
            Dashboard current=dashboard;
            current.evaluateJavascript("window.homeBack?.()",result->{
                if(current==dashboard&&!"true".equals(result))moveTaskToBack(true);
            });
            return;
        }
        if(direct!=null||web!=null){
            new android.app.AlertDialog.Builder(this).setTitle(direct!=null?"Cancel transfer?":"Leave PC session?")
                .setNegativeButton("Stay",null).setPositiveButton("Leave",(d,n)->{
                    if(web!=null){stopService(new Intent(this,Transfer.class));stopService(new Intent(this,Bubble.class));}
                    home();
                }).show();
        }else home();
    }
    @Override protected void onDestroy(){
        if(receiving!=null)receiving.dismiss();
        if(direct!=null)direct.close();
        closeDashboard();
        super.onDestroy();
    }
    private void detachDashboard(){
        if(dashboard==null)return;
        if(dashboard.getParent() instanceof ViewGroup parent)parent.removeView(dashboard);
        dashboard.onPause();
    }
    private void closeDashboard(){
        if(dashboard==null)return;
        detachDashboard();
        dashboard.removeJavascriptInterface("HomeActions");
        dashboard.destroy();dashboard=null;
    }
    void rendererLost(Dashboard lost){
        if(lost!=dashboard)return;
        if(lost.getParent() instanceof ViewGroup parent)parent.removeView(lost);
        dashboard=null;
        lost.destroy();
        if(onHome&&!isFinishing()&&!isDestroyed())getWindow().getDecorView().post(()->{
            if(onHome&&dashboard==null&&!isDestroyed())home();
        });
    }
    private void card(){
        detachDashboard();
        sessionReady=false;
        onHome=false;linkInput=null;
        if(web!=null){web.stopLoading();web.removeJavascriptInterface("OmniAndroid");web.destroy();web=null;}
        LinearLayout outer=base();
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);root.setPadding(dp(23),dp(28),dp(23),dp(28));
        root.setBackground(background(0xbaffffff,0x84ffffff));
        LinearLayout.LayoutParams box=new LinearLayout.LayoutParams(-1,-2);box.setMargins(dp(22),0,dp(22),0);
        ScrollView scroll=new ScrollView(this);scroll.addView(root);outer.addView(scroll,box);setContentView(outer);
    }
    private TextView action(String label,boolean primary,Runnable handler){
        text("",2,false).setPadding(0,dp(5),0,dp(5));
        TextView button=text(label,17,true);
        button.setTextColor(primary?Color.WHITE:0xff1249bd);
        button.setBackground(primary?background(0xff298aff,0xff1855e5):background(0xfaffffff,0xafffffff));
        button.setMinHeight(dp(55));
        button.setOnClickListener(v->{v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);handler.run();});
        return button;
    }
    private void home(){
        if(direct!=null){direct.close();direct=null;}
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if(web!=null){web.removeJavascriptInterface("OmniAndroid");root.removeView(web);web.destroy();web=null;}
        onHome=true;sessionReady=false;scanPhone=false;pendingRemote=false;linkInput=null;
        root=base();
        if(dashboard==null)dashboard=new Dashboard(this);
        root.addView(dashboard,-1,-1);setContentView(root);
        appearance(getSharedPreferences("phone-overview",0).getBoolean("dark",false));
        dashboard.onResume();
        dashboard.refresh();
    }
    void dashboardAction(Dashboard source,String action){
        if(!onHome||source!=dashboard)return;
        switch(action){
            case "pair": case "control":
                pendingRemote="control".equals(action);start(null);break;
            case "rescan":if(nearby!=null)nearby.rescan();break;
            case "updates":updater.check();break;
            case "send":chooseSource(55);break;
            case "receive":
                scanPhone=true;
                new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                    .setOrientationLocked(false).setBeepEnabled(false).setPrompt("Scan the code on the sending phone").initiateScan();break;
        }
    }
    JSONArray nearbyList(){return nearby==null?new JSONArray():nearby.list();}
    void nearbyChanged(){if(onHome&&dashboard!=null)dashboard.refresh();}
    private Nearby nearby;
    android.app.AlertDialog picking;
    private android.app.AlertDialog receiving;
    private PhoneShare incomingShare;
    @Override protected void onStart(){
        super.onStart();
        nearby=new Nearby(this);nearby.start();
    }
    @Override protected void onStop(){
        if(picking!=null)picking.dismiss();
        if(nearby!=null)nearby.stop();
        super.onStop();
    }
    void incomingFile(PhonePipe pipe,PhonePipe.FileInfo file){
        if(receiving!=null&&incomingShare.complete){
            receiving.setOnDismissListener(null);receiving.dismiss();incomingShare.close();receiving=null;
        }
        if(isFinishing()||isDestroyed()||direct!=null||receiving!=null||picking!=null){pipe.close();return;}
        LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24),dp(20),dp(24),dp(20));
        TextView title=new TextView(this),detail=new TextView(this),done=new TextView(this);
        ProgressBar bar=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);bar.setMax(100);
        box.addView(title);box.addView(bar);box.addView(detail);box.addView(done);
        done.setText("Cancel");done.setTextColor(0xff176fea);done.setPadding(0,dp(20),0,dp(8));
        receiving=new android.app.AlertDialog.Builder(this).setTitle("From "+pipe.sender).setView(box).create();
        done.setOnClickListener(v->receiving.dismiss());
        incomingShare=new PhoneShare(this,title,new ImageView(this),bar,detail,done);
        receiving.setOnDismissListener(d->{incomingShare.close();incomingShare=null;receiving=null;});
        receiving.show();incomingShare.accept(pipe,file);
    }
    void sendNearby(List<Uri> files,List<Nearby.Peer> targets){
        phoneScreen(files.get(0));direct.multi(files,targets);
    }
    void phone(List<Uri> files,String code){
        phoneScreen(files==null?null:files.get(0));direct.begin(files,code);
    }
    private void phoneScreen(Uri uri){
        card();getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        text("QuickSend",25,true);
        TextView line=text(uri!=null?"Preparing file…":"Connecting…",16,false);
        ImageView image=new ImageView(this);image.setAdjustViewBounds(true);root.addView(image,-1,-2);
        ProgressBar bar=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);bar.setVisibility(View.GONE);root.addView(bar,-1,dp(12));
        TextView detail=text("Keep both apps open on the same Wi-Fi.",14,false);
        TextView cancel=action("Cancel",false,this::home);
        direct=new PhoneShare(this,line,image,bar,detail,cancel);

    }
    private void start(String initial){
        card();scanPhone=false;
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.mark);root.addView(logo,dp(76),dp(76));
        text("OmniLink",30,true);
        text("On the same Wi-Fi, choose Pair device on your PC.",15,false);
        TextView scan=text("Scan QR code",17,true);scan.setTextColor(Color.WHITE);
        scan.setMinHeight(dp(54));scan.setBackground(background(0xff298aff,0xff1855e5));
        scan.setOnClickListener(v->new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setOrientationLocked(false).setBeepEnabled(false).setPrompt("Scan your OmniLink PC code").initiateScan());
        text("or paste a pairing link",13,false);
        EditText input=new EditText(this);linkInput=input;input.setHint("omnilink://pair/…");input.setSingleLine(true);
        input.setTextSize(15);input.setText(initial);input.setPadding(dp(18),dp(16),dp(18),dp(16));
        input.setBackground(background(0xaaffffff,0xd0ffffff));root.addView(input,-1,-2);
        text("",4,false);
        TextView connect=text("Connect to this PC",16,true);connect.setTextColor(0xff1553ce);
        connect.setBackground(background(0xefffffff,0x99ffffff));connect.setMinHeight(dp(50));
        connect.setOnClickListener(v->pair(input.getText().toString().trim()));
        action("Back to Home",false,this::home);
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
    private ArrayList<Uri> selection=new ArrayList<>();
    private JSONObject saveRequest;
    void emit(JSONObject data){
        runOnUiThread(()->{if(web!=null)web.evaluateJavascript("window.omniTransfer?.("+data.toString()+")",null);});
    }
    void fail(String message){
        try{emit(new JSONObject().put("event","error").put("message",message));}catch(Exception ignored){}
    }
    void launchTransfer(JSONObject p,Uri dest){
        if(Transfer.active){fail("Another transfer is running.");return;}
        try{
            Transfer.screen=new WeakReference<>(this);
            Intent service=new Intent(this,Transfer.class).putExtra("root",address).putExtra("pin",fingerprint)
                .putExtra("request",p.toString()).putParcelableArrayListExtra("files",selection).setData(dest);
            startForegroundService(service);
        }catch(Exception e){fail("Open OmniLink in the foreground and try again.");}
    }
    void transferRequest(String raw){
        try{
            JSONObject p=new JSONObject(raw);
            switch(p.getString("transfer")){
            case "stop":stopService(new Intent(this,Transfer.class));break;
            case "pick":
                if(Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0&&!getPreferences(0).getBoolean("asked",false)){
                    getPreferences(0).edit().putBoolean("asked",true).apply();
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},77);return;
                }
                pickNative();break;
            case "run":
                if(p.has("id")){
                    String existing=getSharedPreferences("partials",0).getString(p.getString("id"),null);
                    if(existing!=null){
                        Uri saved=Uri.parse(existing);
                        if(getContentResolver().getPersistedUriPermissions().stream().anyMatch(g->g.getUri().equals(saved)&&g.isWritePermission())){
                            new android.app.AlertDialog.Builder(this).setTitle("Resume download?").setMessage("Continue writing to the previous partial document?")
                            .setPositiveButton("Resume",(d,n)->launchTransfer(p,saved)).setNegativeButton("New file",(d,n)->newDestination(p))
                            .setOnCancelListener(d->fail("Cancelled")).show();break;
                        }
                    }
                    newDestination(p);
                }else launchTransfer(p,null);
                break;
            }
        }catch(Exception e){fail("Could not start transfer.");}
    }
    void pickNative(){
        chooseSource(41);
    }
    private void chooseSource(int request){
        new android.app.AlertDialog.Builder(this).setTitle("Choose a source")
            .setItems(new String[]{"Files","Gallery"},(d,which)->{
                Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
                if(which==1){
                    if(Build.VERSION.SDK_INT>=33){
                        pick=new Intent(android.provider.MediaStore.ACTION_PICK_IMAGES);
                        pick.putExtra(android.provider.MediaStore.EXTRA_PICK_IMAGES_MAX,android.provider.MediaStore.getPickImagesMaxLimit());
                    }else{
                        pick.setAction(Intent.ACTION_GET_CONTENT).putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/*","video/*"});
                    }
                }
                try{startActivityForResult(pick,request);}catch(ActivityNotFoundException e){note("Open Files to choose your media.");}
            }).setNegativeButton("Cancel",null).show();
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] grants){
        super.onRequestPermissionsResult(code,names,grants);
        if(code==77)pickNative();
    }
    void newDestination(JSONObject p){
        saveRequest=p;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
          .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,p.optString("name","File")),42);
    }
    private class Exports {
        @JavascriptInterface public String nearbyAlias(){return Nearby.alias(Main.this);}
        @JavascriptInterface public String version(){return MobileUpdate.version(Main.this);}
        @JavascriptInterface public boolean dark(){return getSharedPreferences("phone-overview",0).getBoolean("dark",false);}
        @JavascriptInterface public void appearance(boolean dark){runOnUiThread(()->Main.this.appearance(dark));}
        @JavascriptInterface public void updates(){runOnUiThread(updater::check);}
        @JavascriptInterface public String identity(){
            String key="device."+address;
            String id=getPreferences(0).getString(key,null);
            if(id==null){id=UUID.randomUUID().toString();getPreferences(0).edit().putString(key,id).apply();}
            return id;
        }
        @JavascriptInterface public void transfer(String request){runOnUiThread(()->transferRequest(request));}
        private File temp;private String label;
        @JavascriptInterface public int battery(){return getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);}
        @JavascriptInterface public void haptic(){runOnUiThread(()->{if(web!=null)web.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP);});}
        @JavascriptInterface public void ready(){runOnUiThread(()->{
            if(web==null)return;
            sessionReady=true;
            if(pendingRemote){pendingRemote=false;web.evaluateJavascript("window.omniPage('remote')",null);}
            deliver();
        });}
        @JavascriptInterface public void bubble(){runOnUiThread(()->toggleOverlay());}
        @JavascriptInterface public boolean floating(){return Bubble.showing;}
        @JavascriptInterface public void disconnect(){runOnUiThread(()->{stopService(new Intent(Main.this,Transfer.class));stopService(new Intent(Main.this,Bubble.class));home();});}
        @JavascriptInterface public boolean file(String op,String data){
            try{
                if(op.equals("begin")){
                    if(pending!=null)return false;
                    if(temp!=null)temp.delete();
                    label=new File(data).getName();temp=File.createTempFile("send",".tmp",getCacheDir());
                }else if(op.equals("chunk")&&temp!=null&&data.length()<44000){
                    try(FileOutputStream out=new FileOutputStream(temp,true)){out.write(Base64.decode(data,Base64.NO_WRAP));}
                }else if(op.equals("finish")&&temp!=null&&pending==null){
                    pending=temp;temp=null;
                    runOnUiThread(()->startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,label),2));
                }
            else if(op.equals("abort")){if(temp!=null)temp.delete();temp=null;}else return false;
            return true;
            }catch(Exception e){if(temp!=null)temp.delete();temp=null;note("Could not prepare this file.");return false;}
        }
    }
    private static ArrayList<Uri> pickedUris(Intent data){
        LinkedHashSet<Uri> files=new LinkedHashSet<>();
        ClipData clip=data.getClipData();
        if(clip!=null)for(int i=0;i<clip.getItemCount();i++){
            Uri uri=clip.getItemAt(i).getUri();
            if(uri!=null)files.add(uri);
        }
        if(data.getData()!=null)files.add(data.getData());
        return new ArrayList<>(files);
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==55){
            if(onHome&&result==RESULT_OK&&data!=null){
                var items=pickedUris(data);
                if(!items.isEmpty())nearby.choose(items);
            }
            return;
        }
        if(code==41){
            selection.clear();
            if(result==RESULT_OK&&data!=null){
                selection.addAll(pickedUris(data));
            }
            try{
                JSONArray list=new JSONArray();
                for(Uri uri:selection)list.put(Transfer.details(this,uri));
                emit(new JSONObject().put("event","picked").put("files",list));
            }catch(Exception e){selection.clear();fail("Choose a local file with a known size.");}
            return;
        }
        if(code==42){
            if(result!=RESULT_OK||data==null||data.getData()==null||saveRequest==null){fail("Save cancelled");return;}
            Uri dest=data.getData();
            if(saveRequest.optLong("bytes")>=1000000000L){
                try{getContentResolver().takePersistableUriPermission(dest,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);}
                catch(Exception ignored){}
            }
            launchTransfer(saveRequest,dest);saveRequest=null;return;
        }
        IntentResult qr=IntentIntegrator.parseActivityResult(code,result,data);
        if(qr!=null){
            if(scanPhone){
                scanPhone=false;
                if(qr.getContents()!=null&&onHome){
                    if(qr.getContents().startsWith("omnilink://send/"))phone(null,qr.getContents());
                    else note("Scan the QR code from Send file on the other phone.");
                }
            }
            else if(qr.getContents()!=null&&linkInput!=null){linkInput.setText(qr.getContents());pair(qr.getContents().trim());}
            else note("Scan cancelled. You can paste the pairing link instead.");
            return;
        }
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
