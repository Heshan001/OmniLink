const utf=new TextEncoder();
async function derive(pass,salt){
 const base=await crypto.subtle.importKey('raw',utf.encode(pass),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(data,password){
 if(!globalThis.crypto?.subtle)throw Error('A secure connection is required for Vault.');
 if(password.length<12)throw Error('Use at least 12 characters.');
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const head=utf.encode('OMNILK01');
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:head},await derive(password,salt),data);
 return new Blob([head,salt,iv,bytes]);
}
export async function unseal(buffer,password){
 const a=new Uint8Array(buffer);
 if(new TextDecoder().decode(a.slice(0,8))!=='OMNILK01')throw Error('Invalid vault file.');
 try{return await crypto.subtle.decrypt({name:'AES-GCM',iv:a.slice(24,36),additionalData:a.slice(0,8)},await derive(password,a.slice(8,24)),a.slice(36))}
 catch{throw Error('Incorrect passphrase or damaged file.')}
}

// V2 binds each block to its position, key and the declared plaintext length.
const block=2**21;
export const sealedSize=size=>40+size+16*Math.max(1,Math.ceil(size/block));
function params(header,index){
 const iv=new Uint8Array(12);
 iv.set(header.subarray(24,32));new DataView(iv.buffer).setUint32(8,index);
 return {name:'AES-GCM',iv,additionalData:header};
}
export async function* encryptFile(file,pass){
 if(!globalThis.crypto?.subtle)throw Error('Vault needs a secure connection.');
 if(pass.length<12)throw Error('Use at least 12 characters.');
 const header=crypto.getRandomValues(new Uint8Array(40));
 header.set(utf.encode('OMNILK02'));
 new DataView(header.buffer).setFloat64(32,file.size);
 const key=await derive(pass,header.slice(8,24));
 yield header;
 for(let i=0;i<Math.max(1,file.size);i+=block){
  const plain=await file.slice(i,i+block).arrayBuffer();
  yield new Uint8Array(await crypto.subtle.encrypt(params(header,i/block),key,plain));
 }
}
export async function* readFile(stream,total,password){
 const reader=stream.getReader();
 let rest=new Uint8Array(),count=0;
 const damaged=()=>Error('Incorrect passphrase or damaged file.');
 async function take(n){
  const out=new Uint8Array(n);
  let pos=0;
  while(pos<n){
   if(!rest.length){
    const {done,value}=await reader.read();
    if(done)throw damaged();
    rest=value;
   }
   const len=Math.min(rest.length,n-pos);
   out.set(rest.subarray(0,len),pos);pos+=len;rest=rest.subarray(len);
  }
  count+=n;return out;
 }
 try{
  if(password===undefined){
   while(count<total)yield await take(Math.min(block,total-count));
  }else{
   const header=await take(40),version=new TextDecoder().decode(header.slice(0,8));
   if(version==='OMNILK01'&&total<=32*2**20+52){
    const legacy=new Uint8Array(total);legacy.set(header);legacy.set(await take(total-40),40);
    yield new Uint8Array(await unseal(legacy,password));
   }else{
    const size=new DataView(header.buffer).getFloat64(32);
    if(version!=='OMNILK02'||!Number.isSafeInteger(size)||size<0||sealedSize(size)!==total)throw damaged();
    const key=await derive(password,header.slice(8,24));
    for(let i=0;i<Math.max(size,1);i+=block){
     const bytes=await take(Math.min(block,size-i)+16);
     let plain;
     try{plain=await crypto.subtle.decrypt(params(header,i/block),key,bytes)}catch{throw damaged()}
     yield new Uint8Array(plain);
    }
   }
  }
  if(rest.length||!(await reader.read()).done)throw damaged();
 }finally{await reader.cancel().catch(()=>{})}
}
