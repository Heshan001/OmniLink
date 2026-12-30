import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {start} from './server.mjs';
import {createHash} from 'node:crypto';
import {seal,unseal,encryptFile,readFile,sealedSize} from './web/vault.js';

async function fixture(t,delivery=false){
 const calls=[];
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-spec-'));
 const app=await start({port:0,dir,receiveDir:delivery?path.join(dir,"Downloads","OmniLink"):undefined,bridge:async(cmd,p)=>{
  calls.push({cmd,p});
  return cmd==='capture'?[{app:'Sample'}]:cmd==='status'?{app:'Browser',disk:42}:1;
 }});
 t.after(()=>{app.stop();fs.rmSync(dir,{recursive:true,force:true})});
 async function req(route,key=app.admin,data={},expect=200){
  const res=await fetch(app.url+'/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+key},body:Buffer.isBuffer(data)?data:JSON.stringify(data)});
  assert.equal(res.status,expect,route);
  return route==='file'&&res.ok?Buffer.from(await res.arrayBuffer()):res.json();
 }
 async function join(name,decline=false){
  const q=await req('invite');const code=q.url.split('join=')[1];assert.ok(q.d.length>100);
  const {ticket,pin}=await req('pair','',{name,code});
  await req('pair','',{name,code},403);
  assert.equal((await req('check','',{ticket})).pending,true);
  const pending=(await req('state')).pending.find(r=>r.pin===pin);
  assert.ok(pending);await req('approve',app.admin,{id:pending.id,allow:!decline});
  const r=await req('check','',{ticket},decline?403:200);
  await req('check','',{ticket},403);
  return {token:r.token,id:pending.id};
 }
 return {req,join,app,calls};
}
test('pair only after approval, reject replay, revoke access',async t=>{
 const {req,join,app}=await fixture(t);
 await req('state','unauthorized',{},401);
 await join('Declined',true);
 const p=await join('Phone');const s=await req('state',p.token);
 assert.equal(s.owner,false);assert.equal(s.me,p.id);assert(!JSON.stringify(s).includes('secret'));
 await req('invite',p.token,{},403);
 await req('update',p.token,{op:'install'},403);
 await req('update',app.admin,{op:'check'},409);
 assert.equal(s.canUpdate,false);
 await req('forget',app.admin,{id:p.id});
 await req('state',p.token,{},401);
});
test('multi-send, per-file access, queued data and removal',async t=>{
 const {req,join,app}=await fixture(t);
 const p=await join('A'),q=await join('B'),r=await join('C');
 const data=Buffer.from([5,1,0,205,44]);
 const f=await req('upload?name=..%2Fdata.bin&to='+q.id+'&to='+p.id,app.admin,data);
 assert(!f.name.includes('/'));assert.equal(f.to.length,2);
 await req('file',r.token,{id:f.id},404);
 assert.deepEqual(await req('file',q.token,{id:f.id}),data);
 assert.deepEqual(await req('file',p.token,{id:f.id}),data);
 await req('remove',q.token,{id:f.id},403);
 await req('remove',app.admin,{id:f.id});
 await req('file',q.token,{id:f.id},404);
});
test('phones only see the PC and themselves, including after a PC multi-send',async t=>{
 const {req,join,app}=await fixture(t);
 const tablet=await join('Old tablet'),phone=await join('iPhone');
 const verify=async()=>{
  const state=await req('state',phone.token);
  assert.deepEqual(state.devices.map(d=>d.id),['pc',phone.id]);
  assert(!JSON.stringify(state).includes(tablet.id));
  assert(!JSON.stringify(state).includes('Old tablet'));
 };
 await verify();
 await req('state',tablet.token,{battery:39});
 const data=Buffer.from('test');
 const f=await req('upload?name=shared&to='+tablet.id+'&to='+phone.id,app.admin,data);
 await req('file',tablet.token,{id:f.id});
 await verify();
 assert.equal((await req('state')).devices.length,3);
 await req('upload?name=other&to='+tablet.id,phone.token,data,400);
 await req('turbo/start',phone.token,{name:'other',bytes:4,to:[tablet.id]},400);
 await req('upload?name=to-pc&to=pc',phone.token,data);
});
test('vault protects bytes, rejects wrong password and tampering',async t=>{
 const {req,app}=await fixture(t);
 const data=Buffer.from('local files only'),pass='unit test secret';
 const blob=await seal(data,pass);const encrypted=Buffer.from(await blob.arrayBuffer());
 assert(!encrypted.includes(data));
 const f=await req('upload?name=note&vault=1&to=pc',app.admin,encrypted);
 const raw=await req('file',app.admin,{id:f.id});
 assert.deepEqual(Buffer.from(await unseal(raw,pass)),data);
 await assert.rejects(unseal(raw,'wrong'));
 raw[40]^=16;await assert.rejects(unseal(raw,pass));
});
test('command validation, workspace snapshot, restore, scheduled action',async t=>{
 const {req,app,calls}=await fixture(t);
 const invoke=(action,status)=>req('action',app.admin,action,status);
 await invoke({cmd:'link',url:'file:///c:/test'},400);
 await invoke({cmd:'key',key:'unsupported'},400);
 await invoke({cmd:'capture',name:'Work'});
 const layout=(await req('state')).layouts[0].id;
 await invoke({cmd:'layout',layout});assert.equal(calls.at(-1).cmd,'restore');
 await invoke({cmd:'pointer',x:1500,y:-600});assert.equal(calls.at(-1).p.x,200);
 await req('timer',app.admin,{cmd:'lock',minutes:0},400);
 await req('timer',app.admin,{cmd:'layout',minutes:5,layout});
 assert.equal((await req('state')).rules.length,1);
});
test('refuse foreign browser origins and unauthenticated reads',async t=>{
 const {app}=await fixture(t);
 assert.equal((await fetch(app.url+'/state',{method:'POST',headers:{Origin:'https://example.net','X-Omni':'1'}})).status,403);
 assert.equal((await fetch(app.url+'/library.json')).status,404);
 assert.equal((await fetch(app.url+'/../PROJECT-NOTES.md')).status,404);
});

test('Windows bridge and pinned local TLS pairing', {skip:process.platform!=='win32'||!fs.existsSync('build/Bridge.exe')},async t=>{
 const {default:tls}=await import('node:tls');
 const {default:https}=await import('node:https');
 const {X509Certificate}=await import('node:crypto');
 const {once}=await import('node:events');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-tls-'));
 const host=await start({live:true,loopbackTest:true,dir,port:0,lanPort:0});
 t.after(()=>{host.stop();fs.rmSync(dir,{recursive:true,force:true})});
 const headers={'X-Omni':'1','Content-Type':'application/json'};
 async function owner(route,fields={}){
  const r=await fetch(host.url+'/'+route,{method:'POST',headers:{...headers,Authorization:'Bearer '+host.admin},body:JSON.stringify(fields)});
  assert.equal(r.status,200);return r.json();
 }
 assert.ok(Array.isArray((await owner('action',{cmd:'tasks'})).result));
 const link=await owner('invite');
 const [ip,port,fp,code]=new URL(link.url).pathname.slice(1).split('/');
 assert.equal(ip,'127.0.0.1');
 // Only obtain the self-signed leaf from loopback. No request or credentials are
 // transmitted until the leaf matches the fingerprint returned by the host.
 const sock=tls.connect({host:ip,port:+port,rejectUnauthorized:false});
 await once(sock,'secureConnect');
 const cert=new X509Certificate(sock.getPeerCertificate().raw);sock.end();
 assert.equal(cert.fingerprint256.replaceAll(':','').toLowerCase(),fp);
 const peer=(route,data,token='')=>new Promise((resolve,reject)=>{
  const q=https.request({hostname:ip,port,path:'/'+route,method:'POST',ca:cert.toString(),headers:{...headers,Authorization:'Bearer '+token}},r=>{
   let text='';r.on('data',b=>text+=b);r.on('end',()=>resolve({status:r.statusCode,data:JSON.parse(text)}));
  });
  q.on('error',reject);q.end(JSON.stringify(data));
 });
 assert.equal((await peer('state',{},host.admin)).status,401);
 const p=await peer('pair',{name:'Loopback tester',code});
 const state=await owner('state');
 assert.ok(state.win.disk>=0);assert.equal(state.pending[0].pin,p.data.pin);
 await owner('approve',{id:state.pending[0].id,allow:true});
 const {data:{token}}=await peer('check',{ticket:p.data.ticket});
 const mobile=(await peer('state',{},token)).data;
 assert.equal(mobile.me,state.pending[0].id);assert.equal(mobile.desk,undefined);
 assert.equal((await peer('desk',{op:'wait'},token)).status,403);
 await owner('forget',{id:state.pending[0].id});
 assert.equal((await peer('state',{},token)).status,401);
});

test('one-shot app rules are validated and run only on a new activation',async t=>{
 let front='chrome',count=0;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-event-'));
 const instance=await start({port:0,dir,bridge:async (cmd)=>{if(cmd==='key')count++;return {app:front}}});
 t.after(()=>{instance.stop();fs.rmSync(dir,{recursive:true,force:true})});
 const add=cmd=>fetch(instance.url+'/timer',{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+instance.admin},body:JSON.stringify({cmd,trigger:'Chrome.exe',minutes:15})});
 assert.equal((await add('lock')).status,400);
 assert.equal((await add('play')).status,200);
 const wait=()=>new Promise(r=>setTimeout(r,1950));
 await wait();assert.equal(count,0);
 front='editor';await wait();front='chrome';await wait();assert.equal(count,1);
});

