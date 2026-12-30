import {deskEdit,deskAction,renderDesk} from './desk.js';
import {GB,meter,paint,send} from './turbo.js';
import {icon as I} from './icons.js';
import {encryptFile,readFile,sealedSize} from './vault.js';
const $=s=>document.querySelector(s), shell=$('#shell'),modal=$('#sheet');
const pages={desk:'Desk Link',home:'Overview',transfer:'Transfers',remote:'Remote',work:'Workspaces',auto:'Automations',vault:'Vault',settings:'Settings',more:'More'};
const labels={mute:'Mute / unmute',play:'Play / pause',hide:'Hide windows',lock:'Lock PC',layout:'Restore layout'};
const t=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n>=2**30?(n/2**30).toFixed(2)+' GB':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const time=n=>new Date(n).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const native=window.webkit?.messageHandlers?.omni;
const hash=new URLSearchParams(location.hash.slice(1));
let token=hash.get('admin')||sessionStorage.getItem('key'),state,page='home',files=[],last='',toastTimer,battery,waiting=false,uploading=false,profile='',offline=false;
const pretty=s=>/^(DESKTOP|LAPTOP)-[A-Z0-9]{5,}$/i.test(s)?'Windows PC':s;
if(location.hash)history.replaceState(null,'',location.pathname+location.search);
if(native)document.body.classList.add('native');
const android=window.OmniAndroid;
const mobileVersion=window.omniVersion||android?.version?.();
const mobileUpdates=!!(window.omniVersion&&native||android?.updates);
function applyTheme(dark){
 document.body.classList.toggle('night',dark);
 document.querySelector('meta[name=theme-color]').content=dark?'#0d1729':'#e6effc';
 localStorage.theme=dark?'night':'light';
 if(window.omniVersion&&native)native.postMessage({appearance:dark});
 android?.appearance?.(dark);
}
applyTheme(window.omniDark??android?.dark?.()??(localStorage.theme==='night'));
function notice(msg){$('#toast').textContent=msg;$('#toast').classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('on'),3400)}
async function api(route,b={},binary=false){
 const r=await fetch('/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:JSON.stringify(b)});
 if(!r.ok){const err=Error((await r.json()).error);err.status=r.status;throw err}
 return binary?r.body:r.json();
}
const btn=(a,txt,ic='',cls='soft',extra='')=>`<button type="button" class="${cls}" data-a="${a}" ${extra}>${ic?I(ic,18):''}${txt}</button>`;
const tile=(ic,c='blue',size=22)=>`<span class="tile ${c}">${I(ic,size)}</span>`;
const h=(title,action='')=>`<div class="row section"><h2>${title}</h2>${action}</div>`;
const brand=`<span class="brand"><img src="/logo.svg" alt="">OmniLink</span>`;
const name=id=>t(state.devices.find(d=>d.id===id)?.name||'Unpaired device');
const others=()=>state.devices.filter(x=>x.id!==state.me);
const nav=id=>btn('go:'+id,pages[id],id,page===id?'nav active':'nav');
const closeBtn=btn('close','', 'close','round','aria-label="Close"');
function sheet(title,html){
 modal.innerHTML=`<div class="row"><h2>${title}</h2>${closeBtn}</div>${html}<p class="err" role="alert"></p>`;
 if(!modal.open)modal.showModal();
 modal.scrollTop=0;
}
function error(e){const msg=e.message||'Something went wrong.';if(modal.open&&$('.err'))$('.err').textContent=msg;else notice(msg)}
function pairButton(){return state.owner?btn('pair','Pair device','qr','primary'):btn('go:transfer','Send files','send','primary')}
function frame(){
 const links=['home','transfer','remote','work','auto','vault'];
 if(state.owner)links.splice(3,0,'desk');
 shell.innerHTML=`<aside class="glass">${brand}<nav>${links.map(nav).join('')}</nav>
 <div class="sidebottom">${nav('settings')}<div class="devicebar">${tile('display','blue',20)}<div><b>${name('pc')}</b><small><i></i>${state.live?'Windows host':'Local preview'}</small></div></div></div></aside>
 <main><header class="row"><div class="mobilebrand">${brand}</div><div class="desktophead"><h1>${pages[page]}</h1></div>
 <div class="tools">${btn('theme','',document.body.classList.contains('night')?'sun':'moon','round glass','aria-label="Change appearance"')}${state.owner?btn('pair','Pair device','plus','primary pairtop'):btn('go:settings','','settings','round glass','aria-label="Settings"')}</div></header>
 <div id="alert"></div><div id="body"></div></main>
 <div class="dock glass">${['home','transfer','remote','vault','more'].map(nav).join('')}</div>`;
 if(native)native.postMessage(page);
 if(window.OmniAndroid)battery=Number(window.OmniAndroid.battery());
 render();
}
function quick(id,label,ic,color){return `<button class="quick glass" data-a="${id}">${tile(ic,color,23)}<b>${label}</b>${I('right',16)}</button>`}
function metrics(){
 const m=[['cpu','CPU',state.cpu,'blue','In use'],['grid','RAM',state.ram,'violet',fmt(state.ramFree)+' free'],['drive','Disk',state.win.disk,'teal',state.win.freeGB==null?'Unavailable':state.win.freeGB+' GB free']];
 return m.map(([ic,txt,pct,c,detail])=>`<div class="dial ${c}">
 <div class="gauge"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" pathLength="120"/><circle cx="50" cy="50" r="42" pathLength="120" stroke-dasharray="${pct||0} 120"/></svg>
 <strong>${pct==null?'—':pct+'%'}</strong>${I(ic,16)}</div><b>${txt}</b><small>${detail}</small></div>`).join('');
}
async function tasks(){
 const {result}=await api('action',{cmd:'tasks'});
 const rows=result.map(w=>{
  const id=w.pid+':'+w.handle;
  return `<div class="task"><div class="row"><b>${t(w.app)}</b><small>${fmt(w.bytes)}</small></div>
  <small>PID ${w.pid} · ${w.minimized?'Minimized':'Open'}</small>
  <div class="flex">${w.minimized?btn('restoreWindow:'+id,'Restore'):btn('minimize:'+id,'Minimize')}${btn('closeWindow:'+id,'Close','','danger')}</div></div>`;
 });
 sheet('Task manager',`<div class="row"><small>Window owners · RAM per process</small>${btn('tasks','Refresh','','text')}</div>${rows.join('')||'<p>No eligible windows open.</p>'}`);
}
function floating(){
 return window.OmniAndroid?.bubble?btn('bubble',window.OmniAndroid.floating()?'Hide floating button':'Enable floating button','link','soft wide'):'';
}
let pendingLink;
function reviewPending(){
 if(pendingLink&&state&&!uploading&&!modal.open){
  const link=pendingLink;pendingLink=null;showLink(link);
 }
}
window.omniReview=value=>{pendingLink=value;reviewPending()};
modal.addEventListener('close',reviewPending);
function youtube(u){return /(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)}
function showLink(value=''){
 let u;try{u=new URL(value)}catch{}
 sheet(u&&youtube(u)?'Watch on PC?':'Continue on PC',`<p>${value?'Open this link on <b>'+name('pc')+'</b>?':window.OmniAndroid?.bubble?'In YouTube or your browser, tap <b>Share → OmniLink</b>. You can also paste a link here.':'Paste a website or video link to open in your PC browser.'}</p>
 <label>${u?t(u.hostname):'Website or video URL'}<input id="value" type="url" value="${t(value)}" placeholder="https://" autocomplete="off"></label>
 <label id="startLabel" hidden>Start at (optional)<input id="timestamp" placeholder="mm:ss or h:mm:ss" inputmode="text"></label>
 ${btn('open','Open on PC','link','primary wide')}
 ${window.OmniAndroid?.bubble?'<p>Copy a link, then tap the floating button to review it. Drag to move or hold to hide.</p>'+floating():''}`);
 const update=()=>{try{$('#startLabel').hidden=!youtube(new URL($('#value').value))}catch{$('#startLabel').hidden=true}};
 $('#value').oninput=update;update();
}
function linkValue(){
 let u;
 try{u=new URL($('#value').value)}catch{throw Error('Enter a complete website or video URL.')}
 const stamp=$('#timestamp').value.trim();
 if(youtube(u)&&stamp){
  if(!/^(?:\d+:)?\d{1,3}:[0-5]\d$/.test(stamp))throw Error('Enter a time like 2:35 or 1:02:35.');
  const seconds=stamp.split(':').reduce((acc,s)=>acc*60+Number(s),0);
  u.searchParams.delete('start');u.searchParams.set('t',seconds+'s');
 }
 return u.href;
}
function devices(){
 if(!others().length)return `<div class="empty">${tile('devices','blue',30)}<b>No devices paired</b><p>${state.live?'Scan the code on this PC to connect your phone.':'Try pairing in a second tab on this PC.'}</p>${btn('pair','Pair device','qr','soft')}</div>`;
 return others().map(d=>`<div class="devicebar">${tile(d.id==='pc'?'display':'phone',d.online?'teal':'blue')}<div><b>${t(d.name)}</b><small>${d.online?'<i></i>Online':'Offline'} · ${d.type}${d.battery!=null?' · '+d.battery+'%':''}</small></div>${btn('send:'+d.id,'','send','round','aria-label="Send files"')}</div>`).join('');
}
function list(vault=false,n=Infinity){
 const rows=state.files.filter(f=>f.vault===vault).slice(0,n);
 if(!rows.length)return `<button class="dropzone" data-a="${vault?'protect':'send'}">${tile(vault?'lock':'drop',vault?'violet':'blue',25)}<b>${vault?'Protect a file':'Drop files here'}</b><span>${vault?'Encrypt before sending':'or click to browse'}</span></button>`;
 return rows.map(f=>`<button class="file" data-a="file:${f.id}">${tile(f.vault?'lock':'file',f.vault?'violet':'blue',19)}<div><b>${t(f.name)}</b><small>${fmt(f.bytes)} · ${f.delivered&&!state.owner?'Saved on PC':f.sender?'From '+t(f.sender):f.from===state.me?'To '+f.to.map(name).join(', '):'From '+name(f.from)}</small></div><small>${time(f.at)}</small>${I('right',15)}</button>`).join('');
}
let launchChecked=false,availableUpdate;
function showAvailable(){
 if(!availableUpdate||inboxDialog.open||modal.open||uploading||updating||document.hidden||state?.near?.requests?.length)return;
 const info=availableUpdate;availableUpdate=null;
 sheet('OmniLink '+t(info.version)+' available','<p>Windows · '+fmt(info.size)+'</p><p>Restart OmniLink to install the update. Finish active transfers first.</p>'+
    btn('installUpdate:'+info.version,'Download and restart','refresh','primary wide')+btn('close','Later','','soft wide'));
}
let watching=false;
async function watchPresence(){
 if(watching||!state?.owner||!state.live||!token)return;
 watching=true;
 try{
  const reader=(await api('near/watch',{},true)).getReader();
  while(!(await reader.read()).done){}
 }catch{}finally{
  setTimeout(()=>{watching=false;watchPresence()},3500);
 }
}
function nearbyPanel(){
 if(!state.owner)return '';
 return '<section class="glass panel">'+h('Nearby devices',btn('rescan','Refresh','refresh','text'))+
  '<p>Your name · <b>'+t(state.near?.alias)+'</b></p><div id="around"></div><small id="recentNearby"></small></section>';
}
const inboxDialog=$('#incoming'),receiving=$('#receiving');
let responding='',lastReceipt='',lastResult='',inboxInitialized=false;
function receiveRequests(model){
 if(!model)return;
 const offer=model.requests[0];
 if(!offer||offer.id!==inboxDialog.dataset.id){
  if(inboxDialog.open)inboxDialog.close();
  if(inboxDialog.dataset.id)inboxDialog.replaceChildren();
  inboxDialog.dataset.id='';
  if(offer&&responding!==offer.id){
   inboxDialog.dataset.id=offer.id;
   inboxDialog.innerHTML=tile('down','blue',25)+'<h2 id="incomingTitle">Incoming file</h2>'+
    '<p><b>'+t(offer.sender)+'</b> wants to send you a file.</p>'+
    '<div class="incoming-file">'+tile('file')+'<div><b>'+t(offer.name)+'</b><small>'+fmt(offer.bytes)+'</small></div></div>'+
    '<p>Accept to save in <b>Downloads → OmniLink</b>.</p><small>Only accept files you expect.</small>'+
    '<div class="decision">'+btn('rejectFile:'+offer.id,'Decline','','soft','autofocus')+btn('acceptFile:'+offer.id,'Accept','down','primary')+'</div>';
   inboxDialog.showModal();
  }
 }
 const transfers=model.receiving||[];
 receiving.hidden=!transfers.length;
 receiving.innerHTML=transfers.map(item=>'<b>Receiving · '+t(item.name)+'</b><small>'+fmt(item.done)+' / '+fmt(item.bytes)+'</small><progress max="'+(item.bytes||1)+'" value="'+item.done+'"></progress>').join('');
 const receipt=state.files.find(f=>f.delivered);
 if(inboxInitialized&&receipt&&receipt.id!==lastReceipt)notice('Saved '+receipt.name+' in Downloads → OmniLink');
 else if(inboxInitialized&&model.history[0]!==lastResult&&model.history[0]?.startsWith('Could not save'))notice(model.history[0]);
 lastReceipt=receipt?.id;lastResult=model.history[0];inboxInitialized=true;
}
inboxDialog.oncancel=e=>{e.preventDefault();if(!responding)act('rejectFile:'+inboxDialog.dataset.id).catch(error)};

function renderNearby(){
 const model=state.near;
 if(!model)return;
 const peers=model.peers;
 const idle='<p>Looking for devices… Open OmniLink on the same private Wi-Fi or Ethernet network.</p>';
 const rows=peers.map(d=>'<div class="devicebar">'+tile(d.kind==='Windows'?'display':'phone','teal')+'<div><b>'+t(d.name)+'</b><small>'+t(d.kind)+' · '+t(d.ip)+'</small></div>'+btn('near:'+d.tag,'Send','send','soft')+'</div>').join('');
 const around=$('#around');
 if(around&&around.dataset.rows!==(rows||idle)){
  around.innerHTML=rows||idle;
  around.dataset.rows=rows||idle;
 }
 if($('#nearCount'))$('#nearCount').textContent=peers.length+' nearby';
 if($('#recentNearby'))$('#recentNearby').textContent=model.history[0]||'';
 const list=$('#nearby');
 if(list){
  const picks=new Set([...list.querySelectorAll(':checked')].map(el=>el.value));
  const stable=JSON.stringify(peers.map(({name,tag,ip})=>[name,tag,ip]));
  if(list.dataset.ids!==stable){
   list.dataset.ids=stable;
   list.innerHTML=peers.map(d=>'<label class="option"><input type="checkbox" name="peer" value="'+d.tag+'" '+(picks.has(d.tag)||list.dataset.preset===d.tag?'checked':'')+'>'+I(d.kind==='Windows'?'display':'phone')+'<b>'+t(d.name)+'</b><small>'+t(d.kind)+' · '+t(d.ip)+'</small></label>').join('')||idle;
   delete list.dataset.preset;
  }
 }
 for(const job of model.sending){
  const line=document.getElementById('progress-'+job.tag);
  if(line)line.textContent=job.done===null?'Waiting for approval':fmt(job.done)+' / '+fmt(job.total);
 }
}
async function sendNearby(tags){
 const peers=state.near.peers.filter(d=>tags.includes(d.tag));
 if(!files.length||!peers.length)throw Error('Choose files and at least one nearby device.');
 uploading=true;abortTransfer=new AbortController();
 const signal=abortTransfer.signal,items=files;
 sheet('Sending nearby',peers.map(d=>'<div class="devicebar">'+tile('send')+'<div><b>'+t(d.name)+'</b><small id="progress-'+d.tag+'">Waiting for approval</small></div></div>').join('')+btn('stopTransfer','Stop transfer','','soft wide'));
 modal.querySelector('.round').disabled=true;
 try{
  await Promise.all(peers.map(async d=>{
   const line=document.getElementById('progress-'+d.tag);
   let completed=0;
   try{
    for(const f of items){
     line.textContent='Waiting for approval · '+f.name;
     const answer=await fetch('/near/send?'+new URLSearchParams({name:f.name,tag:d.tag}),{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+token},body:f,signal});
     if(!answer.ok)throw Error('Declined or interrupted');
     completed++;
    }
    line.textContent='Saved · '+completed+' of '+items.length;
   }catch{line.textContent=(signal.aborted?'Stopped':'Declined or interrupted')+' · '+completed+' of '+items.length+' saved'}
   line.removeAttribute('id');
  }));
 }finally{
  uploading=false;abortTransfer=null;files=[];
  modal.querySelector('.round').disabled=false;
  $('[data-a=stopTransfer]').outerHTML=btn('close','Done','','primary wide');
  refresh(true);
 }
}

