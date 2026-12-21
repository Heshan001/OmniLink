import {keys,receive,transmit} from '../windows/nearby.mjs';
import fs from 'node:fs';
import net from 'node:net';
import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';
import assert from 'node:assert/strict';
const [op,ip,port,tag]=process.argv.slice(2);
if(op==='listen'){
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
