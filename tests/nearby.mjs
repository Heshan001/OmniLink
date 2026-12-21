import {keys,receive,transmit,returnLink} from '../windows/nearby.mjs';
import fs from 'node:fs';
import net from 'node:net';
import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';
import assert from 'node:assert/strict';
const [op,ip,port,tag]=process.argv.slice(2);
if(op==='batch'){
 const names=['one.jpg','two.mp4','three.pdf'];
 const listeners=await Promise.all([0,1].map(async index=>{
  const pc=keys(),server=net.createServer();
  server.listen(0,ip);await once(server,'listening');
  return {index,pc,server};
 }));
 fs.writeFileSync('ready',listeners.map(({pc,server})=>server.address().port+' '+pc.tag).join(' '));
 await Promise.all(listeners.map(async({index,pc,server})=>{
  for(const name of names){
   const [socket]=await once(server,'connection');
   const accept=index!==0||name!=='two.mp4';
   let offered=false,saved=false;
   const result=receive(socket,pc,async meta=>{
    assert.equal(meta.name,name);offered=true;return accept;
   },async(meta,chunks)=>{
    const data=[];
    for await(const part of chunks)data.push(part);
    assert.deepEqual(Buffer.concat(data),fs.readFileSync(name));saved=true;
   });
   if(accept)await result;else await assert.rejects(result);
   assert(offered);assert.equal(saved,accept);
  }
  server.close();
 }));
 console.log('Two recipients, three ordered files each, one declined, five verified deliveries');
}else if(op==='return'){
 const pc=keys(),conn=net.createConnection({host:ip,port:Number(port)});
 let accepted=false;
 await returnLink(conn,pc,tag,'Desktop-W-'+pc.tag,60143,async meta=>{
  assert.equal(meta.sender,'Sky-Fox-ABC123');assert.equal(meta.name,'return.bin');
  assert(!fs.existsSync('output'));accepted=true;return true;
 },async(meta,chunks)=>{
  assert(accepted);await pipeline(chunks,fs.createWriteStream('output'));
 });
 assert(accepted);
}else if(op==='directory'){
 const laptop=keys(),pc=keys();
 const confirm=net.createServer(),seed=net.createServer();
 const fail=()=>{throw Error('Unexpected file request')};
 confirm.listen(0,ip);await once(confirm,'listening');
 seed.listen(0,ip);await once(seed,'listening');
 fs.writeFileSync('ready',seed.address().port+' '+laptop.tag);
 const [first]=await once(seed,'connection');seed.close();
 await receive(first,laptop,fail,fail,include=>{
  assert.equal(include,true);
  return 'Laptop-W-'+laptop.tag+'\n'+ip+' '+confirm.address().port+' '+pc.tag;
 });
 const [second]=await once(confirm,'connection');confirm.close();
 await receive(second,pc,fail,fail,include=>{
  assert.equal(include,false);return 'Desktop-W-'+pc.tag;
 });
}else if(op==='listen'){
 const identity=keys(),server=net.createServer();
 server.listen(0,ip);await once(server,'listening');
 fs.writeFileSync('ready',server.address().port+' '+identity.tag);
 const [socket]=await once(server,'connection');server.close();
 await receive(socket,identity,async meta=>{
  assert.equal(meta.sender,'Sky-Fox-ABC123');assert.equal(meta.name,'සිංහල 🌍.bin');return true;
 },async(meta,chunks)=>pipeline(chunks,fs.createWriteStream('output')));
}else{
 await transmit({ip,port:Number(port),tag},'Sky-Fox-ABC123',{name:'සිංහල 🌍.bin',bytes:fs.statSync('input').size},fs.createReadStream('input'));
}