function home(){
 const pc=state.devices[0],cnt=others().filter(d=>d.online).length;
 return `<section class="hero glass"><img class="devices" src="/art.svg" alt="">
 <div class="copy"><span class="badge"><i></i>${state.live?state.owner?(!state.desk?.available?'Waiting for network':cnt?'Connected':'Ready to connect'):'Connected':'Local preview'}</span>
 <h2>${t(state.near?.alias||pretty(pc.name))}</h2><p data-host="${t(pc.name)}">${I('display',16)} Windows <span>·</span>${I('wifi',16)} ${state.live?t(state.ip):'Local network'}</p>
 <div class="heroactions">${btn('send','Send files','send','primary')}${btn('go:remote','Remote','remote','clear')}</div></div></section>
 ${h('Quick actions')}<div class="shortcuts">${quick('link','Open link','link','blue')+quick('capture','Save positions','work','violet')+quick('hide','Hide windows','eye','teal')+quick('lock','Lock PC','lock','orange')}</div>
 <div class="columns"><section class="glass panel">${h('Recent transfers',btn('go:transfer','View all','right','text end'))}${list(false,3)}</section>
 ${state.owner?nearbyPanel():'<section class="glass panel">'+h('Devices')+devices()+'</section>'}</div>
 <section class="glass panel stats">${h('PC activity','<small>'+state.ramGB+' GB RAM</small>')}<div id="meters">${metrics()}</div><div class="flex activity">${btn('tasks','Task manager','grid')+btn('trim','Free up RAM','cpu')}</div></section>`
}
function render(){
 const body=$('#body');if(!body||!state)return;
 const panel=x=>'<section class="glass panel">'+x+'</section>';
 const titles={transfer:['QuickSend','Choose one device or send to several at once.','send','Send files','send'],vault:['Encrypted vault','File contents are encrypted on this device. Names stay visible.','vault','Protect a file','protect'],work:['Workspace Memory','Save window positions on your PC and restore the layout later.','work','Save layout','capture'],auto:['Smart Automation','Run an action once, on a timer or when an app becomes active.','auto','New rule','timer']};
 const banner=()=>{const [title,desc,ic,label,a]=titles[page];return `<section class="glass panel banner">${tile(ic,'blue',29)}<div><h2>${title}</h2><p>${desc}</p></div>${btn(a,label,'plus','primary')}</section>`};
 const row=(ic,title,sub,actions)=>`<div class="devicebar">${tile(ic)}<div><b>${title}</b><small>${sub}</small></div>${actions}</div>`;
 const del=(group,id)=>btn('delete:'+group+':'+id,'','close','round','aria-label="Remove"');
 switch(page){
 case 'home':body.innerHTML=home();break;
 case 'desk':body.innerHTML=renderDesk(state,btn,t);break;
 case 'transfer':body.innerHTML=banner()+nearbyPanel()+partials()+panel(h('Files')+list())+panel(h('Paired devices')+devices());break;
 case 'vault':body.innerHTML=banner()+panel(h('Protected files')+list(true));break;
 case 'work':body.innerHTML=banner()+panel(h('Saved layouts')+(state.layouts.map(l=>row('work',t(l.name),l.count+' windows',btn('restore:'+l.id,'Restore')+del('layouts',l.id))).join('')||'<p>Open the windows you need, arrange them, then choose Save layout.</p>'));break;
 case 'auto':body.innerHTML=banner()+panel(h('Rules')+(state.rules.map(r=>row('auto',labels[r.cmd],r.result||(r.trigger?'When '+t(r.trigger)+' becomes active':new Date(r.when).toLocaleString()),del('rules',r.id))).join('')||'<p>No rules scheduled.</p>'));break;
 case 'remote':body.innerHTML=remote();touchpad();keyboard();break;
 case 'settings':body.innerHTML=panel(h('Connection')+row('display',name('pc'),state.live?t(state.ip):'Local preview · Windows actions disabled',state.owner?btn('pair','Pair','qr'):'')+others().map(d=>row('phone',t(d.name),d.online?'Online':'Offline',state.owner?btn('forget:'+d.id,'Unpair'):'')).join(''))+
  (state.canUpdate?panel(h('Software updates')+row('refresh','OmniLink '+t(state.version),'Windows x64 · GitHub Releases',btn('updates','Check for updates','refresh','primary'))):'')+
  (mobileUpdates?panel(h('Software updates')+row('refresh','Mobile '+t(mobileVersion),'Windows host '+t(state.version),btn('phoneUpdate','Check for updates','refresh','primary'))):'')+
  panel(h('Preferences')+row('moon','Appearance','Switch between light and dark',btn('theme','Switch'))+row('lock','One-tap lock','Skip the lock confirmation on this device',btn('fastlock',localStorage.instantLock==='yes'?'On':'Off'))+floating()+row('vault',state.owner?'OmniLink '+t(state.version):'OmniLink Mobile'+(mobileVersion?' '+t(mobileVersion):''),'Open source · MIT · Local sharing',state.owner&&state.live?btn('exit','Stop host'):'')+(!state.owner?btn('disconnect','Disconnect'):'') );break;
 case 'more':body.innerHTML=panel(h('Tools')+[...(state.owner?['desk']:[]),'work','auto','settings'].map(nav).join(''));break;
 }
 last=JSON.stringify([page==='transfer'?state.partial:null,state.files,state.devices,state.layouts,state.rules]);
}
let showTyping=false,phoneKeys=localStorage.remoteKeyboard==='phone',queue=Promise.resolve();
// Only forward committed text from this focused field. IMEs can rewrite the
// current syllable several times before compositionend (e.g. Sinhala).
function bindPhoneKeys(field){
 let composing=false;
 const active=()=>field.isConnected&&document.activeElement===field&&!document.hidden&&!modal.open;
 function commit(){
  if(composing||!active())return;
  const text=field.value;field.value='';
  if(!text)return;
  if(text.length>1024||/[\u0000-\u001f\u007f]/.test(text)){
   notice('Use one line of up to 1024 characters.');return;
  }
  sendKey({cmd:'text',text});
 }
 field.oncompositionstart=()=>{composing=true};
 field.oncompositionend=()=>{composing=false;setTimeout(commit,0)};
 field.oninput=e=>{if(!e.isComposing)commit()};
 field.onblur=()=>{composing=false;field.value=''};
 function special(e,key){
  if(!active()||composing||e.isComposing||!key||e.defaultPrevented)return;
  e.preventDefault();
  commit();sendKey({cmd:'key',key});
 }
 field.onkeydown=e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.keyCode===229)return;
  special(e,({Backspace:'backspace',Enter:'enter',ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'})[e.key]);
 };
 field.onbeforeinput=e=>special(e,({deleteContentBackward:'backspace',insertParagraph:'enter',insertLineBreak:'enter'})[e.inputType]);
 field.onfocus=()=>field.scrollIntoView({block:'nearest'});
 field.parentElement.onpointerdown=e=>{if(e.target.closest('button'))e.preventDefault()};
}
function sendKey(data){
 queue=queue.then(()=>api('action',data)).catch(error);
 return queue;
}
function keyboard(){
 const board=$('#board');
 if($('#phoneKeys')){bindPhoneKeys($('#phoneKeys'));return}
 let symbols=false,shift=0,repeat,delay;
 function paint(){
  const k=(value,label=value,cls='',alt='')=>`<button type="button" class="cap ${cls}" data-char="${t(value)}" aria-label="${t(alt||label)}">${t(label)}</button>`;
  const row=content=>'<div class="keyline">'+content+'</div>';
  const letters=str=>[...str].map(char=>k(shift?char.toUpperCase():char)).join('');
  const mod=(key,label,alt)=>k(key,label,'mod',alt);
  const sh=k('shift',shift===2?'⇪':'⇧',shift?'mod lit':'mod',shift===2?'Caps lock on':'Shift');
  board.innerHTML=row(['escape','tab','left','up','down','right'].map((v,i)=>mod(v,['Esc','Tab','←','↑','↓','→'][i],v)).join(''))+
   row(letters('1234567890'))+
   row(letters(symbols?'@#$%&*-+()':'qwertyuiop'))+
   row(letters(symbols?'!?/:;"\\_=':'asdfghjkl'))+
   row((symbols?mod('symbols','ABC','Letters'):sh)+letters(symbols?"[]{}<>~":'zxcvbnm')+mod('backspace','⌫','Backspace'))+
   row(mod('symbols',symbols?'ABC':'#+=','Switch keyboard')+k(',')+k('space','space','space')+k('.')+k('enter','return','return'));
 }
 function press(key){
  if(window.OmniAndroid?.haptic)window.OmniAndroid.haptic();
  else native?.postMessage('haptic');
  if(key==='shift'){shift=(shift+1)%3;paint();return}
  if(key==='symbols'){symbols=!symbols;shift=0;paint();return}
  sendKey(key.length===1?{cmd:'text',text:key}:{cmd:'key',key});
  if(shift===1&&key.length===1){shift=0;paint()}
 }
 const stop=()=>{clearTimeout(delay);clearInterval(repeat)};
 window.onblur=stop;
 board.onpointerdown=e=>{
  stop();const button=e.target.closest('[data-char]');
  if(!button||e.button!==0)return;
  const key=button.dataset.char;
  button.classList.add('pressed');setTimeout(()=>button.classList.remove('pressed'),135);
  board.setPointerCapture(e.pointerId);press(key);
  if(['backspace','left','right','up','down'].includes(key))delay=setTimeout(()=>repeat=setInterval(()=>{if(!board.isConnected||document.hidden||modal.open)stop();else press(key)},100),440);
 };
 board.onpointerup=board.onpointercancel=board.onlostpointercapture=stop;
 board.onclick=e=>{if(e.detail===0&&e.target.dataset.char)press(e.target.dataset.char)};
 paint();
}
function remote(){
 const key=(key,title)=>btn('key:'+key,title,'','soft');
 return `<section class="panel glass controller"><div class="tabs">${btn('padmode','Trackpad','mouse',showTyping?'':'picked')+btn('typing','Keyboard','',showTyping?'picked':'')}</div>
 <div ${showTyping?'hidden':''}><div class="row"><h2>Trackpad</h2><span class="counter">${name('pc')}</span></div>
 <div id="pad">${I('mouse',30)}<span>Slide to move · Tap to click</span></div>
 <div class="flex">${btn('click:left','Left click')+btn('click:right','Right click')}</div></div>
 <div ${showTyping?'':'hidden'}><div class="row"><small id="targetApp">Typing in ${t(state.win.app||name('pc'))}</small>${btn('compose','Type or paste','','text')}</div>
 <div class="tabs keymode" role="group" aria-label="Keyboard source">${btn('board:omni','OmniLink','keyboard',phoneKeys?'':'picked','aria-pressed="'+!phoneKeys+'"')+
 btn('board:phone','Phone keyboard','phone',phoneKeys?'picked':'','aria-pressed="'+phoneKeys+'"')}</div>
 ${phoneKeys?`<div class="livekeys"><p>Focus a text field on your PC. Tap below to type directly into it.</p>
 <input id="phoneKeys" type="text" aria-label="Type directly on PC" placeholder="Tap to type on PC" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="enter">
 <div class="keyrow">${key('tab','Tab')+key('backspace','⌫ Delete')+key('enter','Enter')}</div></div>`:'<div id="board"></div>'}</div>
 <div class="keyrow">${[['previous','Prev'],['play','Play / pause'],['next','Next'],['volDown','Vol −'],['mute','Mute'],['volUp','Vol +']].map(x=>key(...x)).join('')}</div></section>
 <section class="glass panel">${h('Dynamic controls')}<div id="keys">${keys()}</div></section>`;
}
function keys(){
 const active=(state.win.app||'').toLowerCase();
 const sets={General:{copy:'Copy',paste:'Paste',undo:'Undo',save:'Save',enter:'Enter',escape:'Esc',tab:'Tab',backspace:'Delete',selectAll:'Select all'},Browser:{newTab:'New tab',closeTab:'Close tab',nextTab:'Next tab',refresh:'Reload',find:'Find',full:'Full screen'},Slides:{slidePrev:'Previous',slideNext:'Next',escape:'End show'},Editor:{bold:'Bold',italic:'Italic',undo:'Undo',redo:'Redo',save:'Save',find:'Find'}};
 profile=/chrome|msedge|firefox|brave/.test(active)?'Browser':active==='powerpnt'?'Slides':/word|notepad/.test(active)?'Editor':'General';
 const options=Object.assign({},...Object.values(sets));
 const picked=(localStorage.getItem('keys-'+profile)||'').split(',').filter(k=>Object.hasOwn(options,k));
 window.keyOptions=options;
 const shown=picked.length?picked.map(k=>[k,options[k]]):Object.entries(sets[profile]);
 return `<div class="row"><p>${profile} · ${t(state.win.app||'Default controls')}</p>${btn('custom','Customize','','text')}</div><div class="keyrow">${shown.map(([key,v])=>btn('key:'+key,v)).join('')}</div>`
}
function touchpad(){
 const pad=$('#pad');let start,x,y,dx=0,dy=0,busy=false;
 async function send(){
  if(busy||(!dx&&!dy))return;busy=true;
  const payload={cmd:'pointer',x:dx,y:dy};dx=dy=0;
  try{await api('action',payload)}catch(e){error(e)}finally{busy=false;send()}
 }
 pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);x=e.clientX;y=e.clientY;start={x,y}};
 pad.onpointermove=e=>{if(!start)return;dx+=(e.clientX-x)*1.7;dy+=(e.clientY-y)*1.7;x=e.clientX;y=e.clientY;send()};
 pad.onpointerup=e=>{if(start&&Math.hypot(x-start.x,y-start.y)<4)act('click:left').catch(error);start=null};
 pad.onpointercancel=()=>start=null;
}
async function refresh(force=false){
 if(!token||waiting)return;waiting=true;
 try{
  const prev=state?.win.app,previousDesk=JSON.stringify(state?.desk),priorEpoch=state?.epoch,priorIP=state?.ip;
  state=await api('state',{battery,alias:window.omniAlias||android?.nearbyAlias?.(),findPC:page==='desk'&&!!$('#deskhost')});
  if(state.owner&&priorEpoch!=null&&(priorEpoch!==state.epoch||priorIP!==state.ip)){
   force=true;
   if(modal.open&&$('#qr')&&$('#qr').dataset.epoch!==String(state.epoch)){
    sheet('Network changed','<p>The previous QR code has expired. Open a new one when this PC is online.</p>'+btn('pair','New pairing code','qr','primary wide'));
   }
   if(state.desk?.available)notice('Network address updated · '+state.ip);
  }
  if(offline){offline=false;notice('Connected again')}
  if(!$('#body')){frame();window.OmniAndroid?.ready?.()}
  else if(page==='desk'){
   if(force||JSON.stringify(state.desk)!==previousDesk&&document.activeElement?.id!=='deskhost')render();
  }
  else if(force||last!==JSON.stringify([page==='transfer'?state.partial:null,state.files,state.devices,state.layouts,state.rules])&&page!=='remote')render();
  else if($('#meters'))$('#meters').innerHTML=metrics();
  const overlay=$('[data-a=bubble]');
  if(overlay&&window.OmniAndroid?.bubble)overlay.lastChild.textContent=window.OmniAndroid.floating()?'Hide floating button':'Enable floating button';
  if($('#targetApp'))$('#targetApp').textContent='Typing in '+(state.win.app||state.devices[0].name);
  if($('#keys')&&prev!==state.win.app)$('#keys').innerHTML=keys();
  if(!launchChecked&&state.canUpdate){
   launchChecked=true;
   api('update',{op:'check'}).then(info=>{if(info.phase==='available'){availableUpdate=info;showAvailable()}}).catch(()=>{});
  }
  showAvailable();
  watchPresence();renderNearby();
  const request=state.pending[0];
  $('#alert').innerHTML=request?`<div class="approval glass"><div><b>${t(request.name)} · ${request.pin}</b><p>Match the code. Allow file access and PC controls only for your own device.</p></div>${btn('deny:'+request.id,'Deny')+btn('approve:'+request.id,'Allow','','primary')}</div>`:'';
  if(state.owner)receiveRequests(state.near);
  if(request&&modal.open&&$('#qr'))modal.close();
 }catch(e){if(e.status===401){sessionStorage.removeItem('key');token=null;landing('Pair this device again from your PC.')}else if(!offline){offline=true;notice('Host unavailable. Reconnecting…')}}finally{waiting=false}
}
function landing(msg){
 shell.innerHTML=`<div class="landing glass">${brand}<h1>${t(msg)}</h1><p>Open OmniLink on Windows and choose Pair device.</p></div>`;
}
async function connect(){
 if(hash.has('join')){
  sessionStorage.removeItem('key');token=null;
  const data=await api('pair',{code:hash.get('join'),device:window.omniDevice||window.OmniAndroid?.identity?.(),name:/Android/i.test(navigator.userAgent)?'Android phone':/iPhone/i.test(navigator.userAgent)?'iPhone':'Preview phone',type:/Android/i.test(navigator.userAgent)?'Android':'iOS'});
  landing(data.pin);$('.landing p').textContent='Match this code and approve on your PC.';
  while(!token){await new Promise(r=>setTimeout(r,220));token=(await api('check',{ticket:data.ticket})).token}
 }
 if(!token)token=(await api('dev')).token;
 sessionStorage.setItem('key',token);
 await refresh();
}

