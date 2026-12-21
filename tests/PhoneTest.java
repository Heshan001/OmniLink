package app.omnilink.local;

import java.io.*;
import java.net.InetAddress;
import java.nio.file.*;

public class PhoneTest {
    public static void main(String[] args)throws Exception{
        try(PhonePipe pipe=new PhonePipe()){
            if(args[0].equals("lookup")){
                String[] rows=pipe.nearbyDirectory(InetAddress.getByName(args[1]),Integer.parseInt(args[2]),args[3],true);
                if(rows.length!=2||!rows[0].equals("Laptop-W-"+args[3]))throw new IOException();
                String[] peer=rows[1].split(" ");
                try(var direct=new PhonePipe()){
                    String[] reply=direct.nearbyDirectory(InetAddress.getByName(peer[0]),Integer.parseInt(peer[1]),peer[2],false);
                    if(reply.length!=1||!reply[0].equals("Desktop-W-"+peer[2]))throw new IOException();
                }
            }else if(args[0].equals("push")){
                File f=new File("input");
                try(InputStream in=new FileInputStream(f)){
                    pipe.nearbySend(InetAddress.getByName(args[1]),Integer.parseInt(args[2]),args[3],"Sky-Fox-ABC123",
                        new PhonePipe.FileInfo("සිංහල 🌍.bin",f.length()),in,(n,total)->{});
                }
            }else if(args[0].equals("listen")){
                var pair=PhonePipe.keys();
                try(var server=new java.net.ServerSocket(0)){
                    Files.writeString(Path.of("ready"),server.getLocalPort()+" "+PhonePipe.tag(PhonePipe.publicBytes(pair)));
                    var file=pipe.incoming(server.accept(),pair);
                    try(OutputStream out=new FileOutputStream("output")){
                        pipe.receive(file,out,(n,total)->{});
                    }
                    pipe.saved();
                }
            }else if(args[0].equals("send")){
                File f=new File("input");
                try(InputStream in=new FileInputStream(f)){
                    pipe.send(InetAddress.getByName(args[1]),new PhonePipe.FileInfo("සිංහල 🌍.bin",f.length()),in,
                        code->Files.writeString(Path.of("offer"),code),(n,total)->{});
                }
            }else{
                PhonePipe.FileInfo file=pipe.connect(Files.readString(Path.of("offer")));
                if(!file.name.equals("සිංහල 🌍.bin"))throw new IOException(file.name);
                try(OutputStream out=new FileOutputStream("output")){
                    pipe.receive(file,out,(n,total)->{});
                }
                pipe.saved();
            }
        }
    }
}
