import dgram from 'node:dgram';
import {isIPv4} from 'node:net';

const privateIP=ip=>isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
export function localNetwork(interfaces){return localNetworks(interfaces)[0]}
export function localNetworks(interfaces){
 // Prefer a physical LAN when a VM or VPN interface is also present.
 const entries=Object.entries(interfaces).flatMap(([name,items])=>(items||[])
  .filter(i=>i.family==='IPv4'&&!i.internal&&privateIP(i.address))
  .map(i=>({...i,virtual:/virtual|vethernet|vmware|vbox|hyper-v|vpn|tunnel|docker|wsl|tailscale|wireguard/i.test(name)})))
  .sort((a,b)=>Number(a.virtual)-Number(b.virtual));
 const physical=entries.filter(a=>!a.virtual);
 return physical.length?physical:entries.slice(0,1);
}
const message=Buffer.from('OmniLink/1 desk-waiting');
const group='239.255.43.81',port=43782;
export function sameLAN(local,remote){
 if(!privateIP(remote)||remote===local.address||!isIPv4(local.netmask))return false;
 const a=local.address.split('.'),b=remote.split('.');
 return local.netmask.split('.').every((v,i)=>(a[i]&v)===(b[i]&v));
}

// Only the waiting PC announces. The datagram has no name, pairing code,
// credential or input. Its source is a hint, never authority to connect.
export function deskDiscovery(create=()=>dgram.createSocket({type:'udp4',reuseAddr:true})){
 let socket,mode,address,lookingUntil=0;
 const seen=new Map();
 function close(){
  const old=socket;socket=mode=address=undefined;seen.clear();
  try{old?.close()}catch{}
 }
 function update(adapter,phase){
  const next=phase==='waiting'?'announce':phase==='idle'&&Date.now()<lookingUntil?'listen':null;
  if(!next){close();return}
  if(address!==adapter.address||mode!==next)close();
  if(socket){
   if(mode==='announce')socket.send(message,port,group);
   return;
  }
  try{
   const current=socket=create();
   mode=next;address=adapter.address;
   current.on('error',()=>{if(socket===current)close()});
   if(next==='listen'){
    current.on('message',(data,info)=>{
     if(socket!==current||!data.equals(message)||!sameLAN(adapter,info.address))return;
     if(seen.size<12||seen.has(info.address))seen.set(info.address,Date.now());
    });
   }
   current.bind(next==='listen'?port:0,next==='listen'?'0.0.0.0':adapter.address,()=>{
    if(socket!==current)return;
    try{
     if(next==='listen')current.addMembership(group,adapter.address);
     else{
      current.setMulticastInterface(adapter.address);current.setMulticastTTL(1);
      current.send(message,port,group);
     }
    }catch{close()}
   });
  }catch{close()}
 }
 function nearby(){
  for(const [ip,time] of seen)if(time<Date.now()-5200)seen.delete(ip);
  return [...seen.keys()].sort();
 }
 return {look(){lookingUntil=Date.now()+3500},update,nearby,stop(){lookingUntil=0;close()}};
}
