import {sharing} from './share.mjs';
import https from 'node:https';
import {isIPv4} from 'node:net';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const privateIP=ip=>isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const validInput=/^(?:p \d{1,5} \d{1,5}|k \d{1,3} [01] [01]|b [123] [01]|w -?\d{1,5}|keys|mouse|reset)$/;
const fail=message=>{throw Object.assign(Error(message),{status:409})};
// A mouse may report thousands of positions per second. Collapse runs of
// absolute points within one event-loop turn, never across an input event.
export function motionWriter(write){
 let pending,task;
 function flush(){
  if(task)clearImmediate(task);
  const line=pending;task=pending=undefined;
  if(line)write(line);
 }
 function send(line){
  if(line.startsWith('p ')||line.startsWith('drag ')){
   if(pending&&pending[0]!==line[0])flush();
   pending=line;
   task??=setImmediate(flush);
  }else{
   flush();write(line);
  }
 }
 send.discard=()=>{if(task)clearImmediate(task);pending=task=undefined};
 return send;
}
export function deskLink({exe,live,loopbackTest,launch,ip,port}){
 let channel,request,child,tick,until=0,last=0,local=false,other=false,ready=false;
 let state={phase:'idle'},settings,share,folder,features,peerFeatures;
 const allowed=host=>loopbackTest?host==='127.0.0.1':privateIP(host);
 function stop(reason=''){
  send.discard();native.discard();
  share?.abort();share=folder=features=peerFeatures=undefined;
  const old=channel;channel=null;
  clearInterval(tick);tick=null;
  old?.destroy();request?.destroy();request=null;
  if(child){child.stdin.end('quit\n');child=null}
  local=other=ready=false;
  state={phase:'idle',reason};
 }
 const send=motionWriter(line=>{
  if(!channel||channel.destroyed||channel.writableLength>2097152)return stop('Link interrupted');
  channel.write(line+'\n');
 });
 const native=motionWriter(line=>{
  if(!child?.stdin.writable||child.stdin.writableLength>2097152)return stop('Input helper unavailable');
  child.stdin.write(line+'\n');
 });
 function open(){
  if(!local||!other||child)return;
  state.phase='starting';
  until=Date.now()+20000;
  const args=state.role==='main'?['main',settings.side,settings.mods,settings.key,settings.follow?'1':'0']:['second'];
  const proc=child=launch?launch(args):spawn(exe,args,{windowsHide:false,stdio:['pipe','pipe','ignore']});
  function closed(){if(proc===child)stop('Desk Link ended on this PC')}
  proc.stdin.on('error',closed);proc.on('exit',closed);proc.on('error',closed);
  createInterface({input:proc.stdout}).on('line',line=>{
   if(child!==proc)return;
   if(line==='clipError')return stop('Clipboard unavailable. Reconnect with text sharing off.');
   if(line==='conflict')return stop('Shortcut unavailable. Choose another combination and reconnect.');
   if(line==='stop')return stop();
   if(line.startsWith('folder ')&&!ready){
    folder=Buffer.from(line.slice(7),'base64').toString();return;
   }
   if(/^ready \d{1,5} \d{1,5}$/.test(line)){
    ready=true;send(line);return activate();
   }
   if(state.phase!=='active')return;
   if(/^bar [01] [01]$/.test(line)){
    state.barHidden=line[4]==='1';state.barShortcut=line[6]==='1';return;
   }
   if(share?.fromHelper(line))return;
   if(line==='focus'){state.focusNeeded=true;return}
   if(/^status [01] [01]$/.test(line)){
    state.mouse=line[7]==='1';state.keyboard=line[9]==='1';if(state.keyboard||!state.mouse)state.focusNeeded=false;send(line);return;
   }
   if(state.role==='main'&&validInput.test(line))send(line);
  });
 }
 function activate(){
  if(!ready||!state.width||state.phase!=='starting')return;
  state.phase='active';
  state.files=features.files&&peerFeatures.files;
  state.text=features.text&&peerFeatures.text;
  const side=state.role==='main'?settings.side:({left:'right',right:'left',above:'below',below:'above'})[peerFeatures.side];
  const socket=channel;
  share=sharing({files:state.files,text:state.text,folder,send,native,
    report:value=>{if(socket===channel)state.transfer=value},
    fail:reason=>{if(socket===channel)stop(reason)}});
  native('go '+state.width+' '+state.height+' '+side+' '+Number(state.files)+' '+Number(state.text));
 }
 function receive(line){
  last=Date.now();
  if(line==='ping')return;
  if(state.phase==='compare'&&!other&&/^yes [01] [01] (left|right|above|below)$/.test(line)){
   peerFeatures={files:line[4]==='1',text:line[6]==='1',side:line.slice(8)};
   other=true;open();return;
  }
  if(line==='yes')return stop('Update both Windows PCs to OmniLink 0.5.');
  if(state.phase==='active'&&share?.fromPeer(line))return;
  if(state.phase==='starting'&&/^ready \d{1,5} \d{1,5}$/.test(line)&&!state.width){
   const [,w,h]=line.split(' ').map(Number);
   if(w<32||h<32)return stop('Unsupported display size');
   state.width=w;state.height=h;activate();return;
  }
  if(state.phase==='active'&&state.role==='second'){
   if(/^status [01] [01]$/.test(line)){state.mouse=line[7]==='1';state.keyboard=line[9]==='1'}
   else if(!validInput.test(line))return stop('Unexpected input');
   return native(line);
  }
  stop('Unexpected Desk Link message');
 }
 function attach(socket,head,role){
  channel=socket;request=null;
  socket.setNoDelay(true);socket.setTimeout(0);
  // The comparison code is bound to this exact TLS channel. Both desktops approve.
  const code=socket.exportKeyingMaterial(4,'EXPORTER-OmniLink-Desk-v1').readUInt32BE()%1000000;
  state={phase:'compare',role,peer:socket.remoteAddress,code:String(code).padStart(6,'0')};
  last=Date.now();until=last+120000;
  let buffer='';
  const limit=()=>state.phase==='active'?1398120:48;
  const read=data=>{
   if(channel!==socket)return;
   buffer+=data.toString('utf8');
   let pos;
   while(channel===socket&&(pos=buffer.indexOf('\n'))>=0){
    if(pos>limit())return stop('Invalid message');
    const line=buffer.slice(0,pos);buffer=buffer.slice(pos+1);receive(line);
   }
   if(buffer.length>limit())stop('Invalid message');
  };
  const lost=()=>{if(channel===socket)stop('Other PC disconnected. Control is local.')};
  socket.on('error',lost);socket.on('end',lost);socket.on('close',lost);socket.on('data',read);
  if(head.length)read(head);
 }
 function upgrade(req,socket,head){
  if(state.phase!=='waiting'||Date.now()>until||req.method!=='GET'||req.url!=='/desk-link'||
     req.headers.upgrade!=='omnilink-desk'||req.headers.origin||!allowed(socket.remoteAddress)){
   socket.destroy();return;
  }
  socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: omnilink-desk\r\n\r\n');
  attach(socket,head,'second');
 }
 function startTimer(){
  tick=setInterval(()=>{
   if(state.phase!=='active'&&Date.now()>until)return stop('Setup expired. Start again on both PCs.');
   if(!channel)return;
   if(Date.now()-last>3500)return stop('Connection lost. Control is local.');
   share?.check();if(!channel)return;
   send('ping');
   if(child)native('ping');
  },600);
  tick.unref();
 }
 function control(b){
  if(b.op!=='stop'&&(!live||!ip()))fail('Connect Windows to your private network first.');
  if(b.op==='stop')stop();
  else if(b.op==='hideBar'||b.op==='showBar'){
   if(state.phase!=='active'||!child)fail('Connect both PCs first.');
   // This PC only. Bar commands are never part of the peer protocol.
   native(b.op==='hideBar'?'bar 1':'bar 0');
  }
  else if(b.op==='confirm'){
   if(state.phase!=='compare'||b.code!==state.code||local)fail('Check the code on both screens again.');
   state.confirmed=local=true;
   features={files:b.files===true,text:b.text===true};
   send('yes '+Number(features.files)+' '+Number(features.text)+' '+(state.role==='main'?settings.side:'left'));open();
  }else if(b.op==='wait'||b.op==='connect'){
   if(state.phase!=='idle')fail('End the previous connection first.');
   if(b.op==='wait'){
    state={phase:'waiting',role:'second'};until=Date.now()+120000;
   }else{
    if(!allowed(b.host)||!loopbackTest&&b.host===ip())fail('Enter the second PC’s private IPv4 address.');
    if(!['left','right','above','below'].includes(b.side)||!['3','5','6'].includes(b.mods)||
       !/^(?:[A-Z0-9]|F(?:10|[1-9]))$/.test(b.key))fail('Select a position and shortcut.');
    settings={side:b.side,mods:b.mods,key:b.key,follow:b.follow===true};
    state={phase:'connecting',role:'main'};until=Date.now()+9000;
    // Ephemeral, self-signed LAN certificate. No input or credentials are sent
    // until users verify the TLS exporter on both screens.
    const outgoing=request=https.get({hostname:b.host,port:port(),path:'/desk-link',agent:false,
     minVersion:'TLSv1.2',rejectUnauthorized:false,headers:{Connection:'Upgrade',Upgrade:'omnilink-desk'}});
    outgoing.on('upgrade',(r,s,h)=>{
     if(request!==outgoing||r.headers.upgrade!=='omnilink-desk'){s.destroy();return}
     attach(s,h,'main');
    });
    const failed=()=>{if(request===outgoing)stop('Check the current address on the second PC, then choose Allow connection and retry.')};
    outgoing.on('error',failed);outgoing.on('response',r=>{r.resume();failed()});
   }
   startTimer();
  }else fail('Unknown Desk Link action.');
  return status();
 }
 function status(){return {...state,...(state.role==='main'?{settings}:{}),available:!!(live&&ip())}}
 return {status,control,upgrade,stop};
}
