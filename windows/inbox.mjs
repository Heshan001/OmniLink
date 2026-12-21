import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';

export function downloadFolder(){
 let root=path.join(os.homedir(),'Downloads');
 if(process.platform==='win32'){
  try{
   const key='{374DE290-123F-4565-9164-39C4925E467B}';
   const output=execFileSync(path.join(process.env.SystemRoot,'System32','reg.exe'),
    ['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders','/v',key],
    {windowsHide:true,encoding:'utf8',timeout:2500,stdio:['ignore','pipe','ignore']});
   const location=output.match(/REG_(?:EXPAND_)?SZ\s+(.+)/)?.[1]?.trim().replace(/%([^%]+)%/g,(_,name)=>process.env[name]||'');
   if(location&&/^[a-z]:\\/i.test(location)&&!location.includes('\ufffd'))root=location;
  }catch{}
 }
 return path.join(root,'OmniLink');
}
function prepare(dir){
 fs.mkdirSync(dir,{recursive:true});
 const stat=fs.lstatSync(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Choose a regular Downloads folder');
}
export function showInbox(dir){
 prepare(dir);
 const child=spawn(path.join(process.env.SystemRoot,'explorer.exe'),[dir],{stdio:'ignore',windowsHide:false});
 child.on('error',()=>{});child.unref();
}
export function safeName(raw){
 let name=raw.replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'_').trim().replace(/[. ]+$/,'');
 if(!name)name='File';
 if(/^(?:\.|(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$))/i.test(name))name='_'+name;
 return name;
}
function candidate(raw,index){
 const name=safeName(raw),ext=path.extname(name);
 const suffix=(index?' ('+index+')':'')+(ext.length<=40?ext:'');
 const base=Array.from(name.slice(0,name.length-(ext.length<=40?ext.length:0)));
 while(Buffer.byteLength(base.join('')+suffix)>218)base.pop();
 return base.join('')+suffix;
}

// Finish privately, then publish without replacing any existing destination.
export async function publish(dir,temp,info){
 prepare(dir);
 const stat=await fs.promises.lstat(temp);
 if(!stat.isFile()||stat.size!==info.bytes)throw Error('Incomplete file');
 if(process.platform==='win32'){
  try{await fs.promises.writeFile(temp+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\n')}catch{}
 }
 for(let i=0;i<10000;i++){
  const name=candidate(info.name,i),target=path.join(dir,name);
  try{
   try{await fs.promises.link(temp,target)}
   catch(e){
    if(!['EXDEV','EPERM','ENOSYS','ENOTSUP','EINVAL'].includes(e.code))throw e;
    await fs.promises.copyFile(temp,target,fs.constants.COPYFILE_EXCL);
   }
   return name;
  }catch(e){if(e.code!=='EEXIST')throw e}
 }
 throw Error('Too many copies');
}
export async function saveIncoming(dir,info,chunks,progress){
 prepare(dir);
 const disk=fs.statfsSync(dir);
 if(disk.bavail*disk.bsize<info.bytes)throw Error('Not enough storage');
 const temp=path.join(dir,'.omni-'+randomUUID()+'.part');
 const fd=await fs.promises.open(temp,'wx');
 let done=0;
 try{
  try{
   for await(const chunk of chunks){
    done+=chunk.length;
    if(done>info.bytes)throw Error('Invalid length');
    await fd.writeFile(chunk);progress(done);
   }
   await fd.sync();
  }finally{await fd.close()}
  return await publish(dir,temp,info);
 }finally{await fs.promises.rm(temp,{force:true}).catch(()=>{})}
}
