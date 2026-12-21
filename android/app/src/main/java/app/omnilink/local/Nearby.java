package app.omnilink.local;

import android.app.AlertDialog;
import android.net.Uri;
import android.net.nsd.*;
import android.os.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.Semaphore;

final class Nearby {
    static final String TYPE="_omnilink._tcp.";
    static String alias(Main app){
        var prefs=app.getSharedPreferences("phone-overview",0);
        String name=prefs.getString("near",null);
        if(name==null){
            Random r=new Random();
            name=new String[]{"Cobalt","Sky","Mint","Snow","Fern"}[r.nextInt(5)]+"-"+
                 new String[]{"Fox","Otter","Panda","Koala","Crane"}[r.nextInt(5)]+"-"+UUID.randomUUID().toString().substring(0,6).toUpperCase(Locale.ROOT);
            prefs.edit().putString("near",name).apply();
        }
        return name;
    }
    static final class Peer{
        final String id,name,kind,tag;final InetAddress ip;final int port;
        Peer(String key,InetAddress address,int endpoint){
            id=key;ip=address;port=endpoint;
            name=id.substring(0,id.length()-35);tag=id.substring(id.length()-32);
            kind=id.contains("-W-")?"Windows":id.contains("-I-")?"iPhone":"Android";
        }
    }
    private final Main app;
    private final NsdManager nsd;
    private final Map<String,Peer> peers=new LinkedHashMap<>();
    private final Map<String,NsdServiceInfo> found=new HashMap<>();
    private final Queue<NsdServiceInfo> queue=new ArrayDeque<>();
    private final Semaphore slots=new Semaphore(4);
    private final Handler ui=new Handler(Looper.getMainLooper());
    private boolean resolving;
    private String own;
    private Presence radio;
    private final Map<String,Long> recent=new HashMap<>();
    private final Map<InetAddress,PhonePipe> queries=new HashMap<>();
    private final Map<InetAddress,Long> lookup=new HashMap<>();
    private final Set<String> verified=new HashSet<>();
    private void resetQueries(){
        for(var pipe:queries.values())pipe.close();
        queries.clear();lookup.clear();verified.clear();
    }
    private void findMissingPCs(){
        long now=SystemClock.elapsedRealtime();
        lookup.values().removeIf(t->now-t>=6000);
        verified.retainAll(peers.keySet());
        for(var p:peers.values())if(p.kind.equals("Windows")&&!verified.contains(p.id))lookupPC(p.ip,p.port,p.tag,true);
    }
    private void lookupPC(InetAddress ip,int port,String tag,boolean seed){
        if(!active||radio==null||!radio.allowed(ip)||port<1024||port>65535||queries.size()>=8||queries.containsKey(ip)
                ||lookup.size()>=64||lookup.containsKey(ip))return;
        if(!seed)for(var p:peers.values())if(ip.equals(p.ip)&&recent.containsKey(p.id)&&!verified.contains(p.id))return;
        var pipe=new PhonePipe();
        lookup.put(ip,SystemClock.elapsedRealtime());queries.put(ip,pipe);
        ui.postDelayed(pipe::close,4000);
        new Thread(()->{
            String[] result=null;
            try(pipe){result=pipe.nearbyDirectory(ip,port,tag,seed);}catch(Exception ignored){}
            String[] rows=result;
            ui.post(()->{
                if(!queries.remove(ip,pipe)||!active||!radio.allowed(ip)||rows==null||rows.length==0
                        ||!rows[0].matches("[A-Za-z0-9-]{1,26}-W-"+tag))return;
                if(!seed){
                    verified.add(rows[0]);recent.put(rows[0],SystemClock.elapsedRealtime());
                    remember(new Peer(rows[0],ip,port));radio.query(ip);return;
                }
                for(int i=1;i<rows.length&&i<=12;i++)try{
                    String[] f=rows[i].split(" ");
                    if(f.length!=3||!f[0].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")||!f[2].matches("[0-9a-f]{32}"))continue;
                    String[] parts=f[0].split("\\.");
                    byte[] address=new byte[4];
                    for(int n=0;n<4;n++){int v=Integer.parseInt(parts[n]);if(v>255)throw new IOException();address[n]=(byte)v;}
                    InetAddress other=InetAddress.getByAddress(address);
                    if(!ip.equals(other))lookupPC(other,Integer.parseInt(f[1]),f[2],false);
                }catch(Exception ignored){}
            });
        },"NearbyLookup").start();
    }
    org.json.JSONArray list(){
        var peersJson=new org.json.JSONArray();
        for(Peer peer:peers.values())try{
            peersJson.put(new org.json.JSONObject().put("name",peer.name).put("ip",peer.ip.getHostAddress()).put("kind",peer.kind));
        }catch(org.json.JSONException ignored){}
        return peersJson;
    }
    void rescan(){
        if(radio!=null)radio.refresh();
        for(var s:found.values())if(!queue.contains(s))queue.add(s);
        resolve();
    }
    void networkChanged(){ui.post(()->{if(active){resetQueries();peers.clear();recent.clear();changed();rescan();}});}
    void expire(long now){
        ui.post(()->{
            if(!active)return;
            if(recent.entrySet().removeIf(e->{
                if(now-e.getValue()<16000)return false;
                peers.remove(e.getKey());return true;
            }))changed();
            findMissingPCs();
        });
    }
    void signal(Peer p,boolean gone){
        ui.post(()->{
            if(!active)return;
            if(gone){
                Peer old=peers.get(p.id);
                if(old!=null&&old.ip.equals(p.ip)&&old.port==p.port){peers.remove(p.id);recent.remove(p.id);changed();}
            }else if(peers.size()<128||peers.containsKey(p.id)){
                verified.remove(p.id);recent.put(p.id,SystemClock.elapsedRealtime());remember(p);
            }
        });
    }
    private void remember(Peer peer){
        Peer old=peers.get(peer.id);
        if(old!=null&&old.ip.equals(peer.ip)&&old.port==peer.port)return;
        peers.values().removeIf(p->p.ip.equals(peer.ip)&&p.name.equals(peer.name));
        peers.put(peer.id,peer);changed();
        if(peer.kind.equals("Windows")&&!verified.contains(peer.id))lookupPC(peer.ip,peer.port,peer.tag,true);
    }
    private Runnable refresh;
    private volatile boolean active;
    private volatile ServerSocket server;
    private NsdManager.RegistrationListener registration;
    private NsdManager.DiscoveryListener discovery;
    Nearby(Main app){
        this.app=app;nsd=app.getSystemService(NsdManager.class);
    }
    void start(){
        active=true;
        new Thread(()->{
            try(ServerSocket listener=new ServerSocket(0,6)){
                server=listener;
                var pair=PhonePipe.keys();
                String tag=PhonePipe.tag(PhonePipe.publicBytes(pair));
                ui.post(()->{if(active)advertise(listener.getLocalPort(),tag);});
                while(active){
                    Socket peer=listener.accept();
                    if(!(peer.getInetAddress() instanceof Inet4Address)||!peer.getInetAddress().isSiteLocalAddress()||!slots.tryAcquire()){peer.close();continue;}
                    new Thread(()->{
                        PhonePipe pipe=new PhonePipe();
                        try{
                            var file=pipe.incoming(peer,pair);
                            ui.post(()->{if(active)app.incomingFile(pipe,file);else pipe.close();});
                        }catch(Exception e){pipe.close();}
                        finally{slots.release();}
                    },"NearbyOffer").start();
                }
            }catch(Exception ignored){}
        },"NearbyListener").start();
    }
    void stop(){
        active=false;resetQueries();if(radio!=null)radio.stop();
        try{if(server!=null)server.close();}catch(Exception ignored){}
        try{if(registration!=null)nsd.unregisterService(registration);}catch(Exception ignored){}
        try{if(discovery!=null)nsd.stopServiceDiscovery(discovery);}catch(Exception ignored){}
        peers.clear();found.clear();queue.clear();
    }
    private void advertise(int port,String tag){
        own=alias(app)+"-A-"+tag;
        radio=new Presence(app,this,own,port);new Thread(radio,"OmniLinkPresence").start();
        NsdServiceInfo svc=new NsdServiceInfo();svc.setServiceName(own);svc.setServiceType(TYPE);svc.setPort(port);
        registration=new NsdManager.RegistrationListener(){
            public void onRegistrationFailed(NsdServiceInfo s,int n){}
            public void onUnregistrationFailed(NsdServiceInfo s,int n){}
            public void onServiceRegistered(NsdServiceInfo s){}
            public void onServiceUnregistered(NsdServiceInfo s){}
        };
        discovery=new NsdManager.DiscoveryListener(){
            public void onDiscoveryStarted(String s){}
            public void onDiscoveryStopped(String s){}
            public void onStartDiscoveryFailed(String s,int n){}
            public void onStopDiscoveryFailed(String s,int n){}
            public void onServiceFound(NsdServiceInfo s){
                ui.post(()->{
                    String id=s.getServiceName();
                    if(!active||own.equals(id)||!id.matches("[A-Za-z0-9-]{1,26}-[WIA]-[0-9a-f]{32}")||found.size()>=128||found.containsKey(id))return;
                    found.put(id,s);queue.add(s);resolve();
                });
            }
            public void onServiceLost(NsdServiceInfo s){
                ui.post(()->{if(!active)return;found.remove(s.getServiceName());if(!recent.containsKey(s.getServiceName())){peers.remove(s.getServiceName());changed();}});
            }
        };
        try{nsd.registerService(svc,NsdManager.PROTOCOL_DNS_SD,registration);
            nsd.discoverServices(TYPE,NsdManager.PROTOCOL_DNS_SD,discovery);
        }catch(Exception ignored){}
    }
    private void resolve(){
        if(resolving||!active||queue.isEmpty())return;
        resolving=true;
        var next=queue.remove();
        try{
            nsd.resolveService(next,new NsdManager.ResolveListener(){
                public void onResolveFailed(NsdServiceInfo s,int n){
                    ui.post(()->{
                        resolving=false;resolve();
                        ui.postDelayed(()->{
                            if(active&&found.get(next.getServiceName())==next){queue.add(next);resolve();}
                        },5000);
                    });
                }
                public void onServiceResolved(NsdServiceInfo s){
                    ui.post(()->{
                        resolving=false;
                        if(active&&found.get(s.getServiceName())==next&&s.getPort()>=1024){
                            List<InetAddress> ips=Build.VERSION.SDK_INT>=34?s.getHostAddresses():Collections.singletonList(s.getHost());
                            for(var ip:ips)if(ip instanceof Inet4Address&&ip.isSiteLocalAddress()){
                                verified.remove(s.getServiceName());radio.query(ip);
                                if(!recent.containsKey(s.getServiceName()))remember(new Peer(s.getServiceName(),ip,s.getPort()));
                                break;
                            }
                        }
                        resolve();
                    });
                }
            });
        }catch(Exception e){resolving=false;ui.post(this::resolve);}
    }
    private void changed(){if(refresh!=null)refresh.run();app.nearbyChanged();}
    void choose(List<Uri> files){
        rescan();
        LinearLayout box=new LinearLayout(app);box.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(22*app.getResources().getDisplayMetrics().density);
        box.setPadding(pad,pad,pad,pad);
        ScrollView scroll=new ScrollView(app);scroll.addView(box);
        Set<String> picks=new LinkedHashSet<>();
        AlertDialog modal=new AlertDialog.Builder(app).setTitle(files.size()==1?"Send nearby":"Send "+files.size()+" files").setView(scroll)
            .setNegativeButton("Cancel",null).setNeutralButton(files.size()>1?"QR per file":"Phone QR",(d,n)->app.phone(files,null))
            .setPositiveButton("Send",(d,n)->{
                List<Peer> targets=new ArrayList<>();
                for(String id:picks)if(peers.containsKey(id))targets.add(peers.get(id));
                if(!targets.isEmpty())app.sendNearby(files,targets);
            }).create();
        modal.setOnDismissListener(d->{refresh=null;app.picking=null;});
        app.picking=modal;modal.show();
        refresh=()->{
            box.removeAllViews();picks.retainAll(peers.keySet());
            TextView title=new TextView(app);title.setText("You appear as "+alias(app)+"\n\n"+(peers.isEmpty()?"Looking for OmniLink on this Wi-Fi…":"Select one or more devices"));
            box.addView(title);
            Button reload=new Button(app);reload.setText("Refresh");reload.setOnClickListener(v->rescan());box.addView(reload);
            Button send=modal.getButton(AlertDialog.BUTTON_POSITIVE);
            Runnable update=()->{send.setEnabled(!picks.isEmpty());send.setText("Send ("+picks.size()+")");};
            for(Peer p:peers.values()){
                CheckBox item=new CheckBox(app);item.setText(p.name+"\n"+p.kind+" · "+p.ip.getHostAddress());
                item.setPadding(pad/2,pad/2,0,pad/2);item.setChecked(picks.contains(p.id));
                item.setOnCheckedChangeListener((v,on)->{if(on)picks.add(p.id);else picks.remove(p.id);update.run();});
                box.addView(item);
            }
            update.run();
        };
        changed();
    }
}
