export const GB=1_000_000_000;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');

// Probe larger batches only when the last step increased aggregate throughput.
export class Lanes {
 width=1;previous=0;probe=0;
 sample(rate){
  if(this.probe===0&&this.width<4){this.previous=rate;this.width*=2;this.probe=1}
  else if(this.probe===1&&rate<this.previous*1.04){this.width/=2;this.probe=2}
  else if(this.probe===1&&this.width<4){this.previous=rate;this.width*=2}
  else this.probe=this.probe>=10?0:this.probe+1;
 }
}

export async function send(file,to,api,token,signal,progress){
 const total=file.size,turbo=total>=GB;
 const {id,block,hashes}=await api('turbo/start',{name:file.name,bytes:total,stamp:String(file.lastModified),to});
 const lanes=new Lanes(),todo=[];
 let bytes=0,rate=0;
 const update=phase=>progress({name:file.name,total,bytes,rate,phase,lanes:lanes.width});
 const part=i=>file.slice(i*block,(i+1)*block).arrayBuffer();
 for(let i=0;i*block<total;i++){
  signal.throwIfAborted();
  if(!hashes[i]){todo.push(i);continue}
  const data=await part(i);
  if(await hash(data)!==hashes[i])throw Error('File changed. Select the original file or rename this copy.');
  bytes+=data.byteLength;update('Checking saved blocks');
 }
 update('Sending');
 async function put(i){
  const data=await part(i),digest=await hash(data);
  for(let retry=0;;retry++){
   signal.throwIfAborted();
   let response;
   try{
    response=await fetch('/turbo/put?id='+id+'&index='+i,{method:'POST',signal,body:data,
      headers:{'X-Omni':'1','X-Digest':digest,Authorization:'Bearer '+token}});
   }catch(e){
    if(retry===3||signal.aborted)throw e;
    update('Reconnecting');await new Promise(r=>setTimeout(r,1000*2**retry));continue;
   }
   if(!response.ok)throw Error((await response.json()).error);
   await response.json();return data.byteLength;
  }
 }
 for(let next=0;next<todo.length;){
  const batch=todo.slice(next,next+lanes.width),start=performance.now();
  let moved=0;
  const tasks=batch.map(async i=>{
   const len=await put(i);bytes+=len;moved+=len;
   rate=moved*1000/Math.max(1,performance.now()-start);update('Sending');
  });
  const error=(await Promise.allSettled(tasks)).find(v=>v.status==='rejected');
  if(error)throw error.reason;
  if(turbo&&batch.length===lanes.width)lanes.sample(rate);
  next+=batch.length;
 }
 signal.throwIfAborted();
 await api('turbo/finish',{id});
}

export const meter=`<div class="speed" hidden>
 <div class="row"><b class="mode">QuickSend</b><small class="lanes"></small></div>
 <div class="speedface">
  <svg viewBox="0 0 260 167" aria-hidden="true">
   <defs><linearGradient id="spectrum"><stop stop-color="#7765fc"/><stop offset=".52" stop-color="#1886fc"/><stop offset="1" stop-color="#08c3a5"/></linearGradient></defs>
   <path class="track" d="M32 150 A106 106 0 1 1 228 150" pathLength="100"/>
   <path class="arc" d="M32 150 A106 106 0 1 1 228 150" pathLength="100"/>
   <path class="ticks" d="M45 144 A92 92 0 1 1 215 144" pathLength="100"/>
  </svg>
  <div><strong>0.0</strong><span>MB/s</span></div>
 </div>
 <div class="row"><b class="phase">Preparing</b><b class="percent">0%</b></div>
 <progress max="1" value="0"></progress><small class="details"></small>
</div>`;
const unit=n=>n>=GB?(n/GB).toFixed(2)+' GB':(n/1e6).toFixed(1)+' MB';
export function paint(root,{total,bytes,rate,phase,lanes,name}){
 if(!root)return;
 root.hidden=false;
 const find=s=>root.querySelector(s);
 const percent=total?Math.min(1,bytes/total):0;
 const speed=rate/1e6,scale=Math.max(100,Math.ceil(speed/100)*100);
 const sec=rate>0?Math.ceil((total-bytes)/rate):0;
 const eta=sec>3600?Math.floor(sec/3600)+'h '+Math.ceil(sec%3600/60)+'m':sec>60?Math.floor(sec/60)+'m '+sec%60+'s':sec+'s';
 find('.mode').textContent=total>=GB?'⚡ Auto Turbo':'QuickSend';
 find('.lanes').textContent=phase+' · '+lanes+(lanes===1?' stream':' streams');
 find('.arc').style.strokeDashoffset=100-speed*100/scale;
 find('strong').textContent=speed.toFixed(1);
 find('.phase').textContent=name;
 find('.percent').textContent=Math.floor(percent*100)+'%';
 find('progress').value=percent;
 find('.details').textContent=unit(bytes)+' / '+unit(total)+(sec?' · '+eta+' left':'');
}
