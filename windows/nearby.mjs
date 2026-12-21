import {presence} from './presence.mjs';
import net from 'node:net';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import {saveIncoming,safeName,publish} from './inbox.mjs';
import {once} from 'node:events';
import dns from '../vendor/dns-packet.cjs';
import {sameLAN} from './network.mjs';

const service='_omnilink._tcp.local',group='224.0.0.251';
const pattern=/^([A-Za-z0-9-]{1,26})-([WIA])-([a-f0-9]{32})\._omnilink\._tcp\.local$/;
const aliasPattern=/^[A-Za-z0-9-]{1,26}$/;
const block=256*1024;
const ensure=value=>{if(!value)throw Error('Invalid nearby transfer')};
export function keys(){
 const pair=crypto.createECDH('prime256v1');
 const key=pair.generateKeys();
 return {pair,key,tag:tag(key)};
}
const tag=key=>crypto.createHash('sha256').update(key).digest('hex').slice(0,32);
export function nickname(){
 const pick=a=>a[crypto.randomInt(a.length)];
 return pick(['Azure','Mint','Blue','Lime','Gold'])+'-'+pick(['Hawk','Falcon','Bear','Wolf','Lynx'])+'-'+crypto.randomBytes(3).toString('hex').toUpperCase();
}

// Bind the stream to the selected advertisement. The sender's display name is self-reported.
async function channel(socket,identity,expected,waitForPeer=false){
 const sending=!!expected;
 socket.setNoDelay(true);
 socket.on('error',()=>{});
 socket.setTimeout(9000,()=>socket.destroy());
 const stream=socket[Symbol.asyncIterator]();
 let pending=Buffer.alloc(0);
 async function read(size){
  const data=Buffer.allocUnsafe(size);
  for(let offset=0;offset<size;){
   if(!pending.length){
    const next=await stream.next();ensure(!next.done);pending=next.value;
   }
   const n=pending.copy(data,offset);
   pending=pending.subarray(n);offset+=n;
  }
  return data;
 }
 async function write(data){
  ensure(!socket.destroyed);
  if(!socket.write(data))await new Promise((resolve,reject)=>{
   const clean=()=>{socket.off('drain',ok);socket.off('close',fail)};
   function ok(){clean();resolve()}
   function fail(){clean();reject(Error('Closed'))}
   socket.once('drain',ok);socket.once('close',fail);
  });
 }
 if(!waitForPeer)await write(identity.key);
 const remote=await read(65);
 ensure(remote[0]===4&&(!sending||tag(remote)===expected));
 const secret=identity.pair.computeSecret(remote);
 if(waitForPeer)await write(identity.key);
 const local=crypto.randomBytes(32);
 await write(local);
 const other=await read(32);
 const key=crypto.createHmac('sha256',secret).update(sending?local:other).update(sending?other:local).digest();
 let seq=0n;
 function nonce(){const n=Buffer.alloc(12);n.writeBigUInt64BE(seq++,4);return n}
 async function put(data){
  const cipher=crypto.createCipheriv('aes-256-gcm',key,nonce());
  const size=Buffer.alloc(4);size.writeUInt32BE(data.length+16);
  await write(Buffer.concat([size,cipher.update(data),cipher.final(),cipher.getAuthTag()]));
 }
 async function get(max){
  const n=(await read(4)).readUInt32BE();
  ensure(n>=17&&n<=max+16);
  const body=await read(n),cipher=crypto.createDecipheriv('aes-256-gcm',key,nonce());
  cipher.setAuthTag(body.subarray(-16));
  return Buffer.concat([cipher.update(body.subarray(0,-16)),cipher.final()]);
 }
 async function expect(value){ensure((await get(1))[0]===value)}
 if(sending)await expect(1);else await put(Buffer.of(1));
 socket.setTimeout(120000);
 return {get,put,expect};
}
export async function transmit(peer,alias,file,source,progress=()=>{},signal){
 const socket=net.createConnection({host:peer.ip,port:peer.port,signal});
 try{
  const {put,expect}=await channel(socket,keys(),peer.tag);
  const size=Buffer.alloc(8);size.writeBigUInt64BE(BigInt(file.bytes));
  const filename=Buffer.from(file.name);
  ensure(filename.length>0&&filename.length<=255);
  await put(Buffer.from(alias));
  await put(Buffer.concat([size,filename]));
  await expect(2);
  let done=0;progress(0);
  for await(const chunk of source){
   for(let at=0;at<chunk.length;at+=block){
    const part=chunk.subarray(at,at+block);
    done+=part.length;ensure(done<=file.bytes);
    await put(part);progress(done);
   }
  }
  ensure(done===file.bytes);
  await expect(3);
 }finally{socket.destroy()}
}
// Short-lived hints contain only active Windows discovery records. A phone
// checks each address directly before showing a name or initiating a transfer.
export function directory(instance,peers,adapters,remote,includePeers,now=Date.now()){
 const lines=[instance];
 const adapter=adapters.find(a=>sameLAN(a,remote));
 if(includePeers&&adapter){
  const seen=new Set([remote,...adapters.map(a=>a.address)]);
  for(const d of peers.values()){
   if(d.kind!=='Windows'||!(d.expires>now)||seen.has(d.ip)||!sameLAN(adapter,d.ip))continue;
   if(!Number.isInteger(d.port)||d.port<1024||d.port>65535||!/^[a-f0-9]{32}$/.test(d.tag))continue;
   seen.add(d.ip);lines.push(d.ip+' '+d.port+' '+d.tag);
   if(lines.length>=13)break;
  }
 }
 return lines.join('\n');
}

