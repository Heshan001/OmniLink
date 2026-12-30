import {icon} from './icons.js';
const mods={'3':'Ctrl + Alt','5':'Alt + Shift','6':'Ctrl + Shift'};
const positions={left:'Left',right:'Right',above:'Above',below:'Below'};
const choices=[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',...Array.from({length:10},(_,i)=>'F'+(i+1))];
const pref=(k,allowed,fallback)=>allowed.includes(localStorage['desk-'+k])?localStorage['desk-'+k]:fallback;
const config={side:pref('side',Object.keys(positions),'right'),mods:pref('mods',Object.keys(mods),'3'),
 key:pref('key',choices,'K'),follow:localStorage['desk-follow']!=='false',host:localStorage['desk-host']||''};
let role='main',edited=false;
function store(){
 for(const [k,v] of Object.entries(config))localStorage['desk-'+k]=v;
}
function options(values,current){
 return Object.entries(values).map(([k,label])=>`<option value="${k}" ${k===current?'selected':''}>${label}</option>`).join('');
}
function sketch(side){
 return `<div class="deskmap ${side}" aria-label="Second PC ${side} of main PC">
 <div class="screen first"><span>01</span><strong>Main PC</strong></div>
 <div class="cross">${icon('transfer',22)}</div>
 <div class="screen other"><span>02</span><strong>Second PC</strong></div></div>`;
}
export function renderDesk(state,btn,t){
 const s=state.desk;
 if(!state.owner||!s)return '';
 const idle=s.phase==='idle';
 if(!idle)role=s.role;
 if(s.settings)Object.assign(config,s.settings);
 const main=role==='main';
 const end=btn('desk:stop',s.phase==='active'?'Disconnect':'Cancel','','danger');
 const shortcut=mods[config.mods]+' + '+config.key;
 const select=`<div class="tabs deskroles">${btn('desk:main','Main PC','keyboard',main?'picked':'')+btn('desk:second','Second PC','display',main?'':'picked')}</div>`;
 const disabled=s.available?'':'disabled';
 let content='';
 if(idle&&main){
  const found=s.nearby||[],automatic=!edited&&found.length===1;
  const host=automatic?found[0]:config.host;
  content=`<h2>Connect a second PC</h2><p>On the other computer, open Desk Link → Second PC → Allow connection. Enter the address shown there.</p>
   <label>Second PC address<input id="deskhost" value="${t(host)}" placeholder="192.168.1.25" maxlength="15" autocomplete="off"></label>
   ${automatic?'<small>Found a waiting PC. Check this address on its screen before connecting.</small>':
    found.length?'<div class="flex">'+found.map(ip=>btn('desk:choose:'+ip,t(ip))).join('')+'</div>':
    '<small>Looking for waiting PCs on this network. You can also enter an address manually.</small>'}
   <div class="keyheading">${icon('keyboard',18)} Keyboard switch</div>
   <div class="deskkeys"><select aria-label="Shortcut modifiers" id="deskmods">${options(mods,config.mods)}</select><b>+</b>
   <select aria-label="Shortcut key" id="deskkey">${options(Object.fromEntries(choices.map(v=>[v,v])),config.key)}</select></div>
   <label class="option"><input type="checkbox" id="deskfollow" ${config.follow?'checked':''}>Keyboard follows the mouse</label>
   <p>Use the shortcut anytime to switch just the keyboard.</p>
   ${btn('desk:connect','Connect','link','primary deskcta',disabled)}`;
 }else if(idle||s.phase==='waiting'){
  content=`<h2>${idle?'Receive mouse and keyboard input':'Waiting for the main PC'}</h2>
   <p>Open Desk Link on your main computer. Choose Main PC and enter this address.</p>
   <strong class="deskcode">${t(state.ip)}</strong>
   <p>${idle?'For two minutes this PC will announce its availability on the LAN. Both screens must approve.':'Only approve a PC you trust. This address updates automatically if your network changes.'}</p>
   ${idle?btn('desk:wait','Allow connection','link','primary deskcta',disabled):end}`;
 }else if(s.phase==='compare'){
  content=`<h2>Do both codes match?</h2><p>${t(s.peer)} · ${main?'You will control this PC with your mouse and keyboard.':'This computer will be able to move your pointer, click and type.'}</p>
   <strong class="deskcode">${s.code.slice(0,3)} ${s.code.slice(3)}</strong>
   <p>Compare all six digits in person. Cancel if they differ.</p>
   ${s.confirmed?'':`<label class="option"><input type="checkbox" id="deskfiles" checked>Copy dropped files to Desktop</label>
   <label class="option"><input type="checkbox" id="desktext">Share newly copied text</label>
   <p>Both PCs must enable each option. Shared text replaces the other clipboard and may include passwords or codes.</p>`}
   <div class="flex">${end}${s.confirmed?'<small>Waiting for approval…</small>':btn('desk:confirm:'+s.code,'Codes match','','primary')}</div>`;
 }else if(s.phase==='active'){
  const target=v=>v?'Second PC':'Main PC';
  content=`<span class="badge"><i></i>Connected</span><h2>${main?'Main PC':'Second PC'} · ${t(s.peer)}</h2>
    <div class="row option">${icon('mouse',18)} Mouse <b>${target(s.mouse)}</b></div>
    <div class="row option">${icon('keyboard',18)} Keyboard <b>${target(s.keyboard)}</b></div>
    <div class="row option">${icon('display',18)} This PC
     ${btn(s.barHidden?'desk:showBar':'desk:hideBar',s.barHidden?'Show bar':'Hide bar','','soft')}</div>
    <p>${s.barHidden?'The bar is hidden. Sharing stays active. Click the Desk Link tray icon to restore it.':'Hide the top bar on this screen without disconnecting.'}${s.barShortcut?' Toggle with <b>Ctrl + Alt + H</b>.':''}</p>
    ${s.focusNeeded?'<p class="desknotice">Keyboard is local. Press '+shortcut+' to switch before typing.</p>':''}
   <p>${main?'Rest the pointer at the '+({above:'top',below:'bottom'}[config.side]||config.side)+' edge briefly. Move back through the shared edge to return. Switch typing with <b>'+shortcut+'</b>. Check the Desk Link indicator before typing.':'The main PC can send mouse and keyboard input while this session is connected.'}</p>
   <div class="row option">${icon('transfer',18)} Desktop drop <b>${s.files?'On':'Off'}</b></div>
   ${s.files?'<p>Drag files through the blue edge. Release at the green prompt to copy to the other Desktop. You can also drop files on this PC’s Desk Link bar. Hold Shift when dropping to request a move, then confirm on the source PC.</p>':'<p>Reconnect and enable Copy dropped files to Desktop on both PCs.</p>'}
   ${s.transfer?'<strong role="status">'+t(s.transfer)+'</strong>':''}
   <div class="row option">${icon('keyboard',18)} Shared text <b>${s.text?'On':'Off'}</b></div>
   <p>${s.text?'Copy text with Ctrl + C and paste on the other PC with Ctrl + V. Avoid copying secrets.':'Reconnect and select text sharing on both PCs to use Ctrl + C and Ctrl + V across screens.'}</p>${end}`;
 }else content=`<h2>${s.phase==='starting'?'Preparing input controls…':'Connecting…'}</h2><p>Keep both PCs on the same private network.</p>${end}`;
 const map=main?`<h2>Screen position</h2><p>Place the second PC relative to your main display.</p>
 ${sketch(config.side)}
 ${idle?'<div class="deskpositions">'+Object.entries(positions).map(([k,v])=>btn('desk:'+k,v,'',config.side===k?'picked':'','aria-pressed="'+(config.side===k)+'"')).join('')+'</div>':'<b>Second PC · '+positions[config.side]+'</b>'}`:
 `<h2>Shared controls</h2><p>Keep your own Windows desktop and use the other PC’s mouse and keyboard.</p>
 <div class="deskmap single"><div class="screen other"><span>02</span><strong>This PC</strong></div></div>`;
 return `<div class="deskpage">
 ${idle?select:''}
 ${s.reason?'<p class="desknotice" role="alert">'+t(s.reason)+'</p>':''}
 ${!s.available?'<p class="desknotice">Start the Windows host on a private network to connect.</p>':''}
 <div class="deskgrid"><section class="panel glass">${map}</section>
 <section class="panel glass deskform">${content}</section></div>
 <div class="glass deskhelp">${icon('keyboard',20)}<span>End sharing from either PC</span><kbd>Ctrl + Alt + F11</kbd></div></div>`;
}
export function deskEdit(el){
 if(el.id==='deskhost'){config.host=el.value.trim();edited=true}
 else if(el.id==='deskfollow')config.follow=el.checked;
 else if(el.id==='deskmods')config.mods=el.value;
 else if(el.id==='deskkey')config.key=el.value;
 else return;
 store();
}
export async function deskAction(op,code,api){
 if(['main','second'].includes(op)){role=op;edited=false;return}
 if(op==='choose'){config.host=code;edited=true;store();return}
 if(op==='connect'){
  config.host=document.getElementById('deskhost').value.trim();
  store();edited=false;
 }
 if(Object.hasOwn(positions,op)){config.side=op;store();return}
 if(op==='confirm')return api('desk',{op,code,files:document.getElementById('deskfiles')?.checked===true,
  text:document.getElementById('desktext')?.checked===true});
 return api('desk',op==='connect'?{op,...config}:{op,code});
}
