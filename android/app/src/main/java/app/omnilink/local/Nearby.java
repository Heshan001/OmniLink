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
        Peer(NsdServiceInfo info,InetAddress address){
            id=info.getServiceName();ip=address;port=info.getPort();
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
        active=false;
        try{if(server!=null)server.close();}catch(Exception ignored){}
        try{if(registration!=null)nsd.unregisterService(registration);}catch(Exception ignored){}
        try{if(discovery!=null)nsd.stopServiceDiscovery(discovery);}catch(Exception ignored){}
        peers.clear();found.clear();queue.clear();
    }
    private void advertise(int port,String tag){
        own=alias(app)+"-A-"+tag;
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
                ui.post(()->{found.remove(s.getServiceName());peers.remove(s.getServiceName());changed();});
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
                                peers.put(s.getServiceName(),new Peer(s,ip));changed();break;
                            }
                        }
                        resolve();
                    });
                }
            });
        }catch(Exception e){resolving=false;ui.post(this::resolve);}
    }
    private void changed(){if(refresh!=null)refresh.run();}
    void choose(Uri uri){
        LinearLayout box=new LinearLayout(app);box.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(22*app.getResources().getDisplayMetrics().density);
        box.setPadding(pad,pad,pad,pad);
        ScrollView scroll=new ScrollView(app);scroll.addView(box);
        Set<String> picks=new LinkedHashSet<>();
        AlertDialog modal=new AlertDialog.Builder(app).setTitle("Send nearby").setView(scroll)
            .setNegativeButton("Cancel",null).setNeutralButton("Phone QR",(d,n)->app.phone(uri,null))
            .setPositiveButton("Send",(d,n)->{
                List<Peer> targets=new ArrayList<>();
                for(String id:picks)if(peers.containsKey(id))targets.add(peers.get(id));
                if(!targets.isEmpty())app.sendNearby(uri,targets);
            }).create();
        modal.setOnDismissListener(d->{refresh=null;app.picking=null;});
        app.picking=modal;modal.show();
        refresh=()->{
            box.removeAllViews();picks.retainAll(peers.keySet());
            TextView title=new TextView(app);title.setText("You appear as "+alias(app)+"\n\n"+(peers.isEmpty()?"Looking for OmniLink on this Wi-Fi…":"Select one or more devices"));
            box.addView(title);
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
