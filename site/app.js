const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const fill={
 windows:'M1 1h10.3v10.3H1zm11.7 0H23v10.3H12.7zM1 12.7h10.3V23H1zm11.7 0H23V23H12.7z',
 apple:'M16.7 12.9c0-2.1 1.7-3.2 1.8-3.3-1-1.5-2.7-1.8-3.2-1.8-1.4-.2-2.7.8-3.4.8s-1.7-.8-2.9-.8C7.5 7.8 6 8.7 5.2 10c-1.6 2.7-.4 6.7 1.1 8.9.7 1 1.5 2.1 2.6 2.1s1.5-.7 2.9-.7c1.3 0 1.8.7 2.9.7s1.9-1 2.6-2.1c.9-1.2 1.2-2.4 1.2-2.5-.1 0-1.8-.8-1.8-3.5ZM14.7 6.3c.6-.8 1.1-1.9 1-3-1 .1-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 2.9 1.1.1 2.2-.6 2.9-1.4Z',
 android:'M17.52 8.62 19.67 4.9a.45.45 0 1 0-.78-.45l-2.18 3.77a13.5 13.5 0 0 0-9.42 0L5.11 4.45a.45.45 0 1 0-.78.45l2.15 3.72A11.37 11.37 0 0 0 .2 18.5h23.6a11.37 11.37 0 0 0-6.28-9.88ZM6.59 15.1a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm10.82 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
 github:'M12 .6a11.65 11.65 0 0 0-3.68 22.7c.58.11.79-.25.79-.56v-2.16c-3.24.71-3.92-1.37-3.92-1.37-.53-1.35-1.29-1.71-1.29-1.71-1.06-.72.08-.71.08-.71 1.17.09 1.79 1.21 1.79 1.21 1.04 1.77 2.72 1.26 3.38.96.1-.75.41-1.26.74-1.55-2.59-.3-5.31-1.29-5.31-5.76 0-1.27.45-2.32 1.2-3.14-.12-.29-.52-1.48.12-3.08 0 0 .98-.32 3.21 1.19a11.23 11.23 0 0 1 5.84 0c2.23-1.51 3.2-1.19 3.2-1.19.65 1.6.25 2.79.13 3.08a4.54 4.54 0 0 1 1.2 3.14c0 4.48-2.73 5.46-5.32 5.75.42.36.79 1.07.79 2.17v3.17c0 .31.21.68.8.56A11.65 11.65 0 0 0 12 .6Z'
};
const lines={
 download:'M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
 right:'m9 6 6 6-6 6',out:'M5 19 18 6M7 6h11v11',arrow:'M3 12h17m-7-7 7 7-7 7',close:'M5 5l14 14m0-14L5 19',
 code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
 shield:'M12 2 3.5 5v6c0 5 4.2 9.2 8.5 11 4.3-1.8 8.5-6 8.5-11V5L12 2Zm-4 10 3 3 5-6',
 menu:'M3 7h18M3 17h18',info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.1',
 play:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M10 8.3l5.8 3.7-5.8 3.7Z',
 activity:'M2 12h5l3-9 4 18 3-9h5',lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
 link:'m10 13 4-4M9 7l3-3a5 5 0 0 1 7 7l-3 3M15 17l-3 3a5 5 0 1 1-7-7l3-3',
 qr:'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h4v4h-5m-4-9h1M3 12h3m6-9v3m0 11v4',
 scan:'M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4M3 16v4q0 1 1 1h4m8 0h4q1 0 1-1v-4M5 12h14',
 transfer:'M3 7h18l-5-5M21 17H3l5 5',monitor:'M2 4h20v13H2zM8 21h8m-4-4v4',
 phone:'M7 2h10q1 0 1 1v18q0 1-1 1H7q-1 0-1-1V3q0-1 1-1M11 18h2',
 file:'M5 2h9l5 5v15H5zM14 2v6h5m-11 5h7m-7 4h5',pause:'M8 5v14m8-14v14',mouse:'M5 10a7 7 0 0 1 14 0v5a7 7 0 1 1-14 0zM12 7v4'
};
const icon=n=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="'+(fill[n]?'currentColor':'none')+'" stroke="'+(fill[n]?'none':'currentColor')+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path fill-rule="evenodd" d="'+(fill[n]||lines[n])+'"/></svg>';
all('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
const menu=$('#menu'),nav=$('#nav');
function toggle(on){menu.setAttribute('aria-expanded',on);menu.innerHTML=icon(on?'close':'menu');nav.classList.toggle('open',on)}
menu.onclick=()=>toggle(!nav.classList.contains('open'));
nav.onclick=()=>toggle(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape')toggle(false)});
const links=all('#nav a');
function highlight(){
 const section=location.pathname.startsWith('/docs')?3:$('#features').getBoundingClientRect().top<190?1:$('#downloads').getBoundingClientRect().top<190?2:0;
 links.forEach((a,i)=>a.classList.toggle('active',section===i));
 document.body.classList.toggle('scrolled',scrollY>20);
}
highlight();addEventListener('scroll',highlight,{passive:true});
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
if($('#sky')){
 const cv=$('#sky'),c=cv.getContext('2d'),art=$('.stage-art');
 let w,h;
 function draw(){
  w=cv.clientWidth;h=cv.clientHeight;
  const d=Math.min(devicePixelRatio,2);
  cv.width=w*d;cv.height=h*d;c.scale(d,d);
  let seed=1002;const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  for(let i=0;i<w*.36;i++){
   let x=w*rand(),y=h*rand(),r=rand()**4*1.35+.25;
   c.fillStyle='rgba(160,197,255,'+((x<w*.43?.23:.66)*rand())+')';
   c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
  }
  for(let i=0;i<38;i++){
   const p=i/38,g=c.createLinearGradient(0,0,w,0);
   g.addColorStop(0,'rgba(66,103,252,.04)');g.addColorStop(.3,'rgba(66,103,252,.015)');
   g.addColorStop(.55,'rgba(40,109,255,.28)');g.addColorStop(.85,'rgba(99,70,232,.18)');g.addColorStop(1,'rgba(162,94,255,.32)');
   c.strokeStyle=g;c.lineWidth=.65;c.beginPath();c.moveTo(0,h*(.63+.23*p));
   c.bezierCurveTo(.35*w,h*(1.09-.07*p),w*.45,h*(.85+.28*p),w*.74,h*(.64+.14*p));
   c.bezierCurveTo(.88*w,h*(.54-.04*p),.94*w,h*(.64-.26*p),w,h*(.45-.22*p));c.stroke();
  }
 }
 new ResizeObserver(draw).observe(cv);draw();
 const orbits=all('.orbits ellipse'),dots=[];
 for(let i=0;i<8;i++){
  const e=document.createElementNS('http://www.w3.org/2000/svg','circle'),path=orbits[i%3];
  e.setAttribute('r',i%3===1?'3':'2');e.setAttribute('transform',path.getAttribute('transform'));
  $('.beads').append(e);dots.push([e,path,path.getTotalLength()]);
 }
 function orbit(t){
  dots.forEach(([e,p,len],i)=>{
   const q=p.getPointAtLength(len*((i*.371+2+t/(30000+i*2900)*(i%2?1:-1)+Math.ceil(t/30000))%1));
   e.setAttribute('cx',q.x);e.setAttribute('cy',q.y);
  });
  if(!reduced.matches&&inView)frame=requestAnimationFrame(orbit);
 }
 let frame,inView=false;
 const redraw=()=>{cancelAnimationFrame(frame);orbit(0)};
 new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;redraw()}).observe(art);
 reduced.onchange=redraw;
 art.onpointermove=e=>{
  if(reduced.matches||e.pointerType!=='mouse')return;
  const b=art.getBoundingClientRect();
  $('.space').style.transform='translate('+((e.clientX-b.left)/b.width-.5)*20+'px,'+((e.clientY-b.top)/b.height-.5)*18+'px)';
 };
 art.onpointerleave=()=>$('.space').style.transform='';
}
if($('#selectors')){
 const modes=[
  ['transfer','QuickSend','Send a video to your PC or several paired devices over Wi-Fi. Large transfers can resume from saved progress.'],
  ['mouse','Desk Link','Move the pointer across the screen edge to control a second Windows PC. Drag a file over or share copied text.'],
  ['phone','RemoteX','Turn your phone into a trackpad, keyboard or media remote. Pause a video from the sofa or advance a slide.']
 ];
 const modal=$('#demo');
 function example(i){
  const monitor=(label,inside)=>'<div class="monitor">'+inside+'<small>'+label+'</small></div>';
  const phone=inside=>'<div class="mini-phone">'+inside+'</div>';
  const desktop=monitor('Windows PC','<img src="/assets/logo.svg" alt="">');
  const art=[
   phone(icon('file')+'<small>Trip.mp4</small>')+'<div class="flying">'+icon('file')+'</div>'+monitor('Windows PC',icon('file')+'<div class="progress"></div>'),
   desktop+monitor('Second PC',icon('windows'))+'<div class="pointer"></div>',
   phone(icon('pause')+'<span>Pause</span>')+monitor('Media player','<div class="video">'+icon('play')+icon('pause')+'</div><div class="progress"></div>')
  ][i];
  return '<div aria-hidden="true" class="example d'+i+'">'+art+'</div>';
 }
 function select(i){
  $('#inline-demo').innerHTML=example(i);
  all('#selectors button').forEach((el,j)=>el.setAttribute('aria-pressed',i===j));
 }
 modes.forEach(([ic,name,txt],i)=>{
  const b=document.createElement('button');
  b.innerHTML=icon(ic)+'<span><strong>'+name+'</strong><span>'+txt+'</span></span>';
  b.onclick=()=>select(i);$('#selectors').append(b);
 });
 select(0);
 function show(i){
  $('#tour').innerHTML=example(i);
  $('#demo-title').textContent=modes[i][1];$('#description').textContent=modes[i][2];
  $('#steps').replaceChildren();
  modes.forEach(([,name],j)=>{
   const el=document.createElement('button');el.setAttribute('aria-label',name);el.setAttribute('aria-pressed',i===j);
   el.onclick=()=>show(j);$('#steps').append(el);
  });
  const last=i===modes.length-1;
  $('#next').innerHTML=(last?'Get OmniLink':'Next')+icon('arrow');
  $('#next').onclick=()=>{if(last){modal.close();location.hash='downloads'}else show(i+1)};
 }
 $('#watch').onclick=()=>{show(0);modal.showModal()};
 $('#dismiss').onclick=()=>modal.close();
 modal.onclick=e=>{if(e.target===modal)modal.close()};
}
if($('.manual')){
 const items=all('.manual article section');
 function index(){
  const current=items.filter(el=>el.getBoundingClientRect().top<160).at(-1)||items[0];
  all('.manual aside a').forEach(a=>a.classList.toggle('chosen',a.hash==='#'+current.id));
 }
 index();addEventListener('scroll',index,{passive:true});
}
