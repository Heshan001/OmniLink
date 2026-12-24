package app.omnilink.local;

import android.content.*;
import android.net.*;
import android.os.*;
import android.view.*;
import android.webkit.*;
import java.net.*;
import org.json.*;

final class Dashboard extends WebView {
    private final Main owner;
    private final SharedPreferences prefs;
    private static final String PREFS="phone-overview";
    Dashboard(Main activity){
        super(activity);
        owner=activity;
        prefs=activity.getSharedPreferences(PREFS,0);
        setBackgroundColor(0xffeff8ff);
        WebSettings settings=getSettings();
        settings.setBlockNetworkLoads(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return true;}
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){
                owner.rendererLost(Dashboard.this);return true;
            }
        });
        addJavascriptInterface(new Actions(),"HomeActions");
        loadUrl("file:///android_asset/index.html");
    }
    static boolean gallery(Context context){
        return context.getSharedPreferences(PREFS,0).getBoolean("gallery",false);
    }
    static void record(Context context,PhonePipe.FileInfo file,String direction){
        record(context,file,direction,null);
    }
    static synchronized void record(Context context,PhonePipe.FileInfo file,String direction,String location){
        SharedPreferences p=context.getSharedPreferences(PREFS,0);
        if(!p.getBoolean("remember",true))return;
        try{
            JSONArray entries=new JSONArray(p.getString("history","[]"));
            JSONArray next=new JSONArray().put(new JSONObject().put("name",file.name).put("bytes",file.bytes)
                .put("location",location).put("direction",direction).put("time",System.currentTimeMillis()));
            for(int i=0;i<Math.min(entries.length(),19);i++)next.put(entries.get(i));
            p.edit().putString("history",next.toString()).apply();
        }catch(JSONException ignored){}
    }
    private String address(){
        ConnectivityManager cm=owner.getSystemService(ConnectivityManager.class);
        for(Network network:cm.getAllNetworks()){
            NetworkCapabilities caps=cm.getNetworkCapabilities(network);
            LinkProperties props=cm.getLinkProperties(network);
            if(caps==null||props==null||!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))continue;
            for(LinkAddress l:props.getLinkAddresses()){
                InetAddress a=l.getAddress();
                if(a instanceof Inet4Address&&a.isSiteLocalAddress())return a.getHostAddress();
            }
        }
        return "";
    }
    void refresh(){
        try{
            String ip=address();
            StatFs disk=new StatFs(Environment.getExternalStorageDirectory().getAbsolutePath());
            JSONObject data=new JSONObject().put("version",MobileUpdate.version(owner)).put("ios",false).put("name",Nearby.alias(owner)).put("os","Android "+Build.VERSION.RELEASE)
                .put("peers",owner.nearbyList()).put("wifi",!ip.isEmpty()).put("ip",ip).put("total",disk.getTotalBytes()).put("free",disk.getAvailableBytes())
                .put("battery",owner.getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
                .put("gallery",gallery(owner)).put("remember",prefs.getBoolean("remember",true)).put("dark",prefs.getBoolean("dark",false))
                .put("history",new JSONArray(prefs.getString("history","[]")));
            evaluateJavascript("window.overview?.("+data.toString()+")",null);
        }catch(JSONException ignored){}
    }
    private final class Actions {
        @JavascriptInterface public void perform(String command){
            owner.runOnUiThread(()->{
                if(!isAttachedToWindow())return;
                if(!command.equals("refresh"))performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                switch(command){
                    case "theme":owner.appearance(!prefs.getBoolean("dark",false));break;
                    case "gallery":prefs.edit().putBoolean("gallery",!gallery(owner)).apply();break;
                    case "remember":prefs.edit().putBoolean("remember",!prefs.getBoolean("remember",true)).apply();break;
                    case "confirm":prefs.edit().remove("history").apply();break;
                    case "refresh":break;
                    default:owner.dashboardAction(Dashboard.this,command);return;
                }
                refresh();
            });
        }
    }
}