function partials(){
 const rows=(state.partial||[]).filter(p=>p.total>=GB);
 if(!rows.length)return '';
 return `<section class="panel glass">${h('Turbo transfers')}
 <p>To resume a stopped upload, select the same file and recipients again.</p>
 ${rows.map(p=>`<div class="devicebar">${tile('file','violet')}<div><b>${t(p.name)}</b><small>${fmt(p.bytes)} / ${fmt(p.total)}</small><progress value="${p.bytes}" max="${p.total}"></progress></div>${btn('discard:'+p.id,'','close','round','aria-label="Discard partial upload"')}</div>`).join('')}</section>`;
}
const mobileTransfer=!!(window.omniDevice&&native||window.OmniAndroid?.transfer);
let useNative=false,abortTransfer;
function bridge(p){
 if(native)native.postMessage(p);
 else window.OmniAndroid.transfer(JSON.stringify(p));
}
function selected(items){
 files=items;
 const label=$('#selection');
 if(!label)return;
 label.textContent=!files.length?'Choose files':files.length===1?files[0].name:files.length+' files';
 const hint=$('#transferHint');
 if(hint)hint.textContent=files.some(f=>f.size>=GB)?'⚡ Auto Turbo · Resume enabled from 1 GB':'Auto Turbo starts at 1 GB';
}
function moving(){
 uploading=true;
 sheet('File transfer',meter+btn('stopTransfer','Stop transfer','','soft wide'));
 modal.querySelector('.round').disabled=true;
}
function ended(message,failed){
 uploading=false;abortTransfer=null;files=[];
 if(failed)sheet('Transfer interrupted',`<p>${t(message)}</p><p>For files from 1 GB, select the same file and recipients again to verify and resume.</p>${btn('close','OK','','soft wide')}`);
 else{modal.close();notice(message)}
 refresh(true);reviewPending();
}
window.omniTransfer=p=>{
 if(p.event==='picked'){if(modal.open&&$('#selection')){selected(p.files);$('.err').textContent=''}return}
 if(p.event==='progress'){paint($('.speed'),p);return}
 if(p.event==='error'&&!uploading){error(Error(p.message));return}
 ended(p.message,p.event==='error');
};
function chooseFiles(vault=false,preset='',dropped=[],compat=false){
 if(state.owner&&!vault){
  if(preset?.startsWith('paired-')){
   const paired=others().find(d=>d.id===preset.slice(7));
   const matching=state.near.peers.filter(p=>p.name===paired?.alias);
   preset=matching.length===1?matching[0].tag:'';
  }
  useNative=false;files=[...dropped];
  sheet('Send nearby','<label class="pick">'+I('drop',26)+'<span id="selection">Drop files here or click to browse</span><input type="file" id="upload" multiple></label>'+
   '<p>You appear as <b>'+t(state.near.alias)+'</b>. Each recipient approves the file.</p><div class="row"><b id="nearCount"></b>'+btn('rescan','Refresh','refresh','text')+'</div><div id="nearby" data-preset="'+t(preset)+'"></div>'+
   btn('sendNear','Send files','send','primary wide'));
  api('near/refresh').catch(()=>{});
  if(files.length)selected(files);
  $('#upload').onchange=()=>selected([...$('#upload').files]);renderNearby();return;
 }
 preset=preset?.replace(/^paired-/,'')||'';
 useNative=!vault&&!compat&&!dropped.length&&mobileTransfer;
 files=Array.from(dropped);
 const targets=others();
 if(!targets.length&&!vault)targets.push(state.devices[0]);
 const recipient=preset||localStorage.target;
 const pick=targets.find(d=>d.id===recipient)||targets[0];
 const pickFile=useNative?`<button class="pick wide" data-a="nativePick">${I('drop',26)}<span id="selection">Choose files</span></button>`:`<label class="pick">${I(vault?'vault':'drop',26)}<span id="selection">Choose files</span><input type="file" id="upload" multiple></label>`;
 sheet(vault?'Protect a file':'Send files',`${!state.owner&&!vault?'<p>Sending to your paired PC. For nearby devices, use Send file on your phone’s Overview.</p>':''}${pickFile}
 ${vault?'<small>Keep OmniLink open for encrypted transfers.</small>':'<small id="transferHint"></small>'}
 ${useNative?btn('compat','Use compatibility mode','','text'):compat?'<p>Keep OmniLink open in this mode.</p>':''}
 ${vault?'<label>Passphrase<input type="password" autocomplete="new-password" id="pass" placeholder="12 characters minimum"></label><label>Confirm passphrase<input type="password" autocomplete="new-password" id="repeat"></label><p>Save your passphrase separately. Lost passphrases cannot be recovered. File names are visible.</p>':
 '<label>Send to</label>'+targets.map(d=>`<label class="option"><input type="checkbox" name="to" value="${d.id}" ${d.id===pick.id?'checked':''}>${I(d.id==='pc'?'display':'phone')}${d.id===state.me?'Save on this PC':t(d.name)}<small>${d.online?'Online':'Queue'}</small></label>`).join('')}
 <progress hidden></progress>${btn(vault?'encrypt':'upload',vault?'Encrypt & save':'Send files',vault?'vault':'send','primary wide')}`);
 selected(files);
 if($('#upload'))$('#upload').onchange=()=>selected([...$('#upload').files]);
}
async function sendFiles(vault){
 if(uploading)return;
 const to=vault?['pc']:[...document.querySelectorAll('[name=to]:checked')].map(el=>el.value);
 if(!to.length||!files.length)throw Error('Choose files and a recipient.');
 if(!vault){
  const items=files;
  moving();
  try{
   paint($('.speed'),{name:items[0].name,bytes:0,total:items[0].size,rate:0,lanes:1,phase:'Preparing'});
   if(useNative){bridge({transfer:'run',token,to});return}
   abortTransfer=new AbortController();
   for(const f of items)await send(f,to,api,token,abortTransfer.signal,p=>paint($('.speed'),p));
   ended('Saved in Downloads → OmniLink on the PC',false);
  }catch(e){ended(e.name==='AbortError'?'Transfer stopped':e.message,true)}
  return;
 }
 const pass=$('#pass')?.value;
 if(vault&&pass!==$('#repeat').value)throw Error('Passphrases do not match.');
 uploading=true;
 const bar=$('progress');bar.hidden=false;bar.max=files.length;
 modal.querySelectorAll('button,input').forEach(x=>x.disabled=true);
 try{
  for(let i=0;i<files.length;i++){
   const f=files[i], params=new URLSearchParams({name:f.name});
   to.forEach(id=>params.append('to',id));if(vault)params.set('vault','1');
   const total=sealedSize(f.size);
   params.set('total',total);
   let id,offset=0;
   try{
    for await(const data of encryptFile(f,pass)){
     const query=id?new URLSearchParams({id,offset}):params;
     const r=await fetch('/upload?'+query,{method:'POST',headers:{Authorization:'Bearer '+token,'X-Omni':'1'},body:data});
     const result=await r.json();
     if(!r.ok)throw Error(result.error);
     id=result.id;offset+=data.size??data.byteLength;
     bar.value=i+(total?offset/total:1);
    }
   }catch(e){if(id)api('cancel',{id}).catch(()=>{});throw e}
  }
  files=[];modal.close();notice(vault?'Saved in vault':'Files ready on the receiving device');await refresh(true);
 }finally{uploading=false;modal.querySelectorAll('button,input').forEach(x=>x.disabled=false);reviewPending()}
}
let ack;
window.omniAck=ok=>ack?.(ok);
async function output(op,value=''){
 let ok;
 if(native){
  ok=await new Promise(resolve=>{
   const timeout=setTimeout(()=>resolve(false),30000);
   ack=result=>{clearTimeout(timeout);resolve(result)};
   native.postMessage({op,value});
  });
  ack=null;
 }else ok=window.OmniAndroid.file(op,value);
 if(!ok)throw Error('Could not write the file. Check available device storage.');
}
async function download(f){
 if(uploading)return;
 uploading=true;
 const phone=native||window.OmniAndroid,pass=$('#pass')?.value;
 const bar=document.createElement('progress');bar.max=f.bytes||1;modal.append(bar);
 modal.querySelectorAll('button,input').forEach(b=>b.disabled=true);
 let writer,started=false;
 try{
  if(phone){await output('begin',f.name);started=true}
  else if(window.showSaveFilePicker)writer=await (await window.showSaveFilePicker({suggestedName:f.name})).createWritable();
  const data=await api('file',{id:f.id},true),fallback=[];
  for await(const bytes of readFile(data,f.bytes,pass)){
   if(phone){
    for(let i=0;i<bytes.length;i+=32768)await output('chunk',btoa(String.fromCharCode(...bytes.subarray(i,i+32768))));
   }else if(writer)await writer.write(bytes);
   else fallback.push(bytes);
   bar.value+=bytes.length;
  }
  if(phone)await output('finish');
  else if(writer)await writer.close();
  else{
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(fallback));
   a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  modal.close();
 }catch(e){
  if(started)await output('abort').catch(()=>{});
  if(writer)await writer.abort().catch(()=>{});
  if(e.name!=='AbortError')throw e;
 }finally{
  bar.remove();uploading=false;
  modal.querySelectorAll('button,input').forEach(b=>b.disabled=false);
  reviewPending();
 }
}
function confirmAction(title,text,action){sheet(title,`<p>${text}</p>${btn(action,'Confirm','','primary wide')}`)}
let updating=false;
async function softwareUpdate(version){
 if(updating||!state.canUpdate)return;
 updating=true;
 sheet(version?'Updating OmniLink':'Software updates','<p id="updateStatus" role="status">'+
  (version?'Preparing download…':'Checking GitHub Releases…')+'</p><progress id="updateMeter" max="100"></progress>');
 modal.querySelector('.round').disabled=true;
 try{
  let info=await api('update',version?{op:'install',version}:{op:'status'});
  if(!version&&!['downloading','verifying','restarting','checking'].includes(info.phase))info=await api('update',{op:'check'});
  while(['checking','downloading','verifying'].includes(info.phase)){
   const meter=$('#updateMeter');
   if(info.phase==='downloading')meter.value=info.percent;else meter.removeAttribute('value');
   $('#updateStatus').textContent=info.phase==='checking'?'Checking GitHub Releases…':info.phase==='verifying'?'Verifying the Windows package…':
    'Downloading '+t(info.version)+' · '+info.percent+'% of '+fmt(info.size);
   await new Promise(resolve=>setTimeout(resolve,450));
   info=await api('update',{op:'status'});
  }
  if(info.phase==='restarting'){
   token=null;sessionStorage.removeItem('key');modal.close();
   shell.innerHTML='<div class="landing glass">'+brand+'<h1>Restarting OmniLink</h1><p>Look for the new window. You can close this one.</p></div>';
   return;
  }
  if(info.phase==='available'){
   sheet('OmniLink '+t(info.version)+' available','<p>Windows x64 · '+fmt(info.size)+' · GitHub Releases</p>'+
    (info.notes?'<p class="releaseNotes">'+t(info.notes)+'</p>':'')+
    '<p>Updating restarts this PC’s OmniLink host and disconnects phones. Finish transfers and end Desk Link first. Your library and pairings stay on this PC.</p>'+
    btn('installUpdate:'+info.version,'Download and restart','refresh','primary wide')+btn('close','Later','','soft wide'));
  }else if(info.phase==='current'){
   sheet('You’re up to date','<p>OmniLink '+t(info.current)+' · Windows x64</p>'+btn('close','Done','check','primary wide'));
  }else throw Error(info.problem||'Check for updates again.');
 }catch(e){
  sheet('Update unavailable','<p>'+t(e.message)+'</p>'+btn('updates','Try again','refresh','primary wide'));
 }finally{updating=false}
}
async function act(code){
 const [a,x,y]=code.split(':');
 if(a==='openInbox'){await api('near/folder');modal.close();return}
 if(a==='acceptFile'||a==='rejectFile'){
  if(responding||x!==inboxDialog.dataset.id)return;
  responding=x;
  try{
   await api('near/reply',{id:x,allow:a==='acceptFile'});
   if(inboxDialog.dataset.id===x)inboxDialog.close();
   if(a==='acceptFile')notice('Accepted · Receiving in Downloads → OmniLink');
   await refresh(true);
  }finally{responding=''}
  return;
 }
 if(a==='rescan'){
  await api('near/refresh');
  const label=$('#nearCount');if(label)label.textContent='Looking for devices…';else notice('Looking for nearby devices…');
  setTimeout(()=>refresh(),600);return;
 }
 if(a==='near')return chooseFiles(false,x);

 if(a==='sendNear')return sendNearby([...document.querySelectorAll('[name=peer]:checked')].map(el=>el.value));
 if(a==='updates'||a==='installUpdate')return softwareUpdate(a==='installUpdate'?x:null);
 if(a==='desk'&&state.owner){const update=await deskAction(x,y,api);if(update)state.desk=update;render();return}
 if(a==='go'){if(x==='desk'&&!state.owner)return;page=x;frame();renderNearby();window.scrollTo(0,0);return}
 if(a==='close'){modal.close();return}
 if(a==='theme'){applyTheme(!document.body.classList.contains('night'));frame();return}
 if(a==='pair'){
  const q=await api('invite');
  sheet('Pair a device',`<p>${state.live?'Use the same Wi-Fi. On your phone, open OmniLink → Pair PC → Scan QR code, or paste the link below.':'Preview mode is PC only. Open a second tab to test pairing.'}</p>
  <svg id="qr" data-expires="${q.expires}" data-epoch="${q.epoch}" viewBox="-4 -4 ${q.size+8} ${q.size+8}" shape-rendering="crispEdges"><path fill="#101a36" d="${q.d}"/></svg>
  <p>One use · Expires in 2 minutes</p>
  ${state.live?'<input aria-label="Pairing link" readonly value="'+t(q.url)+'">':'<a class="primary wide" href="'+t(q.url)+'" target="_blank" rel="noopener">Open test phone</a>'}`);return
 }
 if(['approve','deny'].includes(a)){await api('approve',{id:x,allow:a==='approve'});await refresh(true);return}
 if(a==='phoneUpdate'){if(native)native.postMessage('phoneUpdate');else android.updates();return}
 if(a==='nativePick'){bridge({transfer:'pick'});return}
 if(a==='compat')return chooseFiles(false,'',[],true);
 if(a==='stopTransfer'){
  if(abortTransfer)abortTransfer.abort();else bridge({transfer:'stop'});
  return;
 }
 if(a==='discard')return confirmAction('Discard saved blocks?','This removes progress from the PC and the next upload starts from zero.','dropPartial:'+x);
 if(a==='dropPartial'){await api('turbo/discard',{id:x});modal.close();await refresh(true);return}
 if(a==='send'||a==='protect')return chooseFiles(a==='protect',x?'paired-'+x:'');
 if(['upload','encrypt'].includes(a))return sendFiles(a==='encrypt');
 if(a==='typing'||a==='padmode'||a==='board'){
  if(a==='board'){phoneKeys=x==='phone';localStorage.remoteKeyboard=phoneKeys?'phone':'omni'}
  showTyping=a!=='padmode';render();
  if(showTyping&&phoneKeys)$('#phoneKeys').focus();
  return;
 }
 if(a==='compose')return sheet('Type on PC',`<p>Focus a text field on your PC first. Use your phone keyboard for Sinhala or other languages.</p><input id="compose" maxlength="1024" placeholder="Type or paste a line" autocomplete="off">${btn('sendText','Send text','send','primary wide')}`);
 if(a==='sendText'){
  const text=$('#compose').value;if(!text)throw Error('Type a message first.');
  await queue;await api('action',{cmd:'text',text});modal.close();return;
 }
 if(a==='key')return sendKey({cmd:'key',key:x});
 if(a==='custom'){
  const picked=(localStorage.getItem('keys-'+profile)||'').split(',');
  sheet(profile+' shortcuts','<p>Select actions for this profile. Clear all to use defaults.</p>'+Object.entries(window.keyOptions).map(([id,title])=>'<label class="option"><input name="keys" type="checkbox" value="'+id+'" '+(picked.includes(id)?'checked':'')+'>'+title+'</label>').join('')+btn('savekeys:'+profile,'Apply','','primary wide'));return;
 }
 if(a==='savekeys'){localStorage.setItem('keys-'+x,[...document.querySelectorAll('[name=keys]:checked')].map(el=>el.value).join(','));modal.close();render();return}
 if(a==='file'){
  const f=state.files.find(v=>v.id===x);
  if(f?.delivered){
   const details='<h3>'+t(f.name)+'</h3><p>'+fmt(f.bytes)+' · '+(state.owner?'From '+t(f.sender):'Sent to PC')+'</p><p>Saved in <b>Downloads → OmniLink</b> on the receiving PC.</p>';
   return sheet(state.owner?'File received':'File delivered',details+
    (state.owner&&state.live?btn('openInbox','Open folder','folder','primary wide'):'')+
    btn('close','Done','','soft wide'));
  }
  sheet(f.vault?'Encrypted file':'File details',`<h3>${t(f.name)}</h3><p>${fmt(f.bytes)} · ${f.sender?t(f.sender):name(f.from)} → ${f.to.map(name).join(', ')}</p>
  <p>${f.to.map(d=>name(d)+' · '+(f.received.includes(d)?'Fetched':state.devices.find(v=>v.id===d)?.online?'Available':'Queued')).join('<br>')}</p>
  ${f.vault?'<label>Passphrase<input type="password" id="pass"></label>':''}
  ${btn('download:'+x,f.vault?'Decrypt & save':'Save a copy','down','primary wide')}
  ${state.owner||f.from===state.me?btn('remove:'+x,'Remove from host','','danger wide'):''}`);return
 }
 if(a==='download'){
  const f=state.files.find(v=>v.id===x);
  if(mobileTransfer&&!f.vault){
   moving();
   paint($('.speed'),{name:f.name,bytes:0,total:f.bytes,rate:0,lanes:1,phase:'Preparing'});
   try{bridge({transfer:'run',id:f.id,bytes:f.bytes,name:f.name,token})}catch(e){ended(e.message,true)}
   return;
  }
  return download(f)
 }
 if(a==='remove')return confirmAction('Remove this file?','This removes the shared copy for all recipients.','erase:'+x);
 if(a==='forget')return confirmAction('Unpair device?','This device will lose access immediately.','revoke:'+x);
 if(a==='exit')return confirmAction('Stop the host?','All connected devices will disconnect.','stop');
 if(a==='disconnect'){if(state.live)await api('leave');sessionStorage.removeItem('key');token=null;landing('Disconnected');native?.postMessage('disconnect');window.OmniAndroid?.disconnect();return}
 if(a==='fastlock'){localStorage.instantLock=localStorage.instantLock==='yes'?'no':'yes';render();return}
 if(a==='lock'&&localStorage.instantLock==='yes')return act('confirm:lock');
 if(a==='lock'||a==='hide')return confirmAction(a==='lock'?'Lock your PC?':'Hide windows?',a==='lock'?'Sign in on the PC to unlock it.':'Minimize regular windows on your PC.','confirm:'+a);
 if(a==='link')return showLink();
 if(a==='bubble'){window.OmniAndroid.bubble();modal.close();return}
 if(a==='tasks')return tasks();
 if(a==='trim')return confirmAction('Free up RAM?','Reduce the memory used by minimized apps. Your windows stay open. Memory can refill and apps may take longer to resume.','trimNow');
 if(a==='trimNow'){
  const {result:r}=await api('action',{cmd:'trim'});
  sheet('Memory check',`<p>${r.changed?fmt(r.bytes)+' less in app working sets across '+r.changed+' of '+r.eligible+' eligible processes. RAM use can rise again.':r.eligible?'Windows could not trim the selected apps.':'Minimize an app on your PC first. No eligible apps found.'}</p>${btn('tasks','Task manager','grid','soft wide')}`);
  await refresh();return;
 }
 if(a==='closeWindow')return confirmAction('Close this window?','Windows will ask the application (PID '+Number(x)+') to close. Check your PC for prompts to save unsaved work.','end:'+x+':'+y);
 if(['end','minimize','restoreWindow'].includes(a)){
  const {result}=await api('action',{cmd:'window',pid:Number(x),handle:Number(y),op:a==='end'?'close':a==='minimize'?'minimize':'restore'});
  if(!result)throw Error('Windows declined this request.');
  await new Promise(r=>setTimeout(r,400));return tasks();
 }
 if(a==='capture')return sheet('Save window layout',`<p>Arrange your PC windows first, for example Chrome on the left and Word on the right. Save their positions and sizes here.</p><p>Choose <b>Workspaces → Restore</b> to move matching open windows back. Closed apps, files and tabs stay closed.</p><label>Layout name<input id="value" maxlength="36" placeholder="Study setup"></label>${btn('snap','Save positions','work','primary wide')}`);
 if(a==='timer'&&!state.live)throw Error('Open the Windows app to schedule rules.');
 if(a==='timer')return sheet('New rule',`<label>Run once<select id="trigger"><option value="time">After a delay</option><option value="app">When a PC app becomes active</option></select></label><label id="appLabel" hidden>App process name<input id="process" placeholder="chrome.exe" maxlength="50"></label><label>Action<select id="command">${Object.entries(labels).filter(([k])=>k!=='layout'||state.layouts.length).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select></label><label id="layoutOption" hidden>Workspace<select id="layout">${state.layouts.map(l=>'<option value="'+l.id+'">'+t(l.name)+'</option>').join('')}</select></label><label id="delayLabel">Minutes from now<input type="number" id="minutes" min="1" max="1440" value="15"></label>${btn('schedule','Schedule','auto','primary wide')}`);
 let result;
 if(a==='schedule'&&$('#trigger').value==='app'&&!$('#process').value.trim())throw Error('Enter the app process name.');
 if(a==='schedule')await api('timer',{trigger:$('#trigger').value==='app'?$('#process').value.trim():'',cmd:$('#command').value,layout:$('#layout').value,minutes:Number($('#minutes').value)});
 else if(a==='erase'||a==='revoke')await api(a==='erase'?'remove':'forget',{id:x});
 else if(a==='stop'){await api('exit');token=null;modal.close();landing('Host stopped');return}
 else if(a==='delete')await api('delete',{group:x,id:y});
 else{
  const command={open:{cmd:'link',url:a==='open'?linkValue():undefined},snap:{cmd:'capture',name:$('#value')?.value},restore:{cmd:'layout',layout:x},confirm:{cmd:x},click:{cmd:'pointer',button:x}}[a];
  if(!command)return;
  result=await api('action',command);
  if(a==='click')return;
 }
 modal.close();notice(a==='snap'?'Saved in Workspaces → Restore':a==='open'?'Link sent to PC':a==='restore'?result.result+' windows restored':'Done');await refresh(true);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b&&!b.disabled)act(b.dataset.a).catch(error)});