export async function receive(socket,identity,approve,save,lookup){
 try{
  const {get,put}=await channel(socket,identity);
  const sender=(await get(26)).toString();
  if(lookup&&(sender==='?nearby'||sender==='?self')){
   await put(Buffer.from(lookup(sender==='?nearby')));socket.end();return;
  }
  await incomingFile(socket,sender,get,put,approve,save);
 }catch(e){socket.destroy();throw e}
}
async function incomingFile(socket,sender,get,put,approve,save){
  ensure(aliasPattern.test(sender));
  const header=await get(263);
  const bytes=Number(header.readBigUInt64BE());
  const name=header.subarray(8).toString().replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'_').trim();
  ensure(Number.isSafeInteger(bytes)&&name.replaceAll('.',''));
  const info={sender,name,bytes};
  ensure(await approve(info,socket)&&!socket.destroyed);
  async function* chunks(){
   await put(Buffer.of(2));
   let left=bytes;
   while(left>0){
    const part=await get(Math.min(block,left));
    left-=part.length;yield part;
   }
  }
  await save(info,chunks());
  await put(Buffer.of(3));socket.end();
}

// On one-way networks the PC may see an iPhone that cannot dial the PC.
// Only talk to a locally advertised OmniLink iPhone. Check its key first,
// then wait on this connection for a single explicit file offer.
export async function returnLink(socket,identity,phoneTag,instance,port,approve,save,onOffer=()=>{}){
 try{
  const {get,put,expect}=await channel(socket,identity,phoneTag,true);
  socket.setTimeout(6000);
  await put(Buffer.from('?return'));
  await put(Buffer.from(instance+' '+port));
  await expect(4);
  socket.setTimeout(19000);
  const sender=(await get(26)).toString();
  ensure(aliasPattern.test(sender));
  onOffer();
  socket.setTimeout(120000);
  await incomingFile(socket,sender,get,put,approve,save);
 }catch(e){socket.destroy();throw e}
}