test('large QuickSend, exact bytes, pending visibility and chunk ownership',async t=>{
 const {req,join,app}=await fixture(t);
 const p=await join('Sender');
 const block=Buffer.alloc(4*2**20,37),total=33*block.length,expected=createHash('sha256');
 let f;
 for(let i=0;i<33;i++){
  block.writeUInt32LE(i);expected.update(block);
  const route=i?'upload?id='+f.id+'&offset='+i*block.length:'upload?name=large.bin&to=pc&total='+total;
  if(i===1){
   assert.equal((await req('state')).files.length,0);
   await req(route,app.admin,Buffer.from('x'),409);
   await req('upload?id='+f.id+'&offset=1',p.token,Buffer.from('x'),409);
  }
  f=await req(route,p.token,block);
 }
 assert.equal(f.bytes,total);
 const response=await fetch(app.url+'/file',{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+app.admin},body:JSON.stringify({id:f.id})});
 const digest=createHash('sha256');
 for await(const bytes of readFile(response.body,total))digest.update(bytes);
 assert.equal(digest.digest('hex'),expected.digest('hex'));
 const empty=await req('upload?name=empty&to=pc',p.token,Buffer.alloc(0));
 assert.equal(empty.bytes,0);
 const pending=await req('upload?name=cancel&to=pc&total=100',p.token,Buffer.from('abc'));
 await req('cancel',p.token,{id:pending.id});
 assert.equal(fs.readdirSync(app.local).some(n=>n.endsWith('.part')),false);
});
test('streaming Vault authenticates blocks and length, reads earlier files',async()=>{
 const pass='helicopter test phrase',data=Buffer.alloc(33*2**20+3,8);
 const pieces=await Array.fromAsync(encryptFile(new Blob([data]),pass));
 const blob=new Blob(pieces);
 assert.equal(blob.size,sealedSize(data.length));
 const digest=createHash('sha256');
 for await(const bytes of readFile(blob.stream(),blob.size,pass))digest.update(bytes);
 assert.equal(digest.digest('hex'),createHash('sha256').update(data).digest('hex'));
 const decode=b=>Array.fromAsync(readFile(b.stream(),b.size,pass));
 await assert.rejects(decode(blob.slice(0,-1)));
 [pieces[1],pieces[2]]=[pieces[2],pieces[1]];
 await assert.rejects(decode(new Blob(pieces)));
 assert.deepEqual(Buffer.from((await decode(await seal(data.subarray(0,2),pass)))[0]),data.subarray(0,2));
});
test('paired keyboard, task manager and video links use bounded commands',async t=>{
 const {req,calls,join}=await fixture(t);
 const p=await join('Phone');
 const action=(b,status)=>req('action',p.token,b,status);
 await action({cmd:'text',text:'සිංහල ABC'});assert.equal(calls.at(-1).p.text,'සිංහල ABC');
 await action({cmd:'text',text:'a\nb'},400);
 await action({cmd:'text',text:'a'.repeat(1025)},400);
 await action({cmd:'window',op:'kill',handle:2,pid:3},400);
 await action({cmd:'window',op:'close',handle:-1,pid:3},400);
 for(const op of ['minimize','restore','close'])await action({cmd:'window',op,handle:2,pid:3});
 for(const cmd of ['tasks','trim'])await action({cmd});
 await action({cmd:'link',url:'https://youtu.be/example?t=81s'});
 assert.equal(calls.at(-1).p.url,'https://youtu.be/example?t=81s');
 await action({cmd:'link',url:'javascript:alert(1)'},400);
});

