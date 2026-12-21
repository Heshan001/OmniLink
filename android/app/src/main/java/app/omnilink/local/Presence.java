package app.omnilink.local;

import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.SystemClock;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ArrayBlockingQueue;

// Only active app discovery is sent here. Files and PC control never use this socket.
final class Presence implements Runnable {
    private static final int PORT=43783;
    private final ConnectivityManager cm;
    private final String own;
    private final int port;
    private final Nearby owner;
    private volatile boolean active=true,refresh=true;
    private final ArrayBlockingQueue<InetAddress> hints=new ArrayBlockingQueue<>(128);
    private final Map<InetAddress,Long> asked=new HashMap<>();
    private final Map<InetAddress,Long> seen=new HashMap<>();
    private final Set<InetAddress> windows=new HashSet<>();
    private volatile int local,mask;
    private InetAddress broadcast;
    private DatagramSocket socket;
    Presence(Main app,Nearby owner,String own,int port){
        cm=app.getSystemService(ConnectivityManager.class);
        this.own=own;this.port=port;this.owner=owner;
    }
    void stop(){active=false;}
    void refresh(){refresh=true;}
    void query(InetAddress address){if(active)hints.offer(address);}
    static int number(InetAddress address){return ByteBuffer.wrap(address.getAddress()).getInt();}
    private void network()throws Exception{
        local=0;mask=0;broadcast=null;
        for(var net:cm.getAllNetworks()){
            var caps=cm.getNetworkCapabilities(net);
            var props=cm.getLinkProperties(net);
            if(caps==null||props==null||(!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)&&!caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)))continue;
            for(var a:props.getLinkAddresses()){
                InetAddress ip=a.getAddress();int bits=a.getPrefixLength();
                if(!(ip instanceof Inet4Address)||!ip.isSiteLocalAddress()||bits<8||bits>30)continue;
                local=number(ip);mask=-1<<(32-bits);
                broadcast=InetAddress.getByAddress(ByteBuffer.allocate(4).putInt(local|~mask).array());
                return;
            }
        }
    }
    boolean allowed(InetAddress address){
        if(!(address instanceof Inet4Address)||!address.isSiteLocalAddress()||mask==0)return false;
        int v=number(address);
        return (local&mask)==(v&mask)&&local!=v&&(v|mask)!=-1&&(v&~mask)!=0;
    }
    private void send(InetAddress ip,String op){
        if(ip==null||(!ip.equals(broadcast)&&!allowed(ip)))return;
        try{
            byte[] data=("OL2 "+op+" "+own+" "+port).getBytes(StandardCharsets.US_ASCII);
            socket.send(new DatagramPacket(data,data.length,ip,PORT));
        }catch(Exception ignored){}
    }
    private void ask(InetAddress ip,long now){
        if(!allowed(ip)||asked.size()>=128||now-asked.getOrDefault(ip,-5000L)<1500)return;
        asked.put(ip,now);send(ip,"Q");
    }
    private void received(DatagramPacket packet,long now){
        InetAddress ip=packet.getAddress();
        if(packet.getPort()!=PORT||!allowed(ip)||packet.getLength()>=128)return;
        String[] fields=new String(packet.getData(),0,packet.getLength(),StandardCharsets.US_ASCII).split(" ");
        if(fields.length<3||!"OL2".equals(fields[0]))return;
        try{
            if(fields.length==3&&"H".equals(fields[1])&&windows.contains(ip)&&seen.containsKey(ip)){
                if(!fields[2].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}"))return;
                String[] parts=fields[2].split("\\.");
                byte[] raw=new byte[4];
                for(int i=0;i<4;i++){int v=Integer.parseInt(parts[i]);if(v>255)return;raw[i]=(byte)v;}
                InetAddress target=InetAddress.getByAddress(raw);
                if(!seen.containsKey(target))ask(target,now);
                return;
            }
            if(fields.length!=4||!fields[1].matches("[QAX]")||!fields[2].matches("[A-Za-z0-9-]{1,26}-[WIA]-[0-9a-f]{32}")||own.equals(fields[2]))return;
            int p=Integer.parseInt(fields[3]);
            if(p<1024||p>65535)return;
            boolean gone=fields[1].equals("X");
            if(gone){seen.remove(ip);windows.remove(ip);}
            else{
                if(seen.size()>=128&&!seen.containsKey(ip))return;
                seen.put(ip,now);
                if(fields[2].contains("-W-"))windows.add(ip);
                if("Q".equals(fields[1]))send(ip,"A");
            }
            owner.signal(new Nearby.Peer(fields[2],ip,p),gone);
        }catch(Exception ignored){}
    }
    public void run(){
        while(active){
            try(DatagramSocket udp=new DatagramSocket(null)){
                socket=udp;udp.setReuseAddress(true);udp.setBroadcast(true);
                udp.bind(new InetSocketAddress(PORT));udp.setSoTimeout(400);
                long next=0;
                byte[] buf=new byte[128];
                while(active){
                    long now=SystemClock.elapsedRealtime();
                    if(refresh||now>=next){
                        refresh=false;next=now+4000;
                        int prior=local;network();
                        if(prior!=0&&local!=prior){seen.clear();windows.clear();owner.networkChanged();}
                        asked.values().removeIf(t->now-t>3000);
                        seen.values().removeIf(t->now-t>16000);windows.retainAll(seen.keySet());
                        send(broadcast,"Q");
                        for(InetAddress ip:seen.keySet())ask(ip,now);
                        owner.expire(now);
                    }
                    InetAddress hint;
                    while((hint=hints.poll())!=null)ask(hint,now);
                    DatagramPacket packet=new DatagramPacket(buf,buf.length);
                    try{udp.receive(packet);received(packet,now);}catch(SocketTimeoutException ignored){}
                }
                for(InetAddress ip:seen.keySet())send(ip,"X");
            }catch(Exception ignored){if(active)SystemClock.sleep(2000);}
        }
    }
}
