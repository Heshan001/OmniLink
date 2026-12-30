'use strict';
const tabs={home:['Overview','home'],transfer:['Transfers','transfer'],devices:['Devices','devices'],remote:['Remote','remote'],settings:['Settings','settings']};
const $=s=>document.querySelector(s);
let state, page='home', filter='All', clearing=false, expanded=-1;
const send=action=>{
  if(window.HomeActions) HomeActions.perform(action);
  else window.webkit.messageHandlers.dashboard.postMessage(action);
};
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const size=n=>{
  const i=Math.min(4,Math.floor(Math.log10(Math.max(1,n))/3));
  return (n/1000**i).toLocaleString(undefined,{maximumFractionDigits:1})+' '+['B','KB','MB','GB','TB'][i];
};
const button=(a,label,i,style='btn')=>`<button data-a="${a}" class="${style}">${i?icon(i,18):''}${label}</button>`;
const tile=(i,color='')=>`<span class="icon ${color}">${icon(i,21)}</span>`;
const title=(name,extra='')=>`<div class="title"><h2>${name}</h2>${extra}</div>`;
const row=(i,name,detail,action,color='')=>`<button class="row" data-a="${action}">${tile(i,color)}<div><strong>${name}</strong><small>${detail}</small></div>${icon('right',17)}</button>`;
const quick=(a,name,i,color)=>button(a,tile(i,color)+name,null,'glass quick');
const pair=()=>button('pair','Connect to PC','plus','btn primary');
const actions=()=>`<div class="flex">${button('send','Send files','send','btn primary')}${button('waiting','Receive','down')}</div>`;
const path=()=>state.ios?'Files → On My iPhone → OmniLink':'Downloads → OmniLink';
const destination=()=>!state.gallery||state.galleryBlocked?path():state.ios?
  path()+'. Supported photos and videos also go to Photos':
  'Pictures → OmniLink for photos, Movies → OmniLink for videos and Downloads → OmniLink for other files';