import {GB,Lanes,send} from './web/turbo.js';
const checksum=data=>createHash('sha256').update(data).digest('hex');
async function blockRequest(app,key,id,index,data,sha=data&&checksum(data)){
 return fetch(app.url+'/turbo/'+(data?'put':'get')+'?id='+id+'&index='+index,{
  method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+key,...(data?{'X-Digest':sha}:{})},body:data
 });
}
test('Turbo switches at 1 GB, scales up and backs off',async t=>{
 const {app,req}=await fixture(t);
 for(const bytes of [0,GB-1,GB]){
  const v=await req('turbo/start',app.admin,{bytes,name:'data',to:['pc']});
  assert.equal(v.block,bytes===GB?16*2**20:4*2**20);
  await req('turbo/discard',app.admin,{id:v.id});
 }
 await req('turbo/start',app.admin,{bytes:Number.MAX_SAFE_INTEGER,name:'huge',to:['pc']},507);
 const lanes=new Lanes();
 assert.equal(lanes.width,1);lanes.sample(100);assert.equal(lanes.width,2);
 lanes.sample(150);assert.equal(lanes.width,4);lanes.sample(120);assert.equal(lanes.width,2);
});
test('out-of-order blocks are authenticated, checked and committed exactly once',async t=>{
 const {app,req,join}=await fixture(t);
 const a=await join('A'),b=await join('B');
 const {id,block}=await req('turbo/start',a.token,{bytes:4194307,name:'test.bin',to:['pc']});
 const head=Buffer.alloc(block,14),tail=Buffer.from([2,4,6]);
 const put=(i,data,key=a.token,sha)=>blockRequest(app,key,id,i,data,sha).then(r=>r.status);
 assert.equal(await put(1,tail,b.token),404);
 assert.equal(await put(1,tail,a.token,'0'.repeat(64)),422);
 assert.equal(await put(1,tail),200);
 assert.equal(await put(1,tail),200);
 assert.equal(await put(1,Buffer.alloc(3)),409);
 await req('turbo/finish',a.token,{id},409);
 assert.equal(await put(0,head),200);
 for(let n=0;n<2;n++)await req('turbo/finish',a.token,{id});
 assert.equal((await req('state')).files.length,1);
 assert.equal((await blockRequest(app,b.token,id,0)).status,404);
 const r=await blockRequest(app,app.admin,id,1);
 assert.equal(r.headers.get('x-digest'),checksum(tail));
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),tail);
 await req('turbo/received',app.admin,{id});
 assert.deepEqual((await req('state')).files[0].received,['pc']);
});
test('exactly 1 GB resumes verified blocks after host restart and re-pair',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-resume-'));
 let app=await start({port:0,dir});
 const original=globalThis.fetch;
 t.after(()=>{globalThis.fetch=original;app.stop();fs.rmSync(dir,{recursive:true,force:true})});
 let sent=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('/turbo/put')){sent+=options.body.byteLength;url=app.url+url}
  return original(url,options);
 };
 const api=key=>async(route,b={})=>{
  const r=await fetch(app.url+'/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+key},body:JSON.stringify(b)});
  const result=await r.json();assert.equal(r.status,200,route+' '+JSON.stringify(result));return result;
 };
 async function pair(){
  const host=api(app.admin);
  const {ticket}=await host('pair',{code:(await host('invite')).url.split('join=')[1],device:'12345678-1234-1234-1234-123456789012'});
  const {id}=(await host('state')).pending[0];
  await host('approve',{id,allow:true});
  return (await host('check',{ticket})).token;
 }
 const old=await pair();
 const block=16*2**20,expected=createHash('sha256');
 const file={name:'One GB.bin',size:GB,lastModified:234,
  slice(start,end){return {async arrayBuffer(){return Buffer.alloc(Math.min(GB,end)-start,start/block+1)}}}};
 const cut=new AbortController();
 await assert.rejects(send(file,['pc'],api(old),old,cut.signal,p=>{if(p.bytes>=block*3)cut.abort()}));
 const completed=sent;
 assert.ok(completed>=3*block&&completed<GB);
 assert.equal((await api(old)('state')).files.length,0);
 app.stop();app=await start({port:0,dir});
 const token=await pair();
 assert.notEqual(token,old);
 assert.equal((await api(token)('state')).partial[0].bytes,completed);
 await assert.rejects(send({...file,slice:()=>({arrayBuffer:async()=>Buffer.from('changed')})},['pc'],api(token),token,new AbortController().signal,()=>{}),/File changed/);
 await send(file,['pc'],api(token),token,new AbortController().signal,()=>{});
 assert.equal(sent,GB);
 const state=await api(token)('state');
 assert.equal(state.partial.length,0);assert.equal(state.files.length,1);
 const ref={id:state.files[0].id};
 const info=await api(token)('turbo/info',ref);
 assert.equal(info.bytes,GB);
 const actual=createHash('sha256');
 for(let i=0;i*block<GB;i++){
  const r=await blockRequest(app,token,ref.id,i);
  const data=Buffer.from(await r.arrayBuffer());
  assert.equal(checksum(data),r.headers.get('x-digest'));
  expected.update(await file.slice(i*block,(i+1)*block).arrayBuffer());
  actual.update(data);
 }
 assert.equal(actual.digest('hex'),expected.digest('hex'));
 t.diagnostic('Recovered '+completed+' bytes, sent '+(sent-completed)+' after restart.');
});

test('Desk Link keeps the last pointer sample before each click, drag and release',async()=>{
 const {motionWriter}=await import('./windows/desk.mjs');
 const sent=[],send=motionWriter(v=>sent.push(v));
 for(let i=0;i<4000;i++)send('p '+i+' 1');
 send('b 1 1');send('p 4 3');send('p 0 2');send('drag 15 14');send('drag 20 5');
 send('land');send('b 1 0');send('p 9 9');
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(sent,['p 3999 1','b 1 1','p 0 2','drag 20 5','land','b 1 0','p 9 9']);
 send('p 23 12');send.discard();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sent.at(-1),'p 9 9');
});

