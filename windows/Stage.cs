using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

// Extract into an empty version directory, never on top of a running app.
static class Stage {
    static void Require(bool ok){if(!ok)throw new InvalidDataException();}
    static int Main(string[] args){
        try {
            Require(args.Length==4);
            string root=Path.GetFullPath(args[1]).TrimEnd('\\')+"\\";
            Require(Directory.GetFileSystemEntries(root).Length==0);
            Require((File.GetAttributes(root)&FileAttributes.ReparsePoint)==0);
            using(var input=File.OpenRead(args[0])){
                using(var sha=SHA256.Create())
                    Require(BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant()==args[2]);
                input.Position=0;
                using(var archive=new ZipArchive(input,ZipArchiveMode.Read)){
                    Require(archive.Entries.Count<5000);
                    long remaining=256L*1024*1024;
                    foreach(var entry in archive.Entries){
                        string name=entry.FullName;
                        if(name.StartsWith("./",StringComparison.Ordinal))name=name.Substring(2);
                        if(name.Length==0)continue;
                        bool directory=name.EndsWith("/",StringComparison.Ordinal);
                        if(directory)name=name.Substring(0,name.Length-1);
                        foreach(string part in name.Split('/')){
                            Require(part.Length>0&&part.IndexOfAny(Path.GetInvalidFileNameChars())<0&&
                                !part.EndsWith(".")&&!part.EndsWith(" ")&&
                                !Regex.IsMatch(part,@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)",RegexOptions.IgnoreCase));
                        }
                        string target=Path.GetFullPath(Path.Combine(root,name));
                        Require(target.StartsWith(root,StringComparison.OrdinalIgnoreCase));
                        if(directory){Directory.CreateDirectory(target);continue;}
                        Require(entry.Length>=0&&entry.Length<=remaining);
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using(var src=entry.Open())
                        using(var dest=new FileStream(target,FileMode.CreateNew,FileAccess.Write)){
                            var buffer=new byte[65536];
                            int n;
                            while((n=src.Read(buffer,0,buffer.Length))>0){
                                remaining-=n;Require(remaining>=0);dest.Write(buffer,0,n);
                            }
                            Require(dest.Length==entry.Length);
                        }
                    }
                }
            }
            foreach(string item in new[]{"OmniLink.exe","server.mjs","package.json","web/index.html","web/app.js",
                 "runtime/node.exe","build/Stage.exe","build/Bridge.exe","build/Desk.exe","windows/update.mjs"})
                Require(File.Exists(Path.Combine(root,item)));
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e.GetType().Name);return 1;}
    }
}
