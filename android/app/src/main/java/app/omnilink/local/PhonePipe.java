package app.omnilink.local;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.regex.*;
import javax.crypto.*;
import javax.crypto.spec.*;

// A single offer, one authenticated connection, then close. No PC or web bridge.
final class PhonePipe implements Closeable {
    static final int BLOCK=256*1024;
    private static final SecureRandom RNG=new SecureRandom();
    private static final Pattern OFFER=Pattern.compile("omnilink://send/((?:10\\.\\d{1,3}|192\\.168|172\\.(?:1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3})/(\\d{4,5})/([0-9a-f]{64})");
    private ServerSocket listener;
    private Socket socket;
    private volatile boolean closed;
    private DataInputStream in;
    private DataOutputStream out;
    private SecretKeySpec key;
    private long sequence;

    private static byte[] random(int n){byte[] data=new byte[n];RNG.nextBytes(data);return data;}
    private synchronized Socket track(Socket s)throws IOException{
        if(closed){s.close();throw new IOException();}
        socket=s;return s;
    }
    @Override public synchronized void close(){
        closed=true;
        try{if(listener!=null)listener.close();}catch(IOException ignored){}
        try{if(socket!=null)socket.close();}catch(IOException ignored){}
    }
    interface Offer {void show(String code)throws Exception;}
    interface Progress {void update(long done,long total);}
    static final class FileInfo {
        final String name;final long bytes;
        FileInfo(String name,long bytes)throws IOException{
            this.name=name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]","_").trim();
            if(this.name.isEmpty()||this.name.startsWith(".")&&this.name.replace(".","").isEmpty()
                ||this.name.getBytes(StandardCharsets.UTF_8).length>255||bytes<0)throw new IOException("Invalid file");
            this.bytes=bytes;
        }
    }
    private void handshake(Socket peer,byte[] secret,boolean sending)throws Exception{
        peer.setSoTimeout(10000);
        peer.setTcpNoDelay(true);
        in=new DataInputStream(new BufferedInputStream(peer.getInputStream()));
        out=new DataOutputStream(new BufferedOutputStream(peer.getOutputStream()));
        byte[] local=random(32),remote=new byte[32];
        out.write(local);out.flush();in.readFully(remote);
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret,"HmacSHA256"));
        mac.update(sending?local:remote);
        key=new SecretKeySpec(mac.doFinal(sending?remote:local),"AES");
        sequence=0;
        if(sending) expect(1); else signal(1);
        peer.setSoTimeout(120000);
    }
    // Same strictly ordered transcript in both directions. Counter is unique per session.
    private Cipher cipher(int mode)throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode,key,new GCMParameterSpec(128,ByteBuffer.allocate(12).putInt(0).putLong(sequence++).array()));
        return c;
    }
    private void write(byte[] data,int count)throws Exception{
        byte[] frame=cipher(Cipher.ENCRYPT_MODE).doFinal(data,0,count);
        out.writeInt(frame.length);out.write(frame);out.flush();
    }
    private byte[] read(int max)throws Exception{
        int size=in.readInt();if(size<17||size>max+16)throw new IOException();
        byte[] frame=new byte[size];in.readFully(frame);
        return cipher(Cipher.DECRYPT_MODE).doFinal(frame);
    }
    private void signal(int b)throws Exception{write(new byte[]{(byte)b},1);}
    private void expect(int b)throws Exception{if(read(1)[0]!=b)throw new IOException();}
    void send(InetAddress address,FileInfo file,InputStream source,Offer offer,Progress progress)throws Exception{
        byte[] secret=random(32);
        StringBuilder hex=new StringBuilder();
        for(byte b:secret)hex.append(Integer.toHexString((b&255)+256).substring(1));
        ServerSocket server=new ServerSocket(0,2,address);
        synchronized(this){if(closed){server.close();throw new IOException();}listener=server;}
        String code="omnilink://send/"+address.getHostAddress()+"/"+server.getLocalPort()+"/"+hex;
        if(!OFFER.matcher(code).matches())throw new IOException();
        offer.show(code);
        long deadline=System.nanoTime()+120000000000L;
        while(true){
            long ms=(deadline-System.nanoTime())/1000000;
            if(ms<=0)throw new SocketTimeoutException();
            server.setSoTimeout((int)ms);
            Socket peer=track(server.accept());
            try{handshake(peer,secret,true);break;}
            catch(Exception bad){peer.close();if(closed)throw bad;}
        }
        server.close();
        push(file,source,progress);
    }
    private void push(FileInfo file,InputStream source,Progress progress)throws Exception{
        byte[] name=file.name.getBytes(StandardCharsets.UTF_8);
        byte[] meta=ByteBuffer.allocate(8+name.length).putLong(file.bytes).put(name).array();
        write(meta,meta.length);
        expect(2);
        byte[] buf=new byte[BLOCK];
        long done=0;progress.update(0,file.bytes);
        while(done<file.bytes){
            int n=source.read(buf,0,(int)Math.min(buf.length,file.bytes-done));
            if(n<=0)throw new EOFException();
            write(buf,n);done+=n;progress.update(done,file.bytes);
        }
        expect(3);
    }
    FileInfo connect(String code)throws Exception{
        Matcher m=OFFER.matcher(code.trim());if(!m.matches())throw new IOException();
        InetAddress ip=InetAddress.getByName(m.group(1));
        int port=Integer.parseInt(m.group(2));
        if(!ip.isSiteLocalAddress()||port<1024||port>65535)throw new IOException();
        byte[] secret=new byte[32];String h=m.group(3);
        for(int i=0;i<32;i++)secret[i]=(byte)Integer.parseInt(h.substring(i*2,i*2+2),16);
        Socket peer=track(new Socket());peer.connect(new InetSocketAddress(ip,port),15000);
        handshake(peer,secret,false);
        return metadata();
    }
    private FileInfo metadata()throws Exception{
        byte[] meta=read(263);if(meta.length<=8)throw new IOException();
        return new FileInfo(new String(meta,8,meta.length-8,StandardCharsets.UTF_8),ByteBuffer.wrap(meta).getLong());
    }
    void receive(FileInfo file,OutputStream dest,Progress progress)throws Exception{
        signal(2);
        long done=0;progress.update(0,file.bytes);
        while(done<file.bytes){
            byte[] part=read((int)Math.min(BLOCK,file.bytes-done));
            dest.write(part);done+=part.length;progress.update(done,file.bytes);
        }
        dest.flush();
    }
    static java.security.KeyPair keys()throws Exception{
        var gen=java.security.KeyPairGenerator.getInstance("EC");
        gen.initialize(new java.security.spec.ECGenParameterSpec("secp256r1"));return gen.generateKeyPair();
    }
    static byte[] publicBytes(java.security.KeyPair pair){
        byte[] der=pair.getPublic().getEncoded();
        return java.util.Arrays.copyOfRange(der,der.length-65,der.length);
    }
    static String tag(byte[] data)throws Exception{
        byte[] digest=java.security.MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder hex=new StringBuilder();
        for(int i=0;i<16;i++)hex.append(Integer.toHexString((digest[i]&255)+256).substring(1));
        return hex.toString();
    }
    private void exchange(Socket peer,java.security.KeyPair pair,String expected)throws Exception{
        exchange(peer,pair,expected,false);
    }
    private void exchange(Socket peer,java.security.KeyPair pair,String expected,boolean discovery)throws Exception{
        peer.setSoTimeout(discovery?2500:8000);
        if(!discovery)peer.getOutputStream().write(publicBytes(pair));
        byte[] other=new byte[65];new DataInputStream(peer.getInputStream()).readFully(other);
        if(other[0]!=4||expected!=null&&!expected.equals(tag(other)))throw new IOException();
        byte[] der=pair.getPublic().getEncoded();
        System.arraycopy(other,0,der,der.length-65,65);
        var remote=java.security.KeyFactory.getInstance("EC").generatePublic(new java.security.spec.X509EncodedKeySpec(der));
        KeyAgreement agree=KeyAgreement.getInstance("ECDH");
        agree.init(pair.getPrivate());agree.doPhase(remote,true);
        if(discovery)peer.getOutputStream().write(publicBytes(pair));
        handshake(peer,agree.generateSecret(),expected!=null);
    }
    String[] nearbyDirectory(InetAddress host,int port,String fingerprint,boolean seed)throws Exception{
        if(!host.isSiteLocalAddress()||port<1024)throw new IOException();
        Socket peer=track(new Socket());peer.connect(new InetSocketAddress(host,port),2500);
        exchange(peer,keys(),fingerprint,true);
        peer.setSoTimeout(2500);
        byte[] q=(seed?"?nearby":"?self").getBytes(StandardCharsets.US_ASCII);
        write(q,q.length);
        return new String(read(1024),StandardCharsets.US_ASCII).split("\\n");
    }
    void nearbySend(InetAddress host,int port,String fingerprint,String alias,FileInfo file,InputStream stream,Progress progress)throws Exception{
        if(!host.isSiteLocalAddress()||port<1024)throw new IOException();
        Socket peer=track(new Socket());peer.connect(new InetSocketAddress(host,port),10000);
        exchange(peer,keys(),fingerprint);
        byte[] name=alias.getBytes(StandardCharsets.US_ASCII);write(name,name.length);
        push(file,stream,progress);
    }
    String sender;
    FileInfo incoming(Socket peer,java.security.KeyPair pair)throws Exception{
        exchange(track(peer),pair,null);
        sender=new String(read(26),StandardCharsets.US_ASCII);
        if(!sender.matches("[A-Za-z0-9-]{1,26}"))throw new IOException();
        return metadata();
    }
    void saved()throws Exception{signal(3);}
}