export function discovery(adapter,instance,port,peers,create=dgram.createSocket,onFound=()=>{}){
 const host='omni-'+instance.slice(-20)+'.local',full=instance+'.'+service;
 const udp=create({type:'udp4',reuseAddr:true});
 let timer,closed=false,last=0,ready=false;
 const records=[
  {name:service,type:'PTR',data:full},
  {name:full,type:'SRV',data:{target:host,port,priority:0,weight:0},flush:true},
  {name:full,type:'TXT',data:[Buffer.from('v=1')],flush:true},
  {name:host,type:'A',data:adapter.address,flush:true}
 ];
 function send(packet){
  try{udp.send(dns.encode(packet),5353,group,()=>{})}catch{}
 }
 function announce(ttl=20){
  last=Date.now();
  send({type:'response',flags:dns.AUTHORITATIVE_ANSWER,answers:records.map(r=>({...r,ttl}))});
 }
 function ask(name,type){send({type:'query',questions:[{type,name}]})}
 const queries=new Map();
 udp.on('error',()=>{});
 udp.on('message',(bytes,r)=>{
  if(closed||r.port!==5353||!sameLAN(adapter,r.address)||bytes.length>9000)return;
  try{
   const p=dns.decode(bytes);
   if(p.type==='query'){
    if(Date.now()-last>250&&p.questions.some(q=>[service,full,host].some(n=>n.toLowerCase()===q.name.toLowerCase())))announce();
    return;
   }
   const all=[...p.answers,...p.additionals];
   for(const rec of all){
    if(!['PTR','SRV'].includes(rec.type))continue;
    const key=rec.type==='PTR'?rec.data:rec.name;
    const m=pattern.exec(key);
    if(!m||key===full)continue;
    if(!rec.ttl){const peer=peers.get(m[3]);if(peer?.ip===r.address&&!(peer.directUntil>Date.now()))peers.delete(m[3]);continue}
    if(rec.type==='PTR'){
     if(!all.some(a=>a.type==='SRV'&&a.name===key)&&queries.size<128&&!queries.has(key)){
      queries.set(key,true);ask(key,'SRV');
     }
     continue;
    }
    if(rec.data.port<1024||peers.size>=128&&!peers.has(m[3]))continue;
    onFound(r.address);
    if(peers.get(m[3])?.directUntil>Date.now())continue;
    if([...peers.values()].some(d=>d.ip===r.address&&d.name===m[1]&&d.directUntil>Date.now()))continue;
    peers.set(m[3],{name:m[1],kind:{W:'Windows',A:'Android',I:'iPhone'}[m[2]],tag:m[3],ip:r.address,port:rec.data.port,expires:Date.now()+Math.min(24,rec.ttl)*1000});
   }
  }catch{}
 });
 udp.bind(5353,()=>{
  if(closed)return;
  try{udp.setMulticastInterface(adapter.address);udp.addMembership(group,adapter.address);udp.setMulticastTTL(255)}catch{return}
  ready=true;
  function poll(){
   queries.clear();ask(service,'PTR');announce();
   for(const [id,d] of peers)if(d.expires<Date.now())peers.delete(id);
  }
  poll();timer=setInterval(poll,6000);timer.unref();
 });
 return ()=>{closed=true;clearInterval(timer);if(ready)announce(0);try{udp.close()}catch{}peers.clear()};
}

