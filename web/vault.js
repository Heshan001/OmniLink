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
