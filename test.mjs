import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {start} from './server.mjs';
import {createHash} from 'node:crypto';
import {seal,unseal,encryptFile,readFile,sealedSize} from './web/vault.js';

async function fixture(t){
 const calls=[];
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omni-spec-'));
 const app=await start({port:0,dir,bridge:async(cmd,p)=>{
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
 await req('forget',app.admin,{id:p.id});
 await req('state',p.token,{},401);
});
test('multi-send, per-file access, queued data and removal',async t=>{
 const {req,join,app}=await fixture(t);
 const p=await join('A'),q=await join('B'),r=await join('C');
 const data=Buffer.from([5,1,0,205,44]);
 const f=await req('upload?name=..%2Fdata.bin&to='+q.id+'&to=pc',p.token,data);
 assert(!f.name.includes('/'));assert.equal(f.to.length,2);
 await req('file',r.token,{id:f.id},404);
 assert.deepEqual(await req('file',q.token,{id:f.id}),data);
 assert.deepEqual(await req('file',app.admin,{id:f.id}),data);
 await req('remove',q.token,{id:f.id},403);
 await req('remove',p.token,{id:f.id});
 await req('file',q.token,{id:f.id},404);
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
 assert.equal((await peer('state',{},token)).data.me,state.pending[0].id);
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