document.addEventListener('input',e=>{if(page==='desk')deskEdit(e.target)});
document.addEventListener('change',e=>{if(e.target.id==='command')$('#layoutOption').hidden=e.target.value!=='layout';
 if(e.target.id==='trigger'){
   const app=e.target.value==='app';$('#appLabel').hidden=!app;$('#delayLabel').hidden=app;
   for(const el of $('#command').options)if(['lock','hide'].includes(el.value))el.disabled=app;
   if($('#command').selectedOptions[0].disabled)$('#command').value='mute';
 }});
modal.oncancel=e=>{if(uploading||updating)e.preventDefault()};
modal.onclick=e=>{if(e.target===modal&&!uploading&&!updating&&e.target.getBoundingClientRect().top>e.clientY)modal.close()};
document.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';if(state&&!modal.open)document.body.classList.add('drag');else if($('#upload'))$('.pick').classList.add('over')};
document.ondragleave=e=>{if(!e.relatedTarget)document.body.classList.remove('drag')};
document.ondrop=e=>{
 e.preventDefault();document.body.classList.remove('drag');$('.pick')?.classList.remove('over');
 const dropped=Array.from(e.dataTransfer.files);
 if(!state||uploading||!dropped.length)return;
 if(modal.open&&$('#upload')){selected([...files,...dropped]);$('.err').textContent='';return}
 if(!modal.open)chooseFiles(page==='vault','',dropped);
};
window.omniPage=p=>{if(state&&Object.hasOwn(pages,p))act('go:'+p).catch(error)};
window.omniBattery=b=>{battery=b};
navigator.getBattery?.().then(b=>{const update=()=>battery=b.level*100;update();b.onlevelchange=update}).catch(()=>{});
connect().catch(e=>landing(e.message));
setInterval(()=>{if(state?.owner&&(!document.hidden||inboxDialog.open))refresh()},850);
setInterval(()=>{if(state?.owner&&document.hidden)refresh()},3000);
// Only poll quickly during the two-minute pairing window.
setInterval(()=>{if(state?.owner&&modal.open&&$('#qr')&&Number($('#qr').dataset.expires)>Date.now())refresh()},280);
setInterval(()=>{if(!document.hidden&&state&&!state.owner)refresh()},2300);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state)refresh()});
