import {downloadFolder,showInbox} from './windows/inbox.mjs';
import {nearby,nickname} from './windows/nearby.mjs';
import {deskLink} from './windows/desk.mjs';
import {deskDiscovery,localNetwork,localNetworks} from './windows/network.mjs';
import {updater} from './windows/update.mjs';
import {turbo} from './windows/turbo.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import QR from './vendor/qr/index.js';

const base=path.dirname(fileURLToPath(import.meta.url));
const version=JSON.parse(fs.readFileSync(path.join(base,'package.json'),'utf8')).version;
const id=()=>crypto.randomBytes(24).toString('base64url');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function requireThat(value,reason='Invalid request',status=400){
  if(!value)throw Object.assign(new Error(reason),{status});
}
const clean=(s,len=80)=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e<>]/g,'').trim().slice(0,len);
const execute=promisify(execFile);
function nativeBridge(exe){
  const child=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const pending=new Map();
  createInterface({input:child.stdout}).on('line',line=>{
    try{const r=JSON.parse(line);pending.get(r.id)?.(r)}catch{}
  });
  child.stdin.on('error',()=>{});
  const send=(cmd,params={})=>new Promise((resolve,reject)=>{
    if(child.exitCode!==null||!child.stdin.writable)return reject(new Error('Bridge stopped'));
    const key=id(), timeout=setTimeout(()=>{pending.delete(key);reject(new Error('Windows timeout'))},6000);
    pending.set(key,r=>{clearTimeout(timeout);pending.delete(key);r.ok?resolve(r.data):reject(Object.assign(new Error('Windows could not complete that action'),{status:409}))});
    child.stdin.write(JSON.stringify({...params,cmd,id:key})+'\n');
  });
  send.close=()=>child.stdin.end();
  return send;
}
const allowedKeys=['volUp','volDown','mute','next','previous','play','tab','enter','backspace','copy','paste','undo','save','redo','find','bold','italic','newTab','closeTab','nextTab','refresh','slideNext','slidePrev','full','escape','space','selectAll','left','right','up','down'];
const rules=['mute','play','hide','lock','layout'];
const cpuSample=()=>os.cpus().reduce((p,c)=>[p[0]+c.times.idle,p[1]+Object.values(c.times).reduce((a,b)=>a+b,0)],[0,0]);