export function nearby({alias,dir,commit}){
 const receiving=new Map(),peers=new Map(),requests=new Map(),active=new Set(),sending=new Map(),history=[];
 const identity=keys();
 let server,closeDNS,ip,until=0,radio,returnTimer;
 const resting=new Set(),nextReturn=new Map();
 function callPhones(adapters,instance,port){
  const now=Date.now();
  for(const [addr,time] of nextReturn)if(time<=now)nextReturn.delete(addr);
  for(const p of peers.values()){
   if(resting.size>=16||nextReturn.size>=32)break;
   if(p.kind!=='iPhone'||p.expires<=now||nextReturn.has(p.ip)||!adapters.some(a=>sameLAN(a,p.ip)))continue;
   nextReturn.set(p.ip,now+9500);
   const socket=net.createConnection({host:p.ip,port:p.port});
   resting.add(socket);
   const deadline=setTimeout(()=>socket.destroy(),6000);
   function begin(){
    ensure(active.size<8&&resting.has(socket));
    resting.delete(socket);active.add(socket);
   }
   socket.once('connect',()=>clearTimeout(deadline));
   returnLink(socket,identity,p.tag,instance,port,approve,save,begin)
    .catch(()=>{}).finally(()=>{clearTimeout(deadline);resting.delete(socket);active.delete(socket)});
  }
 }
 const windows=new Set();
 function watch(res){
  windows.add(res);
  res.writeHead(200,{'Content-Type':'text/plain'});res.write('open\n');
  const timer=setInterval(()=>res.write('.\n'),10000);
  res.once('close',()=>{clearInterval(timer);windows.delete(res)});
 }
 function stop(){
  clearInterval(returnTimer);nextReturn.clear();
  for(const socket of resting)socket.destroy();
  resting.clear();
  radio?.stop();radio=null;closeDNS?.();closeDNS=null;peers.clear();server?.close();server=null;ip=null;
  for(const socket of active)socket.destroy();
  for(const offer of requests.values())offer.decide(false);
 }
 function result(message){history.unshift(message);history.length=Math.min(history.length,5)}
 function approve(file,socket){
  if(requests.size>=10)return Promise.resolve(false);
  return new Promise(resolve=>{
   const id=crypto.randomUUID();
   const timer=setTimeout(()=>decide(false),105000);
   function decide(ok){clearTimeout(timer);requests.delete(id);resolve(ok)}
   requests.set(id,{...file,name:safeName(file.name),id,decide});
   socket.once('close',()=>decide(false));
  });
 }
 async function deliver(info,temp,chunks){
  const id=info.id||crypto.randomBytes(24).toString('base64url');
  const progress={id,name:safeName(info.name),bytes:info.bytes,done:0,sender:info.sender};
  receiving.set(id,progress);
  try{
   const name=temp?await publish(dir,temp,info):await saveIncoming(dir,info,chunks,n=>progress.done=n);
   const receipt={id,name,bytes:info.bytes,sender:info.sender,from:info.from||'pc',to:['pc'],at:Date.now(),vault:false,received:['pc'],delivered:true};
   if(!temp)commit(receipt);
   result('Saved '+name+' in Downloads → OmniLink');
   return receipt;
  }catch(e){result('Could not save '+progress.name+' · Check Downloads and free space');throw e}
  finally{receiving.delete(id)}
 }
 async function save(info,chunks){await deliver(info,null,chunks)}
 function update(network,open){
  const adapters=Array.isArray(network)?network:network?[network]:[];
  if(open)until=Date.now()+15000;
  if(!adapters.length||(!windows.size&&Date.now()>until&&!active.size&&!sending.size)){if(server)stop();return}
  const signature=adapters.map(a=>a.address+'/'+a.netmask).join(',');
  if(server&&ip===signature)return;
  stop();ip=signature;
  const instance=alias+'-W-'+identity.tag;
  const listener=server=net.createServer(socket=>{
   if(active.size>=8||!adapters.some(a=>sameLAN(a,socket.remoteAddress))){socket.destroy();return}
   active.add(socket);
   receive(socket,identity,approve,save,include=>directory(instance,peers,adapters,socket.remoteAddress,include)).catch(()=>{}).finally(()=>active.delete(socket));
  });
  listener.on('error',()=>{if(server===listener)stop()});
  listener.listen(0,adapters.length===1?adapters[0].address:'0.0.0.0',()=>{
   if(listener!==server)return;
   const port=listener.address().port;
   const channel=radio=presence(adapters,instance,port,peers);
   returnTimer=setInterval(()=>callPhones(adapters,instance,port),1000);returnTimer.unref();
   const services=adapters.map(a=>discovery(a,instance,port,peers,undefined,channel.ask));
   closeDNS=()=>services.forEach(close=>close());
  });
 }
 async function send(tag,file,req,res){
  const peer=peers.get(tag);ensure(peer&&peer.expires>Date.now());
  const id=crypto.randomUUID(),control=new AbortController();
  const progress={tag,name:peer.name,done:null,total:file.bytes};
  sending.set(id,progress);
  res.once('close',()=>control.abort());
  try{
   await transmit(peer,alias,file,req,n=>progress.done=n,control.signal);
   result('Sent '+file.name+' to '+peer.name);
  }finally{sending.delete(id)}
 }
 return {stop,update,send,approve,deliver,watch,rescan:()=>radio?.poll(),busy:()=>active.size>0||sending.size>0||requests.size>0||receiving.size>0,
  decide:(id,ok)=>requests.get(id)?.decide(ok===true),
  view:()=>({alias,receiving:[...receiving.values()],peers:[...peers.values()].filter(x=>x.expires>Date.now()),requests:[...requests.values()],history,sending:[...sending.values()]})};
}
