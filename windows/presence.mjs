import dgram from 'node:dgram';
import {isIPv4} from 'node:net';
import {sameLAN} from './network.mjs';

const port=43783;
const token=/^OL2 ([QAX]) ([A-Za-z0-9-]{1,26})-([WIA])-([a-f0-9]{32}) ([0-9]{4,5})$/;
const number=ip=>ip.split('.').reduce((n,x)=>(n<<8)|Number(x),0);
function broadcast(a){
 const v=number(a.address)|~number(a.netmask);
 return [24,16,8,0].map(n=>(v>>>n)&255).join('.');
}
function host(a,ip){
 if(!sameLAN(a,ip))return false;
 const mask=number(a.netmask),v=number(ip);
 return (v|mask)!==-1&&(v&~mask)!==0;
}

// Separate from remote-control pairing. Only self-advertisements create UI rows.
// An introduction contains just a live local address, never a pairing record.
export function presence(adapters,instance,tcp,peers,create=dgram.createSocket,clock=Date.now){
 const mine=new Set(adapters.map(a=>a.address));
 const adapterFor=ip=>!mine.has(ip)&&adapters.find(a=>host(a,ip));
 const asked=new Map(),answers=new Map(),introduced=new Map();
 let udp,closed=false,timer,last=0;
 const send=(ip,data)=>{try{udp?.send(Buffer.from(data),port,ip,()=>{})}catch{}};
 const tell=(ip,op)=>send(ip,'OL2 '+op+' '+instance+' '+tcp);
 function allowed(cache,ip,delay){
  const time=clock();
  if((cache.get(ip)||0)>time||cache.size>=256)return false;
  cache.set(ip,time+delay);return true;
 }
 function ask(ip){
  if(adapterFor(ip)&&allowed(asked,ip,1500))tell(ip,'Q');
 }
 function active(ip){
  return [...peers.values()].find(d=>d.ip===ip&&d.directUntil>clock());
 }
 function onMessage(bytes,r){
  if(closed||r.port!==port||bytes.length>=128)return;
  const ip=r.address,adapter=adapterFor(ip);
  if(!adapter)return;
  const msg=bytes.toString('utf8');
  if(msg.startsWith('OL2 H ')){
   const other=msg.slice(6);
   if(active(ip)?.kind==='Windows'&&isIPv4(other)&&host(adapter,other)&&!active(other))ask(other);
   return;
  }
  const m=token.exec(msg);
  if(!m||Number(m[5])<1024||Number(m[5])>65535)return;
  const [,op,name,type,tag]=m;
  if(instance.endsWith('-'+tag))return;
  const prev=peers.get(tag);
  if(op==='X'){
   if(prev?.ip===ip&&prev.port===Number(m[5]))peers.delete(tag);
   return;
  }
  if(!prev&&peers.size>=128)return;
  if(prev&&prev.ip!==ip&&prev.directUntil>clock()&&clock()-prev.seen<4500)return;
  for(const [key,peer] of peers)if(key!==tag&&peer.ip===ip&&peer.name===name)peers.delete(key);
  const expires=clock()+16000;
  peers.set(tag,{tag,ip,port:Number(m[5]),name,kind:{W:'Windows',A:'Android',I:'iPhone'}[type],seen:clock(),expires,directUntil:expires});
  if(op==='Q'&&allowed(answers,ip,500))tell(ip,'A');
  // A reply never triggers another reply. Only introduce directly observed peers.
  if(!allowed(introduced,ip,8000))return;
  let count=0;
  for(const p of peers.values()){
   if(p.ip===ip||!p.directUntil||p.directUntil<=clock()||!host(adapter,p.ip))continue;
   send(ip,'OL2 H '+p.ip);
   send(p.ip,'OL2 H '+ip);
   if(++count===12)break;
  }
 }
 function poll(){
  if(closed)return;
  for(const cache of [asked,answers,introduced])for(const [ip,ttl] of cache)if(ttl<=clock())cache.delete(ip);
  for(const [tag,d] of peers)if(d.expires<=clock())peers.delete(tag);
  if(!udp){bind();return}
  if(last&&clock()-last<800)return;
  last=clock();
  for(const a of adapters)if(isIPv4(a.netmask)&&number(a.netmask)!==0)tell(broadcast(a),'Q');
  for(const d of peers.values())ask(d.ip);
 }
 function bind(){
  const sock=udp=create({type:'udp4',reuseAddr:true});
  function retry(){
   if(udp===sock)udp=null;
   try{sock.close()}catch{}
  }
  sock.on('error',retry);
  sock.on('message',onMessage);
  try{sock.bind(port,()=>{
   if(closed||udp!==sock)return;
   try{sock.setBroadcast(true)}catch{}
   poll();
  })}catch{retry()}
 }
 bind();timer=setInterval(poll,4000);timer.unref();
 return {ask,poll,stop(){
  closed=true;clearInterval(timer);
  for(const d of peers.values())if(d.directUntil>clock())tell(d.ip,'X');
  try{udp?.close()}catch{}
 }};
}
