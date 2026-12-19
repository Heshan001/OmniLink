import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';

const repo='Heshan001/OmniLink',asset='OmniLink-Windows-x64.zip';
const api='https://api.github.com/repos/'+repo+'/releases/latest';
const versionPattern=/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const limit=160*1024*1024;
function check(value,message){
 if(!value)throw Object.assign(new Error(message),{status:409});
}
export function newer(a,b){
 check(versionPattern.test(a)&&versionPattern.test(b),'Invalid release version.');
 const left=a.split('.').map(Number),right=b.split('.').map(Number);
 for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]>right[i];
 return false;
}
export function parseRelease(data,current){
 check(data?.draft===false&&data.prerelease===false&&typeof data.tag_name==='string'&&data.tag_name.startsWith('v'),
  'No stable Windows release was found.');
 const version=data.tag_name.slice(1);
 if(!newer(version,current))return null;
 const url='https://github.com/'+repo+'/releases/download/v'+version+'/'+asset;
 const file=data.assets?.find(f=>f.name===asset);
 check(file?.state==='uploaded'&&file.browser_download_url===url&&Number.isSafeInteger(file.size)&&
  file.size>0&&file.size<=limit&&/^sha256:[a-f0-9]{64}$/.test(file.digest),'The Windows release is missing or cannot be verified.');
 return {version,url,size:file.size,sha:file.digest.slice(7),notes:String(data.body||'').slice(0,700)};
}
async function request(url,signal,fetcher){
 for(let i=0;i<5;i++){
  const response=await fetcher(url,{redirect:'manual',signal,headers:{'User-Agent':'OmniLink-Windows',Accept:url===api?'application/vnd.github+json':'application/octet-stream'}});
  if(![301,302,303,307,308].includes(response.status))return response;
  await response.body?.cancel();
  const next=new URL(response.headers.get('location'),url);
  check(url!==api&&next.protocol==='https:'&&!next.port&&!next.username&&!next.password&&
    ['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(next.hostname),
    'Unexpected release download location.');
  url=next.href;
 }
 check(false,'Too many download redirects.');
}
export async function latest(current,fetcher=fetch){
 const response=await request(api,AbortSignal.timeout(15000),fetcher);
 check(response.status!==404,'No published Windows release found yet.');
 check(response.ok,response.status===403||response.status===429?'GitHub request limit reached. Try again later.':'GitHub is unavailable. Try again later.');
 return parseRelease(await response.json(),current);
}
export async function download(file,destination,progress,fetcher=fetch){
 const response=await request(file.url,AbortSignal.timeout(300000),fetcher);
 check(response.status===200&&response.body,'Windows download failed. Try again later.');
 const hash=createHash('sha256');
 let total=0;
 await pipeline(response.body,new Transform({transform(chunk,enc,done){
  total+=chunk.length;
  if(total>file.size)return done(Error('Invalid size'));
  hash.update(chunk);progress(total);done(null,chunk);
 }}),fs.createWriteStream(destination,{flags:'wx'}));
 check(total===file.size&&hash.digest('hex')===file.sha,'Verification failed. This update was not installed.');
}
const execute=promisify(execFile);
export async function extract(helper,zip,folder,file){
 await execute(helper,[zip,folder,file.sha,file.version],{windowsHide:true,timeout:120000});
 const pkg=JSON.parse(fs.readFileSync(path.join(folder,'package.json'),'utf8'));
 check(pkg.name==='omnilink-local'&&pkg.version===file.version,'The update version does not match the release.');
}
export function updater({root,base,current,busy,restart,fetcher=fetch,unpack=extract}){
 let offer,phase='idle',percent=0,problem='';
 function status(){
  const {version,notes,size}=offer||{};
  return {current,phase,version,notes,size,percent,problem};
 }
 async function install(file){
  const directory=path.join(root,'.omnilink');
  const slot=randomUUID().replaceAll('-','');
  const zip=path.join(directory,slot+'.zip'),folder=path.join(directory,slot);
  let created=false;
  try{
   fs.mkdirSync(directory,{recursive:true});
   check(!fs.lstatSync(directory).isSymbolicLink(),'Choose a regular writable installation folder.');
   const disk=fs.statfsSync(directory);
   check(disk.bavail*disk.bsize>file.size+256*1024**2,'Free up storage and try again.');
   await download(file,zip,n=>percent=Math.floor(100*n/file.size),fetcher);
   phase='verifying';
   fs.mkdirSync(folder);created=true;
   await unpack(path.join(base,'build','Stage.exe'),zip,folder,file);
   check(!busy(),'Finish transfers and disconnect Desk Link before updating.');
   phase='restarting';
   restart(slot);
  }catch(e){
   phase='error';problem=e.status===409?e.message:'Update failed. Check your connection, storage and folder permissions.';
   if(created)fs.rmSync(folder,{recursive:true,force:true,maxRetries:2});
  }finally{try{fs.unlinkSync(zip)}catch{}}
 }
 async function control(body){
  if(body.op==='status')return status();
  check(!['checking','downloading','verifying','restarting'].includes(phase),'An update is already in progress.');
  if(body.op==='check'){
   phase='checking';offer=null;problem='';percent=0;
   try{offer=await latest(current,fetcher);phase=offer?'available':'current'}
   catch(e){phase='error';problem=e.status===409?e.message:'Cannot reach GitHub. Check your internet connection.'}
  }else{
   check(body.op==='install'&&phase==='available'&&offer&&body.version===offer.version,'Check for updates again.');
   check(!busy(),'Finish transfers and disconnect Desk Link before updating.');
   phase='downloading';
   void install(offer).catch(()=>{phase='error';problem='Update cleanup failed. The previous version is still installed.'});
  }
  return status();
 }
 return {control,status};
}
