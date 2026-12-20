package app.omnilink.local;

import java.io.*;
import java.net.InetAddress;
import java.nio.file.*;

public class PhoneTest {
    public static void main(String[] args)throws Exception{
        try(PhonePipe pipe=new PhonePipe()){
            if(args[0].equals("send")){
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