test('Desk Link maps all four edges between unequal screens without controlling input',
 {skip:!fs.existsSync('build/Desk.exe')},async()=>{
 const {execFileSync}=await import('node:child_process');
 // Allow for first launch of the newly extracted Windows executable.
 execFileSync(path.resolve('build/Desk.exe'),['geometry'],{windowsHide:true,timeout:20000});
});

test('Desk Link isolates two hosts, checks both approvals, routes input one way and releases on disconnect',
 {skip:!fs.existsSync('build/Bridge.exe')},async t=>{
 const {PassThrough}=await import('node:stream');
 const {EventEmitter}=await import('node:events');
 const helpers=[];
 function deskLaunch(args){
  const helper=Object.assign(new EventEmitter(),{args,stdout:new PassThrough(),stdin:new PassThrough(),messages:''});
  helper.stdin.on('data',chunk=>helper.messages+=chunk.toString());
  helper.folder=fs.mkdtempSync(path.join(os.tmpdir(),'omni-preview-'));
  t.after(()=>fs.rmSync(helper.folder,{recursive:true,force:true}));
  const fixturePath=Buffer.from(helper.folder).toString('base64');
  helpers.push(helper);setImmediate(()=>helper.stdout.write('folder '+fixturePath+'\nready 1920 1080\n'));return helper;
 }
 let secondIP='127.0.0.1';
 async function instance(deskPort){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-desk-'));
  const app=await start({live:true,port:0,lanPort:0,dir,loopbackTest:true,deskLaunch,deskPort,testAddress:deskPort?undefined:()=>secondIP});
  t.after(()=>{app.stop();fs.rmSync(dir,{recursive:true,force:true})});
  const post=async(route,b={},status=200)=>{
   const r=await fetch(app.url+'/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+app.admin},body:JSON.stringify(b)});
   const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;
  };
  return {port:app.lanPort,desk:(b,code)=>post('desk',b,code),state:async()=>(await post('state')).desk};
 }
 async function until(fn){
  for(let i=0;i<150;i++){
   const result=await fn();if(result)return result;
   await new Promise(r=>setTimeout(r,20));
  }
  assert.fail('Desk Link timed out');
 }
 const secondary=await instance(),main=await instance(secondary.port);
 await main.desk({op:'hideBar'},409);
 const conn={op:'connect',host:'127.0.0.1',side:'above',follow:true,key:'F9',mods:'6'};
 await main.desk({...conn,host:'8.8.8.8'},409);
 await main.desk({...conn,key:'F11'},409);
 await main.desk({...conn,side:'unknown'},409);
 await secondary.desk({op:'wait'});await main.desk(conn);
 await until(async()=>(await main.state()).phase==='compare');
 const one=await main.state(),two=await secondary.state();
 assert.match(one.code,/^\d{6}$/);assert.equal(one.code,two.code);
 await secondary.desk({op:'confirm',code:'invalid'},409);
 await main.desk({op:'confirm',code:one.code,files:true,text:true});assert.equal(helpers.length,0);
 await secondary.desk({op:'confirm',code:two.code,files:true,text:true});
 await until(async()=>(await main.state()).phase==='active'&&(await secondary.state()).phase==='active');
 const a=helpers.find(h=>h.args[0]==='main'),b=helpers.find(h=>h.args[0]==='second');
 assert.deepEqual(a.args,['main','above','6','F9','1']);
 a.stdout.write('bar 0 1\n');b.stdout.write('bar 0 0\n');
 await until(async()=>(await main.state()).barShortcut===true&&(await secondary.state()).barShortcut===false);
 await secondary.desk({op:'hideBar'});
 await until(()=>b.messages.includes('bar 1\n'));
 b.stdout.write('bar 1 0\n');
 await until(async()=>(await secondary.state()).barHidden);
 assert.equal((await main.state()).barHidden,false);
 assert.ok(!a.messages.includes('bar '));
 await secondary.desk({op:'showBar'});
 await until(()=>b.messages.includes('bar 0\n'));
 b.stdout.write('bar 0 0\n');a.stdout.write('bar 1 1\n');
 await until(async()=>(await main.state()).barHidden&&!(await secondary.state()).barHidden);
 assert.ok(!b.messages.includes('bar 1 1'));
 a.stdout.write('status 1 1\np 101 50\nb 1 1\nb 1 0\nw -120\nk 65 0 1\nk 65 0 0\nkeys\nmouse\n');
 await until(()=>b.messages.includes('keys\nmouse\n'));
 assert.ok(b.messages.includes('p 101 50\nb 1 1\nb 1 0\nw -120\nk 65 0 1\nk 65 0 0\n'));
 assert.equal((await secondary.state()).keyboard,true);
 assert.match(a.messages,/go 1920 1080 above 1 1/);
 assert.match(b.messages,/go 1920 1080 below 1 1/);
 assert.ok((await secondary.state()).text&&(await main.state()).files);
 const encode=s=>Buffer.from(s).toString('base64');
 const clip='clip '+encode('ආයුබෝවන්! 📎\r\nSecond line');
 a.stdout.write(clip+'\n');
 await until(()=>b.messages.includes(clip+'\n'));
 const reply='clip '+encode('text back');
 b.stdout.write(reply+'\n');
 await until(()=>a.messages.includes(reply+'\n'));
 assert.ok(!JSON.stringify(await secondary.state()).includes(clip));
 const source=path.join(a.folder,'ඡායා.bin'),empty=path.join(a.folder,'empty.txt');
 const payload=Buffer.alloc(2*1024*1024+17);
 for(let i=0;i<payload.length;i++)payload[i]=i%251;
 fs.writeFileSync(source,payload);fs.writeFileSync(empty,'');
 fs.writeFileSync(path.join(b.folder,'ඡායා.bin'),'keep');
 a.stdout.write('drag 15 19\ndrag 200 250\ndrop '+encode(source+'\0'+empty)+'\n');
 await until(()=>b.messages.includes('land\n'));
 assert.deepEqual(fs.readdirSync(b.folder),['ඡායා.bin']);
 b.stdout.write('accept\n');
 await until(()=>b.messages.includes('progress Saved\n'));
 assert.deepEqual(fs.readFileSync(source),payload);
 assert.deepEqual(fs.readFileSync(path.join(b.folder,'ඡායා (1).bin')),payload);
 assert.equal(fs.readFileSync(path.join(b.folder,'ඡායා.bin'),'utf8'),'keep');
 assert.equal(fs.statSync(path.join(b.folder,'empty.txt')).size,0);
 assert.equal(fs.readdirSync(b.folder).length,3);
 const back=path.join(b.folder,'reply.txt');
 fs.writeFileSync(back,'From second PC');
 b.stdout.write('drag 40 32\ndrop '+encode(back)+'\n');
 await until(()=>a.messages.includes('land\n'));
 a.stdout.write('declined\n');
 await until(()=>b.messages.includes('progress Cancelled\n'));
 assert.equal(fs.readdirSync(a.folder).length,2);
 b.stdout.write('drag 40 32\ndrop '+encode(back)+'\n');
 await until(()=>a.messages.split('land\n').length===3);
 a.stdout.write('accept\n');
 await until(()=>a.messages.includes('progress Saved\n'));
 assert.equal(fs.readFileSync(path.join(a.folder,'reply.txt'),'utf8'),'From second PC');
 b.stdout.write('k 66 0 1\n');
 await secondary.desk({op:'stop'});
 await until(async()=>(await main.state()).phase==='idle');
 assert.ok(a.messages.endsWith('quit\n')&&b.messages.endsWith('quit\n'));
 assert.ok(!a.messages.includes('k 66'));
 await secondary.desk({op:'wait'});await main.desk(conn);
 await until(async()=>(await main.state()).phase==='compare');
 const code=(await main.state()).code;
 await main.desk({op:'confirm',code,files:true,text:true});
 await secondary.desk({op:'confirm',code});
 await until(async()=>(await main.state()).phase==='active');
 assert.equal((await main.state()).text,false);
 assert.equal((await secondary.state()).files,false);
 secondIP=undefined;
 await until(async()=>(await secondary.state()).phase==='idle'&&(await main.state()).phase==='idle');
 assert.match((await secondary.state()).reason,/Network changed/);
 assert.equal((await secondary.state()).available,false);
});

test('Desk Link rejects remote paths, disabled sharing and damaged files',async t=>{
 const {sharing}=await import('./windows/share.mjs');
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'omni-drop-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const sent=[],options={folder,send:l=>sent.push(l),native:()=>{},report:()=>{},fail:assert.fail};
 const disabled=sharing(options);
 for(const msg of ['clip YQ==','drag 1 2','drop YQ==']){
  assert.equal(disabled.fromHelper(msg),false);assert.equal(disabled.fromPeer(msg),false);
 }
 assert.deepEqual(sent,[]);
 const enc=s=>Buffer.from(s).toString('base64');
 for(const name of ['../other','C:\\outside.txt','Desktop.ini','NUL.txt','file:stream','bad.txt']){
  let failed;
  const fail=new Promise(resolve=>failed=resolve);
  const link=sharing({...options,files:true,text:true,fail:failed});
  assert.equal(link.fromPeer('drop '+enc(path.resolve('test.mjs'))),false);
  assert.equal(link.fromPeer('clip '+enc('A'.repeat(1048577))),false);
  assert.equal(link.fromPeer('land'),false);
  assert.ok(link.fromPeer('drag 51 70')&&link.fromPeer('land')&&link.fromHelper('accept'));
  assert.ok(link.fromPeer('offer 1 '+enc(name)));
  if(name==='bad.txt'){
   link.fromPeer('data YQ==');link.fromPeer('commit '+'0'.repeat(64));
  }
  assert.match(await fail,/stopped/);await link.abort();
  assert.deepEqual(fs.readdirSync(folder),[]);
 }
});

test('Desk Link shows per-session choices only on Windows and text sharing starts off',async t=>{
 const save=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{}});
 t.after(()=>{
  delete globalThis.document;
  if(save)Object.defineProperty(globalThis,'localStorage',save);else delete globalThis.localStorage;
 });
 const {renderDesk,deskAction,deskEdit}=await import('./web/desk.js');
 const desk={phase:'compare',peer:'192.168.0.2',code:'123456',role:'second',available:true};
 const render=(owner=true)=>renderDesk({owner,desk},(k,v)=>v,String);
 assert.equal(render(false),'');
 assert.match(render(),/id="deskfiles" checked/);
 assert.match(render(),/id="desktext">/);
 globalThis.document={getElementById:id=>({checked:id==='desktext'})};
 const result=await deskAction('confirm',desk.code,(_,body)=>body);
 assert.deepEqual(result,{op:'confirm',code:desk.code,text:true,files:false});
 Object.assign(desk,{phase:'active',files:true,text:true,transfer:'Saved'});
 assert.match(render(),/blue edge/);assert.match(render(),/Ctrl \+ V/);
 assert.match(render(),/Saved/);
 assert.match(render(),/Hide bar/);assert.doesNotMatch(render(),/Ctrl \+ Alt \+ H/);
 Object.assign(desk,{barHidden:true,barShortcut:true});
 assert.match(render(),/Show bar/);assert.match(render(),/Ctrl \+ Alt \+ H/);
 assert.match(render(),/Ctrl \+ Alt \+ F11/);
 Object.assign(desk,{phase:'idle',nearby:['192.168.1.7']});
 await deskAction('main');
 assert.match(render(),/value="192.168.1.7"/);
 deskEdit({id:'deskhost',value:'192.168.1.9'});
 assert.match(render(),/value="192.168.1.9"/);
});

