import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const GB=1_000_000_000;
const blockFor=n=>n>=GB?16*2**20:4*2**20;
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
const writable=(job,i)=>Math.min(job.block,job.item.bytes-i*job.block);
const slots=job=>Math.ceil(job.item.bytes/job.block);

export function turbo({local,store,save,requireThat:check,id,clean,delivery,aliases}){
 const jobs=new Map(),reads=new Map();
 const file=(key,suffix='')=>path.join(local,key+suffix);
 function discard(job){
  jobs.delete(job.item.id);
  for(const suffix of ['.checkpoint','.blocks','.incoming'])fs.rmSync(file(job.item.id,suffix),{force:true});
 }
 // The journal only records flushed writes. An incomplete line is ignored.
 for(const entry of fs.readdirSync(local)){
  if(!/^[\w-]{32}\.checkpoint$/.test(entry))continue;
  const key=entry.split('.')[0];
  try{
   const {item,stamp,block}=JSON.parse(fs.readFileSync(file(key,'.checkpoint'),'utf8'));
   if(item.id!==key||block!==blockFor(item.bytes))continue;
   const job={item,stamp,block,hashes:{},busy:new Set(),at:Date.now()};
   if(store.files.some(f=>f.id===key)||item.bytes<GB){discard(job);continue}
   if(!fs.existsSync(file(key,'.incoming'))&&fs.existsSync(file(key)))fs.renameSync(file(key),file(key,'.incoming'));
   const size=fs.statSync(file(key,'.incoming')).size;
   for(const line of fs.readFileSync(file(key,'.blocks'),'utf8').split('\n')){
    const match=/^(\d+) ([0-9a-f]{64})$/.exec(line);
    if(!match)continue;
    const i=Number(match[1]);
    if(i<slots(job)&&i*block+writable(job,i)<=size)job.hashes[i]=match[2];
   }
   jobs.set(key,job);
  }catch{/* Preserve inaccessible checkpoints for manual recovery. */}
 }
 function sweep(){
  for(const j of jobs.values())if(!j.busy.size&&Date.now()-j.at>(j.item.bytes>=GB?7*86400000:300000))discard(j);
 }
 const list=user=>[...jobs.values()].filter(j=>user.id==='pc'||j.item.from===user.id).map(j=>({
  id:j.item.id,name:j.item.name,total:j.item.bytes,bytes:Object.keys(j.hashes).reduce((s,i)=>s+writable(j,+i),0)
 }));
 async function handle({route,url,req,res,b,user,reply,visible}){
  const q=url.searchParams,op=route.slice(7);
  const key=op==='get'||op==='put'?q.get('id'):b.id;
  const index=Number(q.get('index'));
  const allowed=()=>user.id==='pc'||store.devices.includes(user);
  const validSlot=j=>check(q.has('index')&&Number.isInteger(index)&&index>=0&&index<slots(j),'Invalid block index');
  if(op==='start'){
   check(Array.isArray(b.to)&&b.to.length&&b.to.every(v=>v==='pc'||user.id==='pc'&&store.devices.some(d=>d.id===v)),'Choose a directly paired device');
   const to=[...new Set(b.to)].sort(),bytes=b.bytes;
   check(Number.isSafeInteger(bytes)&&bytes>=0,'Invalid file size');
   const name=clean(b.name,200).replace(/[\\/:*?"|]/g,'_')||'File';
   const stamp=clean(b.stamp,100),block=blockFor(bytes);
   const prior=bytes>=GB&&[...jobs.values()].find(j=>j.item.from===user.id&&j.item.name===name&&j.item.bytes===bytes&&j.stamp===stamp&&String(j.item.to)===String(to));
   const disk=fs.statfsSync(local);
   const have=prior?Object.keys(prior.hashes).reduce((n,i)=>n+writable(prior,+i),0):0;
   check(bytes-have<=disk.bavail*disk.bsize,'Not enough free space on this PC',507);
   if(delivery){
    check(to.length===1&&to[0]==='pc','Use Send nearby to deliver to other devices',409);
    if(user.id!=='pc'){
     const sender=aliases.get(user.id)||user.name;
     const approved=await delivery.approve({sender,name,bytes},res);
     check(approved&&allowed()&&!res.destroyed,'Declined or request expired',409);
    }
   }
   if(prior){check(jobs.get(prior.item.id)===prior,'Transfer expired',409);prior.approved=true;prior.at=Date.now();return reply({id:prior.item.id,block,name,bytes,hashes:prior.hashes})}
   const item={id:id(),name,bytes,from:user.id,to,at:Date.now(),vault:false,received:[]};
   const job={item,stamp,block,hashes:{},busy:new Set(),at:Date.now(),approved:true};
   try{
    fs.writeFileSync(file(item.id,'.incoming'),'',{flag:'wx'});
    fs.writeFileSync(file(item.id,'.blocks'),'',{flag:'wx'});
    fs.writeFileSync(file(item.id,'.checkpoint'),JSON.stringify({item,stamp,block}),{flag:'wx',flush:true});
   }catch(e){discard(job);throw e}
   jobs.set(item.id,job);
   return reply({id:item.id,name,bytes,block,hashes:{}});
  }
  if(['info','get','received'].includes(op)){
   const f=store.files.find(v=>v.id===key&&visible(v)&&!v.vault);
   check(f&&!f.delivered,'File unavailable',404);
   const block=blockFor(f.bytes);
   if(op==='info')return reply({id:f.id,name:f.name,bytes:f.bytes,block});
   if(op==='received'){
    if(f.to.includes(user.id)&&!f.received.includes(user.id)){f.received.push(user.id);save()}
    return reply({ok:true});
   }
   const target={item:f,block};validSlot(target);
   const count=reads.get(user.id)||0;
   check(count<8,'Too many active reads',429);
   reads.set(user.id,count+1);
   try{
    const bytes=Buffer.alloc(writable(target,index));
    const h=await fs.promises.open(file(key),'r');
    try{
     let n=0;
     while(n<bytes.length){
      const r=await h.read(bytes,n,bytes.length-n,index*block+n);
      check(r.bytesRead,'File truncated',409);n+=r.bytesRead;
     }
    }finally{await h.close()}
    check(allowed(),'Pair again',401);
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'X-Digest':sha(bytes)});
    await new Promise(resolve=>{res.once('close',resolve);res.end(bytes,resolve)});
   }finally{reads.set(user.id,reads.get(user.id)-1)}
   return;
  }
  const job=jobs.get(key);
  if(op==='finish'&&!job&&store.files.some(f=>f.id===key&&f.from===user.id))return reply({ok:true});
  check(job&&(job.item.from===user.id||op==='discard'&&user.id==='pc'),'Transfer unavailable',404);
  job.at=Date.now();
  if(op==='discard'){check(!job.busy.size,'Stop the active transfer first',409);discard(job);return reply({ok:true})}
  if(delivery&&user.id!=='pc')check(job.approved,'Request approval to resume',409);
  if(op==='finish'){
   check(!job.busy.size&&Object.keys(job.hashes).length===slots(job)&&fs.statSync(file(key,'.incoming')).size===job.item.bytes,'Missing blocks',409);
   if(delivery&&user.id!=='pc'){
    job.busy.add(-1);
    try{
     const receipt=await delivery.deliver({...job.item,sender:aliases.get(user.id)||user.name},file(key,'.incoming'));
     store.files.push(receipt);
     try{save()}catch{store.files.pop()}
     discard(job);return reply({ok:true});
    }finally{job.busy.delete(-1)}
   }
   fs.renameSync(file(key,'.incoming'),file(key));
   job.item.at=Date.now();store.files.push(job.item);
   try{save()}catch(e){store.files.pop();fs.renameSync(file(key),file(key,'.incoming'));throw e}
   discard(job);return reply({ok:true});
  }
  check(op==='put'&&!job.busy.has(-1),'Unknown or completed transfer',409);
  validSlot(job);
  const expected=req.headers['x-digest'],size=writable(job,index);
  check(/^[a-f0-9]{64}$/.test(expected)&&Number(req.headers['content-length'])===size,'Invalid block headers');
  check(!job.busy.has(index)&&job.busy.size<8,'Block busy',409);
  check(!job.hashes[index]||job.hashes[index]===expected,'File changed. Choose the original file.',409);
  job.busy.add(index);
  try{
   const hash=crypto.createHash('sha256');
   const h=await fs.promises.open(file(key,'.incoming'),'r+');
   try{
    let n=0;
    for await(const data of req){
     hash.update(data);check(n+data.length<=size,'Block too large');
     if(!job.hashes[index]){
      let p=0;
      while(p<data.length){
       const r=await h.write(data,p,data.length-p,index*job.block+n+p);
       check(r.bytesWritten,'Could not write file',507);p+=r.bytesWritten;
      }
     }
     n+=data.length;
    }
    check(allowed(),'Pair again',401);
    check(n===size&&hash.digest('hex')===expected,'Block verification failed',422);
    if(!job.hashes[index]){
     await h.datasync();
     fs.appendFileSync(file(key,'.blocks'),'\n'+index+' '+expected+'\n',{flush:true});
     job.hashes[index]=expected;
    }
   }finally{await h.close()}
   return reply({ok:true});
  }catch(e){check(e.code!=='ENOSPC','PC storage full',507);throw e}
  finally{job.busy.delete(index);job.at=Date.now()}
 }
 const busy=()=>reads.size>0&&[...reads.values()].some(n=>n>0)||
  [...jobs.values()].some(job=>job.busy.size>0||Date.now()-job.at<30000);
 function receiving(){
  return [...jobs.values()].filter(j=>j.approved&&j.item.from!=='pc'&&Date.now()-j.at<20000&&!j.busy.has(-1)).map(j=>({
   id:j.item.id,name:j.item.name,bytes:j.item.bytes,
   done:Object.keys(j.hashes).reduce((n,i)=>n+writable(j,+i),0)
  }));
 }
 return {handle,list,sweep,busy,receiving};
}