function gallerySetting(){
  const label=state.ios?'Save to Photos':'Save to Gallery';
  const hint=state.galleryBlocked?'Photos access is off. Allow it in iPhone Settings → Apps → OmniLink → Photos.':
    state.ios?'Add new photos and videos you accept. Keep originals in Files.':
    'Save incoming photos and videos to Pictures and Movies during nearby and QR transfers.';
  return `<button class="row gallery" data-a="gallery" role="switch" aria-checked="${!!state.gallery}" aria-labelledby="galleryTitle" aria-describedby="galleryHint">
    ${tile('down','teal')}<div><strong id="galleryTitle">${label}</strong><small id="galleryHint">${hint}</small></div>
    <span class="track" aria-hidden="true"></span></button>`;
}
const device=()=>row('phone',esc(state.name),'This phone · '+esc(state.os),'info','teal');
const pc=()=>row('display','Windows PC','Connect to PC','pair');
function historyList(short){
  const entries=state.history.map((x,i)=>({...x,i})).filter(x=>short||filter==='All'||x.direction===filter);
  if(!entries.length)return `<div class="row empty">${tile('folder','violet')}<div><strong>${short||filter==='All'?'No transfers yet':'No '+filter.toLowerCase()+' files'}</strong><p>${state.remember?'Completed transfers appear here.':'Transfer history is off in Settings.'}</p></div></div>`;
  return entries.slice(0,short?3:20).map(x=>{
    const sent=x.direction==='Sent';
    const date=new Date(x.time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const open=expanded===x.i;
    return `<button data-a="file:${x.i}" class="row" aria-expanded="${open}">${tile(sent?'send':'down',sent?'':'teal')}<div><strong${open?' style="white-space:normal"':''}>${esc(x.name)}</strong><small>${x.direction} · ${size(x.bytes)} · ${date}</small>${open?'<small>'+(sent?'Saved on the receiving device':esc(x.location||path()))+'</small>':''}</div>${icon(open?'close':'right',16)}</button>`;
  }).join('');
}
function nearbyPanel(){
  const peers=state.peers||[];
  return '<section class="glass">'+title('Nearby devices · '+peers.length,button('rescan','Refresh','refresh','link'))+
    (peers.map(p=>row(p.kind==='Windows'?'display':'phone',esc(p.name),esc(p.kind+' · '+p.ip),state.ios&&p.id?'send:'+esc(p.id):'send','teal')).join('')||
    '<p>Looking for devices on this Wi-Fi… Keep OmniLink open on each device.</p>')+'</section>';
}
function homePanel(){
  return `<section class="glass hero"><img class="art" src="art.svg" alt="">
  <span class="chip ${state.wifi?'':'off'}">${state.wifi?'Ready to share':'Wi-Fi required'}</span>
  <h2>${esc(state.name)}</h2>
  <div class="sub">${icon('wifi',16)}${esc(state.ip|| (state.wifi?'Wi-Fi connected':'Join Wi-Fi'))}</div>${actions()}</section>
  ${title('Quick actions')}
  <div class="grid">${quick('remote','PC remote','remote','')}${quick('received','Received','folder','violet')}${quick('info','My phone','phone','teal')}${quick('guide','How to','grid','orange')}</div>
  <section class="glass files">${title('Recent transfers',button('transfer','View all',null,'link'))}${historyList(true)}</section>
  ${nearbyPanel()}
  ${activity()}`;
}
function activity(){
  const battery=state.battery>=0?state.battery+'%':'Unavailable';
  return `<section class="glass info">${title('Phone status',button('refresh','Refresh','refresh','link'))}
  <div class="line"><span>Battery</span><b>${battery}</b></div>
  <div class="line"><span>Storage</span><b>${size(state.free)} free</b></div>
  <meter aria-label="Storage used" value="${state.total-state.free}" max="${state.total}"></meter>
  <small>${size(state.total-state.free)} used of ${size(state.total)}</small></section>`;
}
function content(){
  switch(page){
  case 'home':return homePanel();
  case 'waiting':return `<section class="glass panel"><h2>${esc(state.name)}</h2><p>Keep OmniLink open. On the sending device, choose this name under Send nearby. Check the sender and file before you approve the request.</p><p>Files go to ${destination()}.</p>${button('home','Back to Overview','home','btn primary')}</section>
    <section class="glass panel"><h2>Have a phone QR code?</h2><p>Use this only if the sender chose Phone QR.</p>${button('receive','Scan phone QR','qr')}</section>`;
  case 'transfer':return `<section class="glass panel"><h2>QuickSend</h2><p>Choose one or more files, then select nearby phones and PCs. No pairing needed.</p>${actions()}</section>
    <div class="segment">${['All','Sent','Received'].map(f=>button('filter:'+f,f,null,filter===f?'selected':'')).join('')}</div>
    <section class="glass files">${title('Transfer history')}${historyList(false)}</section>
    <section class="glass panel"><h3>Where files are saved</h3><p>${destination()}.</p>${button('guide','Sharing guide','grid')}</section>`;
  case 'devices':return `<section class="glass">${title('This device')}${device()}</section>
    ${nearbyPanel()}
    <section class="glass panel"><h2>Windows PC</h2><p>Pair for remote control and access to the PC workspace.</p>${pair()}</section>`;
  case 'remote':return `<section class="glass panel"><h2>Remote control</h2><p>Pair your phone with OmniLink on Windows to control your PC over Wi-Fi.</p>
    ${button('control','Connect to PC','remote','btn primary')}</section><section class="glass">${title('PC controls')}
    ${row('mouse','Touchpad','Move, click and scroll','control')}
    ${row('keyboard','Keyboard','OmniLink or your phone keyboard','control','violet')}
    ${row('play','Media controls','Playback and volume','control','teal')}
    ${row('lock','Lock PC','Lock your Windows session','control','orange')}</section>`;
  case 'info':return `<section class="glass info">${title(esc(state.name))}<div class="line">System <b>${esc(state.os)}</b></div><div class="line">Wi-Fi <b>${esc(state.ip||(state.wifi?'Connected':'Disconnected'))}</b></div></section>${activity()}`;
  case 'settings':return `<section class="glass">${title('Preferences')}
    ${row(state.dark?'sun':'moon','Appearance',state.dark?'Dark · Switch to light':'Light · Switch to dark','theme','violet')}
    ${gallerySetting()}
    ${row('file','Remember transfers',state.remember?'On · Last 20 files on this phone':'Off · Tap to enable','remember')}
    ${row('folder','Clear history','Keeps your saved files','clear','orange')}
    ${clearing?'<div class="flex">'+button('cancel','Cancel')+button('confirm','Clear history',null,'btn primary')+'</div>':''}</section>
    <section class="glass">${row('phone','My phone','System and storage','info','teal')}${row('grid','How to share','Phones and Windows','guide')}</section>
    <section class="glass">${row('refresh','Check for updates','OmniLink Mobile · v'+esc(state.version),'updates')}</section>`;
  case 'guide':return `<section class="glass"><details open><summary>Send to nearby devices</summary><p>Open OmniLink on the same private Wi-Fi. Tap Send files, choose files or media, then select one or more devices. Each file is approved separately. Check the names before you send. Keep the apps open. For QR transfers, scan one code per file.</p></details>
    <details><summary>Receive a file</summary><p>Approve the incoming request. For a phone QR code, tap Receive → Scan phone QR. Check the name and size before saving. Files go to ${destination()}.</p></details>
    <details><summary>Pair a Windows PC</summary><p>Open Pair device on Windows. On your phone choose Pair PC and scan the computer’s QR code. Check the matching digits before approving. In Remote → Keyboard, choose OmniLink or Phone keyboard. Update the Windows host to 0.7.8 or newer to see both options.</p></details>
    <details><summary>Connection trouble</summary><p>Use the same Wi-Fi, allow camera and local network access, and try a new code. Guest networks may isolate devices.</p></details></section>${actions()}`;
  }
}
function render(){
  document.documentElement.classList.toggle('dark',!!state.dark);
  $('#tools').innerHTML=`<button class="round" aria-label="Change theme" data-a="theme">${icon(state.dark?'sun':'moon',18)}</button>`+button('pair','Pair PC','plus','btn primary');
  const label=tabs[page]?.[0]||(page==='waiting'?'Receive':page==='info'?'My phone':'How to share');
  $('main').innerHTML=`<h1>${label}</h1>`+content();
  $('nav').innerHTML=Object.entries(tabs).map(([id,[title,i]])=>`<button data-a="${id}" ${page===id?'aria-current="page"':''}>${icon(i,21)}${title}</button>`).join('');
}
function go(dest){
  page=dest;expanded=-1;clearing=false;render();window.scrollTo(0,0);
}
window.overview=data=>{state=data;render()};
window.homeBack=()=>{if(page==='home')return false;go('home');return true};
document.addEventListener('click',e=>{
  const a=e.target.closest('button')?.dataset.a;
  if(!a)return;
  if(a==='received'){filter='Received';go('transfer')}
  else if(a.startsWith('filter:')){filter=a.slice(7);expanded=-1;render()}
  else if(a.startsWith('file:')){const id=Number(a.slice(5));expanded=expanded===id?-1:id;render()}
  else if(a==='clear'||a==='cancel'){clearing=a==='clear';render()}
  else if(a in tabs||['guide','info','waiting'].includes(a)){filter='All';go(a)}
  else {clearing=false;send(a)}
});
send('refresh');