const updateFixture=()=>{
 const bytes=Buffer.from('test release');
 const file={name:'OmniLink-Windows-x64.zip',state:'uploaded',size:bytes.length,
  digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),
  browser_download_url:'https://github.com/Heshan001/OmniLink/releases/download/v1.10.0/OmniLink-Windows-x64.zip'};
 const data={tag_name:'v1.10.0',draft:false,prerelease:false,assets:[file],body:'Test release'};
 return {data,file,bytes};
};
test('Windows updates accept only newer stable versions, the exact repository and a matching digest',async()=>{
 const {newer,parseRelease}=await import('./windows/update.mjs');
 const {data,file}=updateFixture();
 assert.ok(newer('1.10.0','1.9.9'));
 assert.equal(parseRelease(data,'1.10.0'),null);
 assert.equal(parseRelease(data,'2.0.0'),null);
 assert.equal(parseRelease(data,'1.9.0').version,'1.10.0');
 for(const change of [{prerelease:true},{draft:true},{tag_name:'v1.10.0-rc1'},{assets:[]},
     {assets:[{...file,digest:null}]},{assets:[{...file,browser_download_url:'https://example.org/app.zip'}]}])
  assert.throws(()=>parseRelease({...data,...change},'1.9.0'));
});
test('Windows updates stage only after consent, block busy sessions and preserve the working installation',async t=>{
 const {updater}=await import('./windows/update.mjs');
 const {data,bytes}=updateFixture();
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'omni-update-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'server.mjs'),'original');
 let busy=true,attempt=0,slot,unpacked=0;
 const u=updater({root,base:root,current:'1.9.0',busy:()=>busy,restart:id=>slot=id,
  fetcher:async url=>{
   if(url.startsWith('https://api.github.com/'))return Response.json(data);
   attempt++;
   if(attempt===1)return new Response(null,{status:302,headers:{location:'https://example.org/download'}});
   return new Response(attempt===2?Buffer.alloc(bytes.length):bytes);
  },
  unpack:async(_,zip,folder)=>{
   assert.deepEqual(fs.readFileSync(zip),bytes);
   fs.writeFileSync(path.join(folder,'server.mjs'),'candidate');
   if(++unpacked===1)busy=true;
  }});
 const install={op:'install',version:'1.10.0'};
 const wait=async phase=>{
  for(let i=0;i<250&&u.status().phase!==phase;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(u.status().phase,phase,u.status().problem);
 };
 await assert.rejects(u.control(install));
 assert.equal((await u.control({op:'check'})).phase,'available');
 assert.equal(attempt,0);
 await assert.rejects(u.control(install),/disconnect/);
 busy=false;
 await assert.rejects(u.control({...install,version:'2.0.0'}));
 for(const reason of [/location/,/Verification/,/disconnect/]){
  await u.control(install);await wait('error');
  assert.match(u.status().problem,reason);
  assert.equal(slot,undefined);assert.deepEqual(fs.readdirSync(path.join(root,'.omnilink')),[]);
  await u.control({op:'check'});
 }
 busy=false;
 await u.control(install);await wait('restarting');
 assert.match(slot,/^[a-f0-9]{32}$/);
 assert.equal(fs.readFileSync(path.join(root,'.omnilink',slot,'server.mjs'),'utf8'),'candidate');
 assert.equal(fs.readFileSync(path.join(root,'server.mjs'),'utf8'),'original');
 assert.equal(unpacked,2);
});
test('Windows package extraction checks ZIP structure, hash and app version without running the candidate',
 {skip:!fs.existsSync('build/Stage.exe')},async t=>{
 const {extract}=await import('./windows/update.mjs');
 const {execFileSync}=await import('node:child_process');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'omni-stage-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=path.join(root,'src'),zip=path.join(root,'release.zip');
 for(const item of ['OmniLink.exe','server.mjs','web/index.html','web/app.js','runtime/node.exe',
          'build/Stage.exe','build/Desk.exe','build/Bridge.exe','windows/update.mjs']){
  const f=path.join(source,item);
  fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'fixture');
 }
 fs.writeFileSync(path.join(source,'package.json'),JSON.stringify({name:'omnilink-local',version:'2.0.0'}));
 execFileSync('tar.exe',['-a','-cf',zip,'-C',source,'.'],{windowsHide:true});
 const sha=createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
 const run=(hash,version)=>extract(path.resolve('build/Stage.exe'),zip,fs.mkdtempSync(path.join(root,'out-')),{sha:hash,version});
 await assert.rejects(run('0'.repeat(64),'2.0.0'));
 await assert.rejects(run(sha,'3.0.0'),/version/);
 await run(sha,'2.0.0');
});

