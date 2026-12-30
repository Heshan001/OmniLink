import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';

// Bound file bytes ahead of pointer events on the shared TLS stream.
// Accept the original eight-frame window from older Windows hosts.
const frame=48*1024,windowSize=3,receiveWindow=8;
const encode=text=>Buffer.from(text).toString('base64');
const decode=value=>Buffer.from(value,'base64').toString();
const ensure=value=>{if(!value)throw Error('Invalid drop')};
const checksum=()=>createHash('sha256');
function safeName(name){
 ensure(name.length>0&&name.length<=255&&!/[\x00-\x1f<>:"/\\|?*\u202a-\u202e]|[. ]$/.test(name));
 ensure(!/^(?:con|prn|nul|aux|com[1-9]|lpt[1-9])(?:\.|$)|^desktop\.ini$/i.test(name));
 return name;
}

// Only the local Windows helper supplies the Desktop directory. Publish the
// verified file without replacing pre-existing files, even in a name race.
async function publish(folder,temp,name){
 const ext=path.extname(name),stem=name.slice(0,name.length-ext.length);
 for(let n=0;n<10000;n++){
  const suffix=n?' ('+n+')':'';
  const dest=path.join(folder,stem.slice(0,255-ext.length-suffix.length)+suffix+ext);
  try{
   try{await fs.link(temp,dest)}
   catch(e){
    if(!['EPERM','ENOTSUP','ENOSYS','EINVAL','EXDEV'].includes(e.code))throw e;
    await fs.copyFile(temp,dest,constants.COPYFILE_EXCL);
   }
   return;
  }catch(e){if(e.code!=='EEXIST')throw e}
 }
 throw Error('Name collision');
}

export function sharing({send,native,files,text,folder,report,fail}){
 let closed=false,outgoing=null,incoming=null,drag=false,landing=false,awaitingDrop=false,pending=[],queued=0;
 let writing=Promise.resolve(),stamp,updated=0;
 const touch=()=>{stamp=Date.now()};
 function progress(direction,count,total){
  if(Date.now()-updated<300&&count!==total)return;
  updated=Date.now();
  const percent=total?Math.floor(count*100/total):100;
  report(direction+' · '+percent+'%');native('progress '+direction+' '+percent);
 }
 function finish(label){report(label);native('progress '+label)}
 function abort(){
  closed=true;
  if(outgoing)outgoing.wake?.();
  // Dispose after the current disk write, even when the peer disappears.
  return writing.finally(async()=>{
   const job=incoming;
   if(!job)return;
   await job.handle?.close().catch(()=>{});
   if(job.created)await fs.unlink(job.temp).catch(()=>{});
  }).catch(()=>{});
 }
 const reject=()=>{if(!closed)fail('Desktop copy stopped. Check the files, space and connection.')};
 function clipboard(line,to){
  if(!text||line.length>1398109||!/^clip [A-Za-z0-9+/]+={0,2}$/.test(line))return false;
  const bytes=Buffer.from(line.slice(5),'base64');
  if(!bytes.length||bytes.length>1048576||bytes.includes(0))return false;
  to(line);return true;
 }
 async function next(){
  const filename=pending.shift();
  if(closed)return;
  if(!filename){outgoing=null;send('batchDone');finish('Sent');return}
  ensure(path.isAbsolute(filename));
  const name=safeName(path.basename(filename));
  const stat=await fs.lstat(filename);
  ensure(stat.isFile()&&Number.isSafeInteger(stat.size));
  if(closed)return;
  outgoing={filename,size:stat.size,modified:stat.mtimeMs,phase:'offer',sent:0,ack:0};
  touch();send('offer '+stat.size+' '+encode(name));
 }
 async function stream(job){
  const handle=await fs.open(job.filename,'r');
  try{
   const hash=checksum();
   while(job.sent*frame<job.size){
    if(closed)return;
    if(job.sent-job.ack>=windowSize)await new Promise(resolve=>job.wake=resolve);
    if(closed)return;
    const offset=job.sent*frame,bytes=Buffer.alloc(Math.min(frame,job.size-offset));
    for(let n=0;n<bytes.length;){
     const {bytesRead}=await handle.read(bytes,n,bytes.length-n,offset+n);
     ensure(bytesRead);n+=bytesRead;
    }
    if(closed)return;
    hash.update(bytes);job.sent++;send('data '+bytes.toString('base64'));
   }
   const stat=await handle.stat();
   ensure(stat.size===job.size&&stat.mtimeMs===job.modified);
   if(!closed){job.phase='commit';send('commit '+hash.digest('hex'))}
  }finally{await handle.close()}
 }
 async function write(line){
  if(closed)return;
  if(line==='batchDone'){
   ensure(landing&&!incoming);landing=false;finish('Saved');return;
  }
  if(line.startsWith('offer ')){
   ensure(landing&&!incoming&&folder&&path.isAbsolute(folder));
   const [,raw,encoded]=line.split(' '),size=Number(raw),name=safeName(decode(encoded));
   ensure(Number.isSafeInteger(size)&&size>=0);
   const volume=await fs.statfs(folder);
   ensure(volume.bavail*volume.bsize>=size);
   if(closed)return;
   const job=incoming={name,size,bytes:0,hash:checksum(),temp:path.join(folder,'.omnilink-'+randomUUID()+'.partial')};
   job.handle=await fs.open(job.temp,'wx');job.created=true;
   if(!closed)send('readyFile');
   return;
  }
  const job=incoming;ensure(job?.handle);
  if(line.startsWith('data ')){
   const bytes=Buffer.from(line.slice(5),'base64');
   ensure(bytes.length&&bytes.length===Math.min(frame,job.size-job.bytes));
   await job.handle.writeFile(bytes);
   job.hash.update(bytes);job.bytes+=bytes.length;
   if(!closed){progress('Receiving',job.bytes,job.size);send('ack')}
   return;
  }
  ensure(line==='commit '+job.hash.digest('hex')&&job.bytes===job.size);
  await job.handle.sync();await job.handle.close();job.handle=null;
  if(closed)return;
  await publish(folder,job.temp,job.name);
  await fs.unlink(job.temp);incoming=null;
  if(!closed)send('saved');
 }
 function fromPeer(line){
  if(closed)return false;
  if(line.startsWith('clip '))return clipboard(line,native);
  if(!files)return false;
  if(/^drag \d{1,5} \d{1,5}$/.test(line)&&!landing){
   drag=true;native(line);return true;
  }
  if(line==='leave'){drag=false;native(line);return true}
  if(line==='land'&&drag&&!landing&&!awaitingDrop){drag=false;awaitingDrop=true;native('land');touch();return true}
  if(line==='declined'&&pending.length&&!outgoing){pending=[];finish('Cancelled');return true}
  if(line==='accept'&&pending.length&&!outgoing){
   outgoing={phase:'starting'};next().catch(reject);return true;
  }
  if(line==='readyFile'&&outgoing?.phase==='offer'){
   outgoing.phase='stream';touch();stream(outgoing).catch(reject);return true;
  }
  if(line==='ack'&&outgoing&&outgoing.ack<outgoing.sent){
   touch();const job=outgoing;job.ack++;
   progress('Sending',Math.min(job.size,job.ack*frame),job.size);
   job.wake?.();job.wake=null;return true;
  }
  if(line==='saved'&&outgoing?.phase==='commit'&&outgoing.ack===outgoing.sent){
   outgoing={phase:'starting'};next().catch(reject);return true;
  }
  if(landing&&(line==='batchDone'||/^offer \d{1,16} [A-Za-z0-9+/=]{1,1500}$/.test(line)||
     /^commit [a-f0-9]{64}$/.test(line)||line.startsWith('data ')&&line.length<=65541)){
   if(++queued>receiveWindow+3)return false;
   touch();writing=writing.then(()=>write(line)).catch(reject).finally(()=>queued--);
   return true;
  }
  return false;
 }
 function fromHelper(line){
  if(closed)return false;
  if(line.startsWith('clip '))return clipboard(line,send);
  if(!files)return false;
  if((line==='accept'||line==='declined')&&awaitingDrop){
   awaitingDrop=false;landing=line==='accept';touch();send(line);return true;
  }
  if(line==='leave'){send(line);return true}
  if(/^drag \d{1,5} \d{1,5}$/.test(line)){if(!outgoing&&!pending.length)send(line);return true}
  if(line.startsWith('drop ')){
   if(outgoing||pending.length){native('progress Busy');return true}
   pending=decode(line.slice(5)).split('\0');touch();send('land');return true;
  }
  return false;
 }
 return {fromHelper,fromPeer,abort,check(){
  if((incoming||landing||awaitingDrop||outgoing||pending.length)&&Date.now()-stamp>60000)reject();
 }};
}
