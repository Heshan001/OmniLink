import {icon as I} from './icons.js';
import {seal,unseal} from './vault.js';
const $=s=>document.querySelector(s), shell=$('#shell'),modal=$('#sheet');
const pages={home:'Overview',transfer:'Transfers',remote:'Remote',work:'Workspaces',auto:'Automations',vault:'Vault',settings:'Settings',more:'More'};
const labels={mute:'Mute / unmute',play:'Play / pause',hide:'Hide windows',lock:'Lock PC',layout:'Restore layout'};
const t=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const time=n=>new Date(n).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const native=window.webkit?.messageHandlers?.omni;
const hash=new URLSearchParams(location.hash.slice(1));
let token=hash.get('admin')||sessionStorage.getItem('key'),state,page='home',files=[],last='',toastTimer,battery,waiting=false,uploading=false,profile='',offline=false;
const pretty=s=>/^(DESKTOP|LAPTOP)-[A-Z0-9]{5,}$/i.test(s)?'Windows PC':s;
if(location.hash)history.replaceState(null,'',location.pathname+location.search);
if(native)document.body.classList.add('native');
if(localStorage.theme==='night')document.body.classList.add('night');
function notice(msg){$('#toast').textContent=msg;$('#toast').classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('on'),3400)}
async function api(route,b={},binary=false){
 const r=await fetch('/'+route,{method:'POST',headers:{'X-Omni':'1',Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:JSON.stringify(b)});
 if(!r.ok){const err=Error((await r.json()).error);err.status=r.status;throw err}
 return binary?r.arrayBuffer():r.json();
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
 const m=[['cpu','CPU',state.cpu+'%',state.cpu,'blue'],['grid','Memory',state.ram+'%',state.ram,'violet'],['drive','Storage',state.win.disk==null?'—':state.win.disk+'%',state.win.disk||0,'teal']];
 return m.map(([ic,txt,val,pct,c])=>`<div class="meter ${c}"><span>${I(ic,16)}${txt}</span><strong>${val}</strong><div><em style="width:${pct}%"></em></div></div>`).join('');
}
function devices(){
 if(!others().length)return `<div class="empty">${tile('devices','blue',30)}<b>No devices paired</b><p>${state.live?'Scan the code on this PC to connect your phone.':'Try pairing in a second tab on this PC.'}</p>${btn('pair','Pair device','qr','soft')}</div>`;
 return others().map(d=>`<div class="devicebar">${tile(d.id==='pc'?'display':'phone',d.online?'teal':'blue')}<div><b>${t(d.name)}</b><small>${d.online?'<i></i>Online':'Offline'} · ${d.type}${d.battery!=null?' · '+d.battery+'%':''}</small></div>${btn('send:'+d.id,'','send','round','aria-label="Send files"')}</div>`).join('');
}
function list(vault=false,n=150){
 const rows=state.files.filter(f=>f.vault===vault).slice(0,n);
 if(!rows.length)return `<button class="dropzone" data-a="${vault?'protect':'send'}">${tile(vault?'lock':'drop',vault?'violet':'blue',25)}<b>${vault?'Protect a file':'Drop files here'}</b><span>${vault?'Encrypt before sending':'or click to browse'}</span></button>`;
 return rows.map(f=>`<button class="file" data-a="file:${f.id}">${tile(f.vault?'lock':'file',f.vault?'violet':'blue',19)}<div><b>${t(f.name)}</b><small>${fmt(f.bytes)} · ${f.from===state.me?'To '+f.to.map(name).join(', '):'From '+name(f.from)}</small></div><small>${time(f.at)}</small>${I('right',15)}</button>`).join('');
}
function home(){
 const pc=state.devices[0],cnt=others().filter(d=>d.online).length;
 return `<section class="hero glass"><img class="devices" src="/art.svg" alt="">
 <div class="copy"><span class="badge"><i></i>${state.live?state.owner?(cnt?'Connected':'Ready to connect'):'Connected':'Local preview'}</span>
 <h2>${t(pretty(pc.name))}</h2><p data-host="${t(pc.name)}">${I('display',16)} Windows <span>·</span>${I('wifi',16)} ${state.live?t(state.ip):'Local network'}</p>
 <div class="heroactions">${btn('send','Send files','send','primary')}${btn('go:remote','Remote','remote','clear')}</div></div></section>
 ${h('Quick actions')}<div class="shortcuts">${quick('link','Open link','link','blue')+quick('capture','Save layout','work','violet')+quick('hide','Hide windows','eye','teal')+quick('lock','Lock PC','lock','orange')}</div>
 <div class="columns"><section class="glass panel">${h('Recent transfers',btn('go:transfer','View all','right','text end'))}${list(false,3)}</section>
 <section class="glass panel">${h('Devices','<span class="counter">'+cnt+' online</span>')}${devices()}</section></div>
 <section class="glass panel stats">${h('PC activity','<small>'+state.ramGB+' GB RAM</small>')}<div id="meters">${metrics()}</div></section>`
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
 case 'transfer':body.innerHTML=banner()+panel(h('Files')+list())+panel(h('Paired devices')+devices());break;
 case 'vault':body.innerHTML=banner()+panel(h('Protected files')+list(true));break;
 case 'work':body.innerHTML=banner()+panel(h('Saved layouts')+(state.layouts.map(l=>row('work',t(l.name),l.count+' windows',btn('restore:'+l.id,'Restore')+del('layouts',l.id))).join('')||'<p>Open the windows you need, arrange them, then choose Save layout.</p>'));break;
 case 'auto':body.innerHTML=banner()+panel(h('Rules')+(state.rules.map(r=>row('auto',labels[r.cmd],r.result||(r.trigger?'When '+t(r.trigger)+' becomes active':new Date(r.when).toLocaleString()),del('rules',r.id))).join('')||'<p>No rules scheduled.</p>'));break;
 case 'remote':body.innerHTML=remote();touchpad();break;
 case 'settings':body.innerHTML=panel(h('Connection')+row('display',name('pc'),state.live?t(state.ip):'Local preview · Windows actions disabled',state.owner?btn('pair','Pair','qr'):'')+others().map(d=>row('phone',t(d.name),d.online?'Online':'Offline',state.owner?btn('forget:'+d.id,'Unpair'):'')).join(''))+panel(h('Preferences')+row('moon','Appearance','Switch between light and dark',btn('theme','Switch'))+row('lock','One-tap lock','Skip the lock confirmation on this device',btn('fastlock',localStorage.instantLock==='yes'?'On':'Off'))+row('drop','Universal Drop','Default recipient for dragged files',btn('target','Choose'))+row('vault','OmniLink 0.1','Open source · MIT · Local network only',state.owner&&state.live?btn('exit','Stop host'):'')+(!state.owner?btn('disconnect','Disconnect'):'') );break;
 case 'more':body.innerHTML=panel(h('Tools')+['work','auto','settings'].map(nav).join(''));break;
 }
 last=JSON.stringify([state.files,state.devices,state.layouts,state.rules]);
}
function remote(){
 const key=(key,title)=>btn('key:'+key,title,'','soft');
 return `<section class="panel glass"><div class="row"><h2>Trackpad</h2><span class="counter">${name('pc')}</span></div>
 <div id="pad">${I('mouse',30)}<span>Slide to move · Tap to click</span></div>
 <div class="flex">${btn('click:left','Left click')+btn('click:right','Right click')}</div>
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
  const prev=state?.win.app;
  state=await api('state',{battery});
  if(offline){offline=false;notice('Connected again')}
  if(!$('#body'))frame();
  else if(force||last!==JSON.stringify([state.files,state.devices,state.layouts,state.rules])&&page!=='remote')render();
  else if($('#meters'))$('#meters').innerHTML=metrics();
  if($('#keys')&&prev!==state.win.app)$('#keys').innerHTML=keys();
  const request=state.pending[0];
  $('#alert').innerHTML=request?`<div class="approval glass"><div><b>${t(request.name)} · ${request.pin}</b><p>Match the code. Allow file access and PC controls only for your own device.</p></div>${btn('deny:'+request.id,'Deny')+btn('approve:'+request.id,'Allow','','primary')}</div>`:'';
  if(request&&modal.open&&$('#qr'))modal.close();
 }catch(e){if(e.status===401){sessionStorage.removeItem('key');token=null;landing('Pair this device again from your PC.')}else if(!offline){offline=true;notice('Host unavailable. Reconnecting…')}}finally{waiting=false}
}
function landing(msg){
 shell.innerHTML=`<div class="landing glass">${brand}<h1>${t(msg)}</h1><p>Open OmniLink on Windows and choose Pair device.</p></div>`;
}
async function connect(){
 if(hash.has('join')){
  sessionStorage.removeItem('key');token=null;
  const data=await api('pair',{code:hash.get('join'),name:/Android/i.test(navigator.userAgent)?'Android phone':/iPhone/i.test(navigator.userAgent)?'iPhone':'Preview phone',type:/Android/i.test(navigator.userAgent)?'Android':'iOS'});
  landing(data.pin);$('.landing p').textContent='Match this code and approve on your PC.';
  while(!token){await new Promise(r=>setTimeout(r,1200));token=(await api('check',{ticket:data.ticket})).token}
 }
 if(!token)token=(await api('dev')).token;
 sessionStorage.setItem('key',token);
 await refresh();
}

function chooseFiles(vault=false,preset='',dropped=[]){
 files=Array.from(dropped);
 const targets=others();
 if(!targets.length&&!vault)targets.push(state.devices[0]);
 const selected=preset||localStorage.target;
 const pick=targets.find(d=>d.id===selected)||targets[0];
 sheet(vault?'Protect a file':'Send files',`<label class="pick">${I(vault?'vault':'drop',26)}<span id="selection">${files.length?t(files[0].name):'Choose files'}</span><input type="file" id="upload" multiple></label>
 <small>Up to ${vault?'32':'128'} MB per file · Stored on this PC until removed</small>
 ${vault?'<label>Passphrase<input type="password" autocomplete="new-password" id="pass" placeholder="12 characters minimum"></label><label>Confirm passphrase<input type="password" autocomplete="new-password" id="repeat"></label><p>Save your passphrase separately. Lost passphrases cannot be recovered. File names are visible.</p>':
 '<label>Send to</label>'+targets.map(d=>`<label class="option"><input type="checkbox" name="to" value="${d.id}" ${d.id===pick.id?'checked':''}>${I(d.id==='pc'?'display':'phone')}${d.id===state.me?'Save on this PC':t(d.name)}<small>${d.online?'Online':'Queue'}</small></label>`).join('')}
 <progress hidden></progress>${btn(vault?'encrypt':'upload',vault?'Encrypt & save':'Send files',vault?'vault':'send','primary wide')}`);
 $('#upload').onchange=()=>{files=[...$('#upload').files];$('#selection').textContent=files.length===1?files[0].name:files.length+' files'};
}
async function sendFiles(vault){
 if(uploading)return;
 const to=vault?['pc']:[...document.querySelectorAll('[name=to]:checked')].map(el=>el.value);
 if(!to.length||!files.length)throw Error('Choose files and a recipient.');
 const pass=$('#pass')?.value;
 if(vault&&pass!==$('#repeat').value)throw Error('Passphrases do not match.');
 if(files.some(f=>!f.size||f.size>(vault?32:128)*1024**2))throw Error('Check file sizes. Empty files are not supported.');
 uploading=true;
 const bar=$('progress');bar.hidden=false;bar.max=files.length;
 modal.querySelectorAll('button,input').forEach(x=>x.disabled=true);
 try{
  for(let i=0;i<files.length;i++){
   const f=files[i], params=new URLSearchParams({name:f.name});
   to.forEach(id=>params.append('to',id));if(vault)params.set('vault','1');
   const body=vault?await seal(await f.arrayBuffer(),pass):f;
   await new Promise((ok,fail)=>{
    const req=new XMLHttpRequest();req.open('POST','/upload?'+params);
    req.setRequestHeader('Authorization','Bearer '+token);req.setRequestHeader('X-Omni','1');
    req.upload.onprogress=e=>{if(e.lengthComputable)bar.value=i+e.loaded/e.total};
    req.onload=()=>req.status===200?ok():fail(Error('Transfer failed. Check available space.'));
    req.onerror=()=>fail(Error('Connection lost. Try again.'));req.send(body);
   });
  }
  files=[];modal.close();notice(vault?'Saved in vault':'Files ready on the receiving device');await refresh(true);
 }finally{uploading=false;modal.querySelectorAll('button,input').forEach(x=>x.disabled=false)}
}
function saveFile(data,n){
 if(window.OmniAndroid||native){
   const bytes=new Uint8Array(data);
   const call=(op,value)=>native?native.postMessage({op,value}):window.OmniAndroid.file(op,value);
   call('begin',n);
   for(let i=0;i<bytes.length;i+=32768)call('chunk',btoa(String.fromCharCode(...bytes.subarray(i,i+32768))));
   call('finish','');modal.close();return;
 }
 const file=new File([data],n,{type:'application/octet-stream'});
 if(navigator.canShare?.({files:[file]})&&/Android|iPhone|iPad/.test(navigator.userAgent)){
   sheet('Save a copy',`<p>${t(n)}</p>${btn('share','Save or share','down','primary wide')}`);
   $('[data-a="share"]').onclick=()=>navigator.share({files:[file]}).then(()=>modal.close()).catch(error);return;
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);modal.close()
}
function confirmAction(title,text,action){sheet(title,`<p>${text}</p>${btn(action,'Confirm','','primary wide')}`)}
async function act(code){
 const [a,x,y]=code.split(':');
 if(a==='go'){page=x;frame();window.scrollTo(0,0);return}
 if(a==='close'){modal.close();return}
 if(a==='theme'){localStorage.theme=document.body.classList.toggle('night')?'night':'light';frame();return}
 if(a==='pair'){
  const q=await api('invite');
  sheet('Pair a device',`<p>${state.live?'Use the same Wi-Fi. Scan with your phone camera or paste the pairing link into OmniLink.':'Preview mode is PC only. Open a second tab to test pairing.'}</p>
  <svg id="qr" viewBox="-4 -4 ${q.size+8} ${q.size+8}" shape-rendering="crispEdges"><path fill="#101a36" d="${q.d}"/></svg>
  <p>One use · Expires in 2 minutes</p>
  ${state.live?'<input aria-label="Pairing link" readonly value="'+t(q.url)+'">':'<a class="primary wide" href="'+t(q.url)+'" target="_blank" rel="noopener">Open test phone</a>'}`);return
 }
 if(['approve','deny'].includes(a)){await api('approve',{id:x,allow:a==='approve'});await refresh(true);return}
 if(a==='send'||a==='protect')return chooseFiles(a==='protect',x);
 if(['upload','encrypt'].includes(a))return sendFiles(a==='encrypt');
 if(a==='custom'){
  const picked=(localStorage.getItem('keys-'+profile)||'').split(',');
  sheet(profile+' shortcuts','<p>Select actions for this profile. Clear all to use defaults.</p>'+Object.entries(window.keyOptions).map(([id,title])=>'<label class="option"><input name="keys" type="checkbox" value="'+id+'" '+(picked.includes(id)?'checked':'')+'>'+title+'</label>').join('')+btn('savekeys:'+profile,'Apply','','primary wide'));return;
 }
 if(a==='savekeys'){localStorage.setItem('keys-'+x,[...document.querySelectorAll('[name=keys]:checked')].map(el=>el.value).join(','));modal.close();render();return}
 if(a==='target'){
  sheet('Universal Drop',others().map(d=>btn('default:'+d.id,t(d.name),'phone','soft wide')).join('')||'<p>Pair a device to set a default recipient.</p>');return
 }
 if(a==='default'){localStorage.target=x;modal.close();notice('Drop destination saved');return}
 if(a==='file'){
  const f=state.files.find(v=>v.id===x);
  sheet(f.vault?'Encrypted file':'File details',`<h3>${t(f.name)}</h3><p>${fmt(f.bytes)} · ${name(f.from)} → ${f.to.map(name).join(', ')}</p>
  <p>${f.to.map(d=>name(d)+' · '+(f.received.includes(d)?'Fetched':state.devices.find(v=>v.id===d)?.online?'Available':'Queued')).join('<br>')}</p>
  ${f.vault?'<label>Passphrase<input type="password" id="pass"></label>':''}
  ${btn('download:'+x,f.vault?'Decrypt & save':'Save a copy','down','primary wide')}
  ${state.owner||f.from===state.me?btn('remove:'+x,'Remove from host','','danger wide'):''}`);return
 }
 if(a==='download'){
  const f=state.files.find(v=>v.id===x);
  const data=await api('file',{id:x},true);
  saveFile(f.vault?await unseal(data,$('#pass').value):data,f.name);return
 }
 if(a==='remove')return confirmAction('Remove this file?','This removes the shared copy for all recipients.','erase:'+x);
 if(a==='forget')return confirmAction('Unpair device?','This device will lose access immediately.','revoke:'+x);
 if(a==='exit')return confirmAction('Stop the host?','All connected devices will disconnect.','stop');
 if(a==='disconnect'){if(state.live)await api('leave');sessionStorage.removeItem('key');token=null;landing('Disconnected');native?.postMessage('disconnect');window.OmniAndroid?.disconnect();return}
 if(a==='fastlock'){localStorage.instantLock=localStorage.instantLock==='yes'?'no':'yes';render();return}
 if(a==='lock'&&localStorage.instantLock==='yes')return act('confirm:lock');
 if(a==='lock'||a==='hide')return confirmAction(a==='lock'?'Lock your PC?':'Hide windows?',a==='lock'?'Sign in on the PC to unlock it.':'Minimize regular windows on your PC.','confirm:'+a);
 if(a==='link')return sheet('Continue on PC',`<label>Website or video URL<input id="value" type="url" placeholder="https://" autocomplete="off"></label>${btn('open','Open on PC','link','primary wide')}`);
 if(a==='capture')return sheet('Save layout',`<p>Keep the windows you want to remember open on your PC.</p><label>Layout name<input id="value" maxlength="36" placeholder="My workspace"></label>${btn('snap','Save layout','work','primary wide')}`);
 if(a==='timer'&&!state.live)throw Error('Open the Windows app to schedule rules.');
 if(a==='timer')return sheet('New rule',`<label>Run once<select id="trigger"><option value="time">After a delay</option><option value="app">When a PC app becomes active</option></select></label><label id="appLabel" hidden>App process name<input id="process" placeholder="chrome.exe" maxlength="50"></label><label>Action<select id="command">${Object.entries(labels).filter(([k])=>k!=='layout'||state.layouts.length).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select></label><label id="layoutOption" hidden>Workspace<select id="layout">${state.layouts.map(l=>'<option value="'+l.id+'">'+t(l.name)+'</option>').join('')}</select></label><label id="delayLabel">Minutes from now<input type="number" id="minutes" min="1" max="1440" value="15"></label>${btn('schedule','Schedule','auto','primary wide')}`);
 let result;
 if(a==='schedule'&&$('#trigger').value==='app'&&!$('#process').value.trim())throw Error('Enter the app process name.');
 if(a==='schedule')await api('timer',{trigger:$('#trigger').value==='app'?$('#process').value.trim():'',cmd:$('#command').value,layout:$('#layout').value,minutes:Number($('#minutes').value)});
 else if(a==='erase'||a==='revoke')await api(a==='erase'?'remove':'forget',{id:x});
 else if(a==='stop'){await api('exit');token=null;modal.close();landing('Host stopped');return}
 else if(a==='delete')await api('delete',{group:x,id:y});
 else{
  const command={open:{cmd:'link',url:$('#value')?.value},snap:{cmd:'capture',name:$('#value')?.value},restore:{cmd:'layout',layout:x},confirm:{cmd:x},key:{cmd:'key',key:x},click:{cmd:'pointer',button:x}}[a];
  if(!command)return;
  result=await api('action',command);
  if(a==='key'||a==='click')return;
 }
 modal.close();notice(a==='restore'?result.result+' windows restored':'Done');await refresh(true);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b&&!b.disabled)act(b.dataset.a).catch(error)});
document.addEventListener('change',e=>{if(e.target.id==='command')$('#layoutOption').hidden=e.target.value!=='layout';
 if(e.target.id==='trigger'){
   const app=e.target.value==='app';$('#appLabel').hidden=!app;$('#delayLabel').hidden=app;
   for(const el of $('#command').options)if(['lock','hide'].includes(el.value))el.disabled=app;
   if($('#command').selectedOptions[0].disabled)$('#command').value='mute';
 }});
modal.oncancel=e=>{if(uploading)e.preventDefault()};
modal.onclick=e=>{if(e.target===modal&&!uploading&&e.target.getBoundingClientRect().top>e.clientY)modal.close()};
document.ondragover=e=>{e.preventDefault();if(state&&!modal.open)document.body.classList.add('drag')};
document.ondragleave=e=>{if(!e.relatedTarget)document.body.classList.remove('drag')};
document.ondrop=e=>{e.preventDefault();document.body.classList.remove('drag');if(state&&!modal.open)chooseFiles(page==='vault','',e.dataTransfer.files)};
window.omniPage=p=>{if(state&&Object.hasOwn(pages,p))act('go:'+p).catch(error)};
window.omniBattery=b=>{battery=b};
navigator.getBattery?.().then(b=>{const update=()=>battery=b.level*100;update();b.onlevelchange=update}).catch(()=>{});
connect().catch(e=>landing(e.message));
setInterval(()=>{if(!document.hidden&&state)refresh()},2300);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state)refresh()});