test('LAN rebinding recovers from offline startup, invalidates stale QR codes and moves the TLS listener',
 {skip:!fs.existsSync('build/Bridge.exe')},async t=>{
 const {default:tls}=await import('node:tls');
 const {once}=await import('node:events');
 const {X509Certificate}=await import('node:crypto');
 let address;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-net-'));
 const app=await start({live:true,bridge:async()=>({}),port:0,lanPort:0,dir,loopbackTest:true,testAddress:()=>address});
 t.after(()=>{app.stop();fs.rmSync(dir,{recursive:true,force:true})});
 async function post(route='state',fields={},status=200){
  const r=await fetch(app.url+'/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+app.admin},body:JSON.stringify(fields)});
  const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;
 }
 async function wait(ip){
  for(let i=0;i<250;i++){
   const state=await post();
   if(ip?state.ip===ip:!state.desk.available)return state;
   await new Promise(r=>setTimeout(r,80));
  }
  assert.fail('Network switch timed out');
 }
 async function inspect(ip,port,fp){
  const socket=tls.connect({host:ip,port:+port,rejectUnauthorized:false});
  try{
   await once(socket,'secureConnect');
   const cert=new X509Certificate(socket.getPeerCertificate().raw);
   assert.equal(cert.checkIP(ip),ip);
   assert.equal(cert.fingerprint256.replaceAll(':','').toLowerCase(),fp);
  }finally{socket.destroy()}
 }
 assert.equal((await post()).desk.available,false);
 await post('invite',{},409);
 address='127.0.0.1';const first=await wait(address);
 const old=new URL((await post('invite')).url).pathname.slice(1).split('/');
 await inspect(...old);
 await post('desk',{op:'wait'});
 address='127.0.0.2';const second=await wait(address);
 assert.ok(second.epoch>first.epoch);
 assert.equal(second.desk.phase,'waiting');
 await assert.rejects(inspect(...old),{code:'ECONNREFUSED'});
 await post('pair',{code:old[3],name:'Old phone'},403);
 const fresh=new URL((await post('invite')).url).pathname.slice(1).split('/');
 assert.equal(fresh[0],address);assert.equal(fresh[1],old[1]);assert.notEqual(fresh[2],old[2]);
 await inspect(...fresh);
 await post('pair',{code:fresh[3],name:'New phone'});
 assert.equal((await post()).pending.length,1);
 address=undefined;const offline=await wait();
 assert.equal(offline.pending.length,0);
 await post('desk',{op:'stop'});
 address='127.0.0.1';assert.equal((await wait(address)).desk.phase,'idle');
});
test('Desk Link discovery only advertises while waiting and filters local, foreign and malformed datagrams',async()=>{
 const {deskDiscovery,localNetwork}=await import('./windows/network.mjs');
 const {EventEmitter}=await import('node:events');
 const ip=address=>({family:'IPv4',address,netmask:'255.255.255.0'});
 const network=localNetwork({vEthernet:[ip('172.19.0.1')],wifi:[ip('192.168.1.4')]});
 assert.equal(network.address,'192.168.1.4');
 assert.equal(localNetwork({wifi:[ip('8.8.8.8')]}),undefined);
 let socket,sent;
 const d=deskDiscovery(()=>socket=Object.assign(new EventEmitter(),{
  bind(p,a,cb){cb()},setMulticastInterface(){},setMulticastTTL(n){assert.equal(n,1)},addMembership(){},
  send(bytes){sent=bytes},close(){this.closed=true}
 }));
 d.update(network,'idle');assert.equal(socket,undefined);
 d.update(network,'waiting');assert.equal(sent.toString(),'OmniLink/1 desk-waiting');
 d.update(network,'active');assert.equal(socket.closed,true);
 d.look();d.update(network,'idle');
 for(const address of ['192.168.1.4','10.0.0.4','192.168.1.8'])socket.emit('message',sent,{address});
 socket.emit('message',Buffer.from('anything else'),{address:'192.168.1.9'});
 assert.deepEqual(d.nearby(),['192.168.1.8']);
 d.stop();assert.deepEqual(d.nearby(),[]);
});
import {keys as nearbyKeys,receive as nearbyReceive,transmit} from './windows/nearby.mjs';

test('Nearby sends concurrently to two PCs, requires approval, and checks the selected identity',async t=>{
 const net=await import('node:net');
 const data=Buffer.alloc(1024*1024+123,7);
 const file={bytes:data.length,name:'hello 🌍.txt'};
 async function deliver(allow,wrong=false){
  const identity=nearbyKeys(),received=[];
  const server=net.createServer();
  t.after(()=>server.close());
  let offered=false,saved=false;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const result=new Promise(resolve=>server.once('connection',s=>nearbyReceive(s,identity,async info=>{
   assert.deepEqual(info,{...file,sender:'Mint-Fox-123456'});offered=true;return allow;
  },async(info,parts)=>{
   saved=true;
   for await(const part of parts)received.push(part);
  }).then(()=>resolve(true),()=>resolve(false))));
  const send=transmit({ip:'127.0.0.1',port:server.address().port,tag:wrong?'0'.repeat(32):identity.tag},'Mint-Fox-123456',file,[data]);
  if(allow&&!wrong)await send;
  else await assert.rejects(send);
  assert.equal(await result,allow&&!wrong);
  assert.equal(offered,!wrong);
  assert.equal(saved,allow&&!wrong);
  if(saved)assert.deepEqual(Buffer.concat(received),data);
 }
 await Promise.all([deliver(true),deliver(true),deliver(false),deliver(true,true)]);
});
test('Nearby consent and browsing belong only to the PC owner',async t=>{
 const {req,app,join}=await fixture(t);
 const {token}=await join('Guest');
 const {near}=await req('state');
 assert.match(near.alias,/^[A-Za-z]+-[A-Za-z]+-[A-F0-9]{6}$/);
 assert.equal((await req('state',token)).near,undefined);
 await req('near/reply',token,{allow:true},403);
 await req('near/send?tag=fake&name=test',token,Buffer.from('xx'),403);
 await req('near/send?tag=fake&name=test',app.admin,Buffer.from('xx'),409);
});
test('Nearby DNS-SD finds a PC, rejects other subnets and removes goodbye records',async t=>{
 const {discovery}=await import('./windows/nearby.mjs');
 const {EventEmitter}=await import('node:events');
 const wire=[],listeners=[];
 function device(ip,alias){
  const sock=new EventEmitter(),peers=new Map();
  Object.assign(sock,{bind:(port,cb)=>cb(),setMulticastInterface(){},setMulticastTTL(){},addMembership(){},close(){},
   send:(packet,port)=>wire.push({packet,port,address:ip})});
  listeners.push(sock);
  const stop=discovery({address:ip,netmask:'255.255.255.0'},alias+'-W-'+nearbyKeys().tag,45432,peers,()=>sock);
  t.after(stop);return {peers,stop};
 }
 const first=device('192.168.8.3','Mint-Owl-33EEFF');
 const second=device('192.168.8.4','Sky-Otter-14BB01');
 device('192.168.9.6','Gold-Lynx-010204');
 function dispatch(){for(const msg of wire.splice(0))for(const listener of listeners)listener.emit('message',msg.packet,msg)}
 dispatch();
 assert.deepEqual([...first.peers.values()].map(d=>d.name),['Sky-Otter-14BB01']);
 assert.equal([...second.peers.values()][0].ip,'192.168.8.3');
 second.stop();dispatch();assert.equal(first.peers.size,0);
});
import {safeName,saveIncoming} from './windows/inbox.mjs';
test('Accepted files appear once in Downloads, preserve old files and remove incomplete parts',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-save-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file={name:'report.txt',bytes:4};
 fs.writeFileSync(path.join(dir,file.name),'keep');
 const save=data=>saveIncoming(dir,file,[Buffer.from(data)],()=>{});
 const names=await Promise.all([save('test'),save('data')]);
 assert.deepEqual(names.slice().sort(),['report (1).txt','report (2).txt']);
 assert.equal(fs.readFileSync(path.join(dir,file.name),'utf8'),'keep');
 assert.equal(fs.readFileSync(path.join(dir,names[1]),'utf8'),'data');
 await assert.rejects(save('bad'));
 assert.equal(fs.readdirSync(dir).length,3);
 assert.equal(safeName('CON.txt'),'_CON.txt');
 assert.doesNotMatch(safeName('../a:b'),/[/:]/);
 assert.equal(await saveIncoming(dir,{name:'empty',bytes:0},[],()=>{}),'empty');
});
test('Paired phone must wait before upload and finish only after automatic save',async t=>{
 const {app,req,join}=await fixture(t,true);
 const {token}=await join('iPhone');
 await req('state',token,{alias:'Mint-Fox-012345'});
 const inbox=path.join(app.local,'Downloads','OmniLink');
 const data=Buffer.from('abc'),name='picture.png';
 for(const allow of [false,true]){
  const pending=req('turbo/start',token,{name,bytes:3,to:['pc']},allow?200:409);
  let request;
  for(let i=0;i<40&&!request;i++){
   request=(await req('state')).near.requests[0];
   if(!request)await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(request.sender,'Mint-Fox-012345');assert.equal(request.bytes,3);assert.equal(request.name,name);
  assert.equal(fs.existsSync(inbox),false);
  assert.equal(fs.readdirSync(app.local).some(n=>n.endsWith('.incoming')),false);
  await req('near/reply',app.admin,{id:request.id,allow});
  const {id}=await pending;
  if(!allow)continue;
  const res=await fetch(app.url+'/turbo/put?id='+id+'&index=0',{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+token,'X-Digest':createHash('sha256').update(data).digest('hex')},body:data});
  assert.equal(res.status,200);
  await req('turbo/finish',token,{id});
  await req('turbo/finish',token,{id});
  assert.deepEqual(fs.readFileSync(path.join(inbox,name)),data);
  assert.deepEqual(fs.readdirSync(inbox),[name]);
  assert.equal((await req('state')).files[0].delivered,true);
  assert.equal(fs.existsSync(path.join(app.local,id)),false);
 }
});
import {presence} from './windows/presence.mjs';
test('OmniLink presence repairs one-way discovery between a phone, desktop and laptop without inventing rows',async t=>{
 const {EventEmitter}=await import('node:events');
 let now=1_000_000;
 const events=[],radios=new Map();
 const subnet='192.168.12.';
 function start(index,kind){
  const ip=subnet+index,peers=new Map(),id='Mint-Otter-ABC00'+index+'-'+kind+'-'+String(index).repeat(32);
  const udp=new EventEmitter();
  Object.assign(udp,{bind(port,cb){radios.set(ip,udp);cb()},setBroadcast(){},close(){radios.delete(ip)},
   send(data,port,target){events.push({data,port,target,from:ip})}});
  const service=presence([{address:ip,netmask:'255.255.255.0'}],id,47000+index,peers,()=>udp,()=>now);
  t.after(service.stop);
  return {peers,service,id,ip,udp};
 }
 const pc=start(1,'W'),laptop=start(2,'W'),phone=start(3,'I');
 // Suppress every broadcast. Only the laptop and phone know the first PC address.
 function dispatch(){
  let n=0;
  while(events.length){
   assert(++n<60,'announcement loop');
   const packet=events.shift();
   radios.get(packet.target)?.emit('message',packet.data,{address:packet.from,port:packet.port});
  }
 }
 laptop.service.ask(pc.ip);phone.service.ask(pc.ip);dispatch();
 for(const current of [pc,laptop,phone]){
  assert.equal(current.peers.size,2);
  assert(![...current.peers.values()].find(p=>p.ip===current.ip));
 }
 assert.deepEqual([...laptop.peers.values()].map(p=>p.kind).sort(),['Windows','iPhone']);
 phone.udp.emit('message',Buffer.from('OL2 H 192.168.12.99'),{address:pc.ip,port:43783});
 dispatch();
 assert.equal(phone.peers.size,2);
 phone.service.stop();dispatch();
 assert.equal(laptop.peers.size,1);
 now+=20000;pc.service.poll();
 assert.equal(pc.peers.size,0);
});
test('Live presence ignores malformed, self and unrelated networks and merges repeated records',async t=>{
 const {EventEmitter}=await import('node:events');
 const peers=new Map(),out=[];
 const socket=Object.assign(new EventEmitter(),{bind(p,f){f()},setBroadcast(){},close(){},send(data,port,target){out.push({data,port,target})}});
 const id='Mint-Otter-123456-W-'+'1'.repeat(32),other='Sky-Panda-654321-A-'+'2'.repeat(32);
 const s=presence([{address:'10.1.2.3',netmask:'255.255.255.0'},{address:'192.168.4.4',netmask:'255.255.255.0'}],id,42000,peers,()=>socket);
 t.after(s.stop);
 assert.deepEqual(out.map(p=>p.target),['10.1.2.255','192.168.4.255']);
 const tell=(msg,ip='192.168.4.20')=>socket.emit('message',Buffer.from(msg),{port:43783,address:ip});
 tell('OL2 Q '+other+' 40000','192.168.5.9');
 tell('OL2 Q '+other+' 80');tell('OL2 Q '+id+' 40000');
 tell('OL2 H 192.168.4.24');tell('OL2 Q not-an-id 5555');
 assert.equal(out.length,2);assert.equal(peers.size,0);
 tell('OL2 Q '+other+' 40000');tell('OL2 A '+other+' 40001');
 assert.equal(out.length,3);assert.equal(peers.size,1);
 assert.equal([...peers.values()][0].port,40001);
 assert.equal([...peers.values()][0].kind,'Android');
});
test('Nearby directory shares only current same-subnet Windows endpoints with a one-hop limit',async()=>{
 const {directory}=await import('./windows/nearby.mjs');
 const adapters=[{address:'192.168.1.4',netmask:'255.255.255.0'},{address:'10.0.0.2',netmask:'255.255.255.0'}];
 const remote='192.168.1.21',own='Laptop-W-'+'a'.repeat(32);
 const pc={ip:'192.168.1.3',kind:'Windows',tag:'b'.repeat(32),port:53056,expires:16000,name:'PrivateAlias'};
 // No directUntil here. The laptop has only received the desktop's DNS-SD announcement.
 const peers=[pc,{...pc,ip:remote},{...pc,ip:'192.168.1.5',kind:'Android'},
  {...pc,ip:'192.168.1.6',expires:10},{...pc,ip:'10.0.0.12'},{...pc,ip:'192.168.1.7',port:20},pc];
 assert.equal(directory(own,peers,adapters,remote,true,500),own+'\n192.168.1.3 53056 '+pc.tag);
 assert.equal(directory(own,peers,adapters,remote,false,500),own);
 assert.equal(directory(own,peers,adapters,'192.168.2.99',true,500),own);
 assert.equal(directory(own,peers,adapters,remote,true,16000),own);
 const many=Array.from({length:60},(_,i)=>({...pc,ip:'192.168.1.'+(i+25)}));
 assert.equal(directory(own,many,adapters,remote,true,500).split('\n').length,13);
});
test('Windows waits for the advertised iPhone identity and never offers a file to an unrelated endpoint',async t=>{
 const {returnLink}=await import('./windows/nearby.mjs');
 const {once}=await import('node:events');
 const net=await import('node:net');
 const pc=nearbyKeys(),phone=nearbyKeys();
 const server=net.createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.close());
 const accepted=once(server,'connection');
 const outbound=net.createConnection({host:'127.0.0.1',port:server.address().port});
 let approval=false;
 const check=assert.rejects(returnLink(outbound,pc,phone.tag,'Desktop-W-'+pc.tag,50000,()=>{approval=true},()=>{}));
 const [socket]=await accepted;
 const bytes=[];
 socket.on('data',data=>bytes.push(data));
 const closed=once(socket,'close');
 socket.write(nearbyKeys().key);
 await check;await closed;
 assert.equal(bytes.length,0);
 assert.equal(approval,false);
});