export async function start({live=false,port=43780,dir,bridge,lanPort=43781,loopbackTest=false,deskLaunch,deskPort,updateRoot,testAddress,receiveDir}={}){
  const local=dir||(live?path.join(process.env.LOCALAPPDATA,'OmniLink'):fs.mkdtempSync(path.join(os.tmpdir(),'omnilink-')));
  fs.mkdirSync(local,{recursive:true});
  const meta=path.join(local,'library.json'), helper=path.join(base,'build','Bridge.exe');
  let store=fs.existsSync(meta)?JSON.parse(fs.readFileSync(meta,'utf8')):{files:[],devices:[],layouts:[],rules:[]};
  function save(){fs.writeFileSync(meta+'.tmp',JSON.stringify(store));fs.renameSync(meta+'.tmp',meta)}
  const admin=id(), waiting=new Map(), online=new Map(), transfers=new Map();
  if(!store.nearbyName){store.nearbyName=nickname();save()}
  const approvals=live||!!receiveDir;
  const inbox=receiveDir||(live?downloadFolder():path.join(local,'Downloads','OmniLink'));
  const aliases=new Map();
  const near=nearby({alias:store.nearbyName,dir:inbox,commit:item=>{
    store.files.push(item);
    try{save()}catch{store.files.pop()}
  }});
  const quick=turbo({local,store,save,requireThat,id,clean,delivery:approvals?near:null,aliases});
  function discard(job){
    transfers.delete(job.item.id);
    fs.rmSync(job.dest,{force:true});
  }
  // An interrupted upload never appears in the library, even after a restart.
  for(const file of fs.readdirSync(local))if(/^[\w-]{32}\.part$/.test(file))fs.rmSync(path.join(local,file),{force:true});
  const run=bridge||(live?nativeBridge(helper):async()=>{requireThat(false,'Open the Windows app to use PC controls',409)});
  let pc={name:os.hostname(),id:'pc',type:'Windows'}, sample=cpuSample(),cpu=0,win={},invite,fp,main,lan,ip,active=false;
  const desk=deskLink({live,loopbackTest,launch:deskLaunch,exe:path.join(base,'build','Desk.exe'),ip:()=>ip,port:()=>deskPort||43781});
  const discovery=deskDiscovery();
  let epoch=0,networkStatus='Waiting for network',stopped=false,rebinding=false,watch;
  const network=()=>loopbackTest?{address:testAddress?testAddress():'127.0.0.1'}:localNetwork(os.networkInterfaces());
  function clearAddress(){
    const old=lan;lan=ip=fp=invite=undefined;
    waiting.clear();online.clear();near.stop();discovery.stop();epoch++;
    if(!['idle','waiting'].includes(desk.status().phase))desk.stop('Network changed. Connect again and compare the new codes.');
    if(old){old.close();old.closeAllConnections()}
  }
  async function refreshNetwork(){
    if(stopped||rebinding||restarting)return;
    rebinding=true;
    let candidate;
    try{
      const adapter=network(),next=adapter?.address;
      if(!loopbackTest)near.update(localNetworks(os.networkInterfaces()),false);
      if(next&&next===ip&&lan?.listening){
        if(!loopbackTest)discovery.update(adapter,desk.status().phase);
        return;
      }
      if(lan)clearAddress();
      if(!next){networkStatus='Waiting for network';return}
      networkStatus='Connecting to network';
      const {stdout}=await execute(helper,['certificate',next],{windowsHide:true,encoding:'utf8',timeout:15000});
      if(stopped||network()?.address!==next)return;
      const cert=JSON.parse(stdout);
      const server=candidate=https.createServer({pfx:Buffer.from(cert.pfx,'base64'),passphrase:cert.pass,minVersion:'TLSv1.2'},
        (q,s)=>server===lan?handler(q,s,true):q.destroy());
      server.on('upgrade',(req,socket,head)=>server===lan?desk.upgrade(req,socket,head):socket.destroy());
      server.on('error',()=>{if(server===lan){networkStatus='Network unavailable · Retrying';clearAddress()}});
      server.listen(lanPort,next);await once(server,'listening');
      if(stopped||network()?.address!==next)return;
      lan=server;ip=next;fp=cert.fingerprint;lanPort=server.address().port;epoch++;
      if(!loopbackTest)discovery.update(adapter,desk.status().phase);
    }catch(e){
      networkStatus=e.code==='EADDRINUSE'?'Port in use · Retrying':'Network unavailable · Retrying';
    }finally{
      if(candidate&&candidate!==lan){candidate.close();candidate.closeAllConnections()}
      rebinding=false;
    }
  }
  let streams=0,restarting=false;
  const updates=live&&updateRoot?updater({root:updateRoot,base,current:version,
    busy:()=>near.busy()||desk.status().phase!=='idle'||streams>0||transfers.size>0||quick.busy(),
    restart:slot=>{
      restarting=true;
      setTimeout(()=>process.stdout.write('update:'+slot+'\n',()=>process.exit(42)),1500);
    }}):null;
  async function action(a){
    if(a.cmd==='layout'){
      const layout=store.layouts.find(l=>l.id===a.layout);
      requireThat(layout,'Select an existing layout');
      return run('restore',{items:layout.items});
    }
    if(a.cmd==='mute'||a.cmd==='play')return run('key',{key:a.cmd});
    requireThat(['lock','hide'].includes(a.cmd));
    return run(a.cmd);
  }
  async function tick(){
    if(active)return;active=true;
    try{
      const c=cpuSample();cpu=Math.max(0,Math.min(100,Math.round(100*(1-(c[0]-sample[0])/Math.max(1,c[1]-sample[1])))));sample=c;
      if(live||bridge){
        try{const prev=win;win=await run('status');win.at=Date.now();win.speed=prev.at?Math.max(0,Math.round((win.net-prev.net)/1.024/Math.max(1,win.at-prev.at))):0}catch{win={error:true}}
        for(const rule of store.rules){
          if(rule.done)continue;
          if(rule.trigger){
            const focused=win.app?.toLowerCase()===rule.trigger;
            if(!focused){rule.armed=true;continue}
            if(!rule.armed)continue;
          }else if(rule.when>Date.now())continue;
          if(!rule.trigger&&Date.now()-rule.when>60000){rule.done=true;rule.result='Missed';save();continue}
          rule.done=true;save();
          try{await action(rule);rule.result='Completed'}catch{rule.result='Failed'}
          save();
        }
      }
      quick.sweep();
      for(const job of transfers.values())if(!job.busy&&Date.now()-job.at>300000)discard(job);
      for(const [k,v] of waiting)if(v.expires<Date.now())waiting.delete(k);
    }finally{active=false}
  }
  const timer=setInterval(tick,1800); timer.unref();
  const hostURL=()=>`http://127.0.0.1:${port}`;
  const peerURL=()=>live?`https://${ip}:${lanPort}`:hostURL();
  function qr(text){
    const code=new QR(0,0);code.addData(text);code.make();
    let d='';code.modules.forEach((row,y)=>row.forEach((b,x)=>{if(b)d+='M'+x+' '+y+'h1v1h-1z'}));
    return {d,size:code.moduleCount};
  }
  async function handler(req,res,isLAN){
    const receivedEpoch=epoch;
    const reply=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'");
    try{
      const origin=isLAN?peerURL():hostURL();
      requireThat(req.headers.host===new URL(origin).host&&(!req.headers.origin||req.headers.origin===origin),'Invalid origin',403);
      const url=new URL(req.url,origin), route=url.pathname;
      const mime={'/':'text/html','/style.css':'text/css','/app.js':'text/javascript','/icons.js':'text/javascript','/vault.js':'text/javascript','/turbo.js':'text/javascript','/desk.js':'text/javascript','/logo.svg':'image/svg+xml','/art.svg':'image/svg+xml'};
      if(req.method==='GET'&&Object.hasOwn(mime,route)){
        res.writeHead(200,{'Content-Type':mime[route]+'; charset=utf-8'});return res.end(fs.readFileSync(path.join(base,'web',route==='/'?'index.html':route.slice(1))));
      }
      if(!live&&route==='/preview'&&req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/html'});return res.end('<style>body{margin:0;background:#dfe8f7;display:grid;place-items:center}iframe{border:6px solid #26304c;border-radius:46px}</style><iframe width="390" height="844" src="/?mobile=1"></iframe>');
      }
      requireThat(req.method==='POST'&&req.headers['x-omni']==='1','Not found',404);
      if(route==='/dev'&&!live)return reply({token:admin});
      const key=req.headers.authorization?.slice(7)||'';
      const owner=!isLAN&&key===admin;
      const digest=hash(key);
      const user=owner?pc:store.devices.find(d=>d.secret===digest);
      let b={};
      if(route!=='/near/send'&&route!=='/upload'&&route!=='/turbo/put'){
        let raw='';req.setEncoding('utf8');for await(const part of req){raw+=part;requireThat(raw.length<=12000,'Too much data',413)}
        try{b=JSON.parse(raw||'{}')}catch{requireThat(false)}
      }
      if(isLAN)requireThat(receivedEpoch===epoch&&ip,'Network changed. Pair again.',409);
      if(route==='/pair'){
        requireThat(invite&&invite.expires>Date.now()&&invite.code===b.code,'Open a fresh pairing code on the PC',403);
        invite=null;
        const ticket=id(), pin=crypto.randomInt(100000,1000000).toString();
        const name=clean(b.name,32)||'Phone';
        const device=typeof b.device==='string'&&/^[a-f0-9-]{36}$/i.test(b.device)?hash(b.device):undefined;
        waiting.set(ticket,{id:id(),device,name,pin,type:b.type==='Android'?'Android':'iOS',expires:Date.now()+120000});
        return reply({ticket,pin});
      }
      if(route==='/check'){
        const item=waiting.get(b.ticket);requireThat(item&&item.expires>Date.now(),'Pairing declined or expired',403);
        if(item.token){waiting.delete(b.ticket);return reply({token:item.token})}
        return reply({pending:true});
      }
      requireThat(user,'Pair this device again',401);
      const now=Date.now();
      online.set(user.id,now);
      if(!owner)requireThat(!['/invite','/approve','/forget','/exit'].includes(route),'PC only',403);
      if(route==='/update'){
        requireThat(owner,'Windows desktop only',403);
        requireThat(updates,'Open OmniLink.exe from the Windows package to update.',409);
        return reply(await updates.control(b));
      }
      requireThat(!restarting,'Restarting for an update.',503);
      if(['/file','/upload','/turbo/get','/turbo/put'].includes(route)){
        streams++;
        res.once('close',()=>streams--);
      }
      if(route==='/near/watch'||route==='/near/refresh'){
        requireThat(owner,'PC only',403);
        if(route==='/near/watch')return near.watch(res);
        near.rescan();return reply({ok:true});
      }
      if(route==='/near/folder'){
        requireThat(owner&&live&&!loopbackTest,'PC only',403);
        showInbox(inbox);return reply({ok:true});
      }
      if(route==='/near/send'){
        requireThat(owner,'PC only',403);
        const bytes=Number(req.headers['content-length']),name=url.searchParams.get('name');
        requireThat(Number.isSafeInteger(bytes)&&bytes>=0&&name&&Buffer.byteLength(name)<=255,'Invalid file size or name');
        try{await near.send(url.searchParams.get('tag'),{name,bytes},req,res)}
        catch{requireThat(false,'Declined or interrupted. Keep both apps open and try again.',409)}
        return reply({ok:true});
      }
      if(route==='/near/reply'){
        requireThat(owner,'PC only',403);
        near.decide(b.id,b.allow);return reply({ok:true});
      }
      if(route==='/desk'){
        requireThat(owner,'Windows desktop only',403);
        return reply(desk.control(b));
      }
      if(route==='/invite'){
        if(live)requireThat(lan&&ip,'Connect your PC to a private Wi-Fi network first.',409);
        invite={code:id(),expires:now+120000};
        const url=live?`omnilink://pair/${ip}/${lanPort}/${fp}/${invite.code}`:hostURL()+'/#join='+invite.code;
        return reply({...qr(url),url,expires:invite.expires,epoch});
      }
      if(route==='/approve'){
        const [ticket,item]=[...waiting].find(([,v])=>v.id===b.id)||[];
        requireThat(item&&!item.token&&item.expires>now,'Request expired');
        if(!b.allow)waiting.delete(ticket);
        else{
          item.token=id();
          const prior=item.device&&store.devices.find(d=>d.device===item.device);
          if(prior)prior.secret=hash(item.token);
          else store.devices.push({id:item.id,device:item.device,name:item.name,type:item.type,secret:hash(item.token)});
          save();
        }
        return reply({ok:true});
      }
      if(route==='/leave'&&!owner){store.devices=store.devices.filter(d=>d.id!==user.id);save();return reply({ok:true})}
      if(route==='/forget'){
        store.devices=store.devices.filter(d=>d.id!==b.id);save();return reply({ok:true});
      }
      if(route==='/exit'&&live){reply({ok:true});setTimeout(()=>process.exit(0),150);return}
      const visible=f=>f.from===user.id||f.to.includes(user.id);
      if(route.startsWith('/turbo/'))return await quick.handle({route,url,req,res,b,user,reply,visible});
      if(route==='/state'){
        if(owner&&live&&!loopbackTest)near.update(localNetworks(os.networkInterfaces()),true);
        if(owner&&ip&&!loopbackTest&&b.findPC===true&&desk.status().phase==='idle')discovery.look();
        if(!owner&&Number.isFinite(b.battery)&&b.battery>=0&&b.battery<=100)user.battery=Math.round(b.battery);
        if(!owner&&typeof b.alias==='string'&&/^[A-Za-z0-9-]{1,26}$/.test(b.alias))aliases.set(user.id,b.alias);
        const peers=owner?store.devices:[user];
        const devices=[{...pc,online:true},...peers.map(({secret,device,...d})=>({...d,alias:aliases.get(d.id),online:now-online.get(d.id)<9500}))];
        // The host's other pairings are private, including multi-send recipient IDs.
        const related=v=>v==='pc'||v===user.id;
        const files=store.files.filter(visible).reverse().map(f=>owner?f:{
          ...f,from:related(f.from)?f.from:'previous',to:f.to.filter(related),received:f.received.filter(related)
        });
        const inboxState=owner?near.view():undefined;
        if(owner)inboxState.receiving.push(...quick.receiving());
        return reply({owner,near:inboxState,live,version,epoch,canUpdate:owner&&!!updates,desk:owner?{...desk.status(),nearby:discovery.nearby()}:undefined,me:user.id,ip:ip||(live?networkStatus:'Local preview'),devices,win,cpu,ram:Math.round(100*(1-os.freemem()/os.totalmem())),ramFree:os.freemem(),ramGB:Math.round(os.totalmem()/2**30),
          partial:quick.list(user),files,pending:owner?[...waiting.values()].filter(v=>!v.token).map(({name,id,pin})=>({name,id,pin})):[],
          layouts:store.layouts.map(({id,name,items})=>({id,name,count:items.length})),rules:store.rules.slice(-30).reverse()});
      }
      if(route==='/cancel'){
        const job=transfers.get(b.id);
        requireThat(job&&job.item.from===user.id&&!job.busy,'No pending transfer');
        discard(job);return reply({ok:true});
      }
      if(route==='/upload'){
        const q=url.searchParams, size=Number(req.headers['content-length']);
        requireThat(Number.isSafeInteger(size)&&size>=0,'Missing file size');
        if(approvals&&!q.has('id')){
          requireThat(q.getAll('to').every(v=>v==='pc'),'Send directly using Nearby',409);
          requireThat(owner||q.has('vault'),'Use QuickSend to request approval',409);
        }
        let job;
        if(q.has('id')){
          job=transfers.get(q.get('id'));
          requireThat(job&&job.item.from===user.id&&!job.busy&&Number(q.get('offset'))===job.offset,'Transfer expired or out of order',409);
          requireThat(size>0&&job.offset+size<=job.item.bytes,'Incorrect chunk size');
        }else{
          const bytes=q.has('total')?Number(q.get('total')):size,to=[...new Set(q.getAll('to'))];
          requireThat(to.length&&to.every(v=>v==='pc'||owner&&store.devices.some(d=>d.id===v)),'Choose a directly paired device');
          requireThat(Number.isSafeInteger(bytes)&&bytes>=size&&(size||!bytes)&&(!q.has('vault')||bytes>=52),'Invalid size');
          const disk=fs.statfsSync(local);
          requireThat(bytes<=disk.bavail*disk.bsize,'Not enough storage on the PC',507);
          const item={id:id(),name:clean(q.get('name'),120).replace(/[\\/:*?"|]/g,'_')||'File',bytes,from:user.id,to,at:now,vault:q.has('vault'),received:[]};
          job={item,dest:path.join(local,item.id+'.part'),offset:0};
          transfers.set(item.id,job);
        }
        job.busy=true;
        const {item,dest}=job;
        req.setTimeout(120000,()=>req.destroy());
        try{
          let written=0;
          await pipeline(req,new Transform({transform(chunk,enc,cb){written+=chunk.length;cb(written>size?new Error('Size mismatch'):null,chunk)}}),fs.createWriteStream(dest,{flags:job.offset?'a':'wx'}));
          requireThat(written===size&&(owner||store.devices.includes(user)));
          job.offset+=written;job.at=Date.now();
          if(job.offset<item.bytes)return reply({id:item.id,offset:job.offset});
          fs.renameSync(dest,path.join(local,item.id));
          transfers.delete(item.id);
          store.files.push(item);
          try{save()}catch(e){store.files.pop();fs.rmSync(path.join(local,item.id),{force:true});throw e}
          return reply(item);
        }catch(e){discard(job);requireThat(e.code!=='ENOSPC','PC storage full',507);throw e}
        finally{job.busy=false}
      }
      if(route==='/file'||route==='/remove'){
        const f=store.files.find(f=>f.id===b.id&&visible(f));requireThat(f,'File unavailable',404);
        if(route==='/remove'){
          requireThat(owner||f.from===user.id,'Sender only',403);
          fs.rmSync(path.join(local,f.id),{force:true});store.files.splice(store.files.indexOf(f),1);save();return reply({ok:true});
        }
        requireThat(!f.delivered,'Already saved in Downloads',409);
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':f.bytes});
        await pipeline(fs.createReadStream(path.join(local,f.id)),res);
        if(f.to.includes(user.id)&&!f.received.includes(user.id)){f.received.push(user.id);save()}return;
      }
      if(route==='/action'){
        if(['hide','lock','layout'].includes(b.cmd))return reply({result:await action(b)});
        if(b.cmd==='link'){
          let u;try{u=new URL(b.url)}catch{}
          requireThat(u&&['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&u.href.length<=8192,'Use an http or https link');
          return reply({result:await run('link',{url:u.href})});
        }
        if(b.cmd==='text'){
          requireThat(typeof b.text==='string'&&b.text.length>0&&b.text.length<=1024&&!/[\u0000-\u001f\u007f]/.test(b.text),'Use up to 1024 printable characters');
          return reply({result:await run('text',{text:b.text})});
        }
        if(b.cmd==='tasks'||b.cmd==='trim')return reply({result:await run(b.cmd)});
        if(b.cmd==='window'){
          requireThat(['restore','minimize','close'].includes(b.op)&&Number.isSafeInteger(b.handle)&&b.handle>0&&Number.isInteger(b.pid)&&b.pid>0,'Select a running app');
          return reply({result:await run('window',{op:b.op,handle:b.handle,pid:b.pid})});
        }
        if(b.cmd==='key'){
          requireThat(allowedKeys.includes(b.key),'Unsupported shortcut');return reply({result:await run('key',{key:b.key})});
        }
        if(b.cmd==='pointer'){
          const bound=v=>Number.isFinite(v)?Math.max(-200,Math.min(200,Math.round(v))):0;
          return reply({result:await run('pointer',{x:bound(b.x),y:bound(b.y),button:['left','right'].includes(b.button)?b.button:'none'})});
        }
        if(b.cmd==='capture'){
          const items=await run('capture');requireThat(items?.length,'No visible windows to save');
          store.layouts.push({name:clean(b.name,36)||'Layout',id:id(),items});save();return reply({ok:true});
        }
      }
      if(route==='/timer'){
        requireThat(live||bridge,'Timers need the Windows host',409);
        requireThat(rules.includes(b.cmd)&&Number.isInteger(b.minutes)&&b.minutes>0&&b.minutes<=1440,'Set 1 to 1440 minutes');
        if(b.cmd==='layout')requireThat(store.layouts.some(l=>l.id===b.layout),'Choose a layout');
        const trigger=clean(b.trigger,50).toLowerCase().replace(/\.exe$/,'');
        requireThat(!trigger||(/^[a-z0-9_. -]+$/.test(trigger)&&!['lock','hide'].includes(b.cmd)),'Use an app name and a media or layout action');
        store.rules=store.rules.filter(r=>!r.done).concat({id:id(),when:now+b.minutes*60000,cmd:b.cmd,layout:b.layout,trigger,armed:trigger!==win.app?.toLowerCase()});
        save();return reply({ok:true});
      }
      if(route==='/delete'){
        requireThat(['layouts','rules'].includes(b.group));
        store[b.group]=store[b.group].filter(i=>i.id!==b.id);save();return reply({ok:true});
      }
      reply({error:'Not supported'},404);
    }catch(e){if(!res.headersSent)reply({error:e.status?e.message:'Could not complete request'},e.status||500);else res.destroy()}
  }
  main=http.createServer((req,res)=>handler(req,res,false));
  main.requestTimeout=0; // Nearby approval can precede a long, streamed upload on loopback.
  main.listen(port,'127.0.0.1');await once(main,'listening');port=main.address().port;
  if(live){
    await refreshNetwork();
    watch=setInterval(refreshNetwork,loopbackTest&&testAddress?120:2000);watch.unref();
  }
  await tick();
  return {url:hostURL(),admin,local,get lanPort(){return lanPort},stop(){
    stopped=true;clearInterval(watch);clearInterval(timer);desk.stop();clearAddress();run.close?.();main.close();main.closeAllConnections();
  }};
}
if(path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const live=process.argv.includes('--host');
 const app=await start({live,port:Number(process.env.OMNI_PORT)||43780,updateRoot:process.argv.includes('--tray')?process.env.OMNI_ROOT:null});
 console.log('OmniLink '+(live?'Windows':'local preview')+' · '+app.url);
 if(live){
   const browser=['ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA'].map(k=>path.join(process.env[k]||'.','Microsoft','Edge','Application','msedge.exe')).find(f=>fs.existsSync(f));
   if(process.argv.includes('--tray')){
     console.log(app.url+'/#admin='+app.admin);
     process.stdin.resume();process.stdin.on('end',()=>process.exit(0));
   }else if(browser)spawn(browser,['--app='+app.url+'/#admin='+app.admin],{detached:true,stdio:'ignore'}).unref();
   else console.log('Open locally: '+app.url+'/#admin='+app.admin);
 }
}
