/* Skin diary: aligned daily selfies, notes, products, before/after slider + timelapse, product shelf with expiry. */
import {FilesetResolver,FaceLandmarker} from '../lib/vision_bundle.mjs';
let ctx=null,root=null,store=null,entries=[],prods=[],tab='log',lm=null,timer=0;
const urls=new Map();
const url=e=>{if(!urls.has(e.id))urls.set(e.id,URL.createObjectURL(e.blob));return urls.get(e.id);};
const el=h=>{const d=document.createElement('div');d.innerHTML=h.trim();return d.firstElementChild;};
const esc=s=>(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});
const TAGS=['Clear','Dry','Oily','Breakout','Redness','Irritated','Glowy','Tired'];
const MOODS=['😖','😕','😐','🙂','😍'];
const today=()=>new Date().toISOString().slice(0,10);
async function getLM(){if(lm)return lm;const fs=await FilesetResolver.forVisionTasks('./lib');lm=await FaceLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:'./models/face_landmarker.task',delegate:'CPU'},runningMode:'IMAGE',numFaces:1});return lm;}

export async function mount(rootEl,c){ctx=c;root=rootEl;store=c.store;await refresh();render();}
export function unmount(){clearInterval(timer);for(const u of urls.values())URL.revokeObjectURL(u);urls.clear();document.querySelectorAll('.dy-modal').forEach(m=>m.remove());if(root)root.innerHTML='';}
async function refresh(){
  entries=(await store.all('diary')).sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created);
  prods=(await store.all('kv')).filter(x=>x.id.startsWith('prod:')).sort((a,b)=>a.name.localeCompare(b.name));
}
function render(){
  clearInterval(timer);root.innerHTML='';
  const tabs=el(`<div class="wd-tabs">${[['log','🌿 Log'],['compare','↔ Compare'],['prod','🧴 Products']].map(([k,l])=>`<button data-t="${k}" class="${tab===k?'on':''}">${l}</button>`).join('')}</div>`);
  tabs.onclick=e=>{const b=e.target.closest('button');if(b){tab=b.dataset.t;render();}};
  root.appendChild(tabs);
  const body=el('<div class="tool-pad"></div>');root.appendChild(body);
  ({log:renderLog,compare:renderCompare,prod:renderProds}[tab])(body);
}
/* ---- alignment: eyes level, fixed eye distance & position ---- */
async function align(file){
  const u=URL.createObjectURL(file),im=await loadImg(u),OW=800,OH=1000;
  const S=Math.min(1,1280/Math.max(im.naturalWidth,im.naturalHeight)),W=Math.round(im.naturalWidth*S),H=Math.round(im.naturalHeight*S);
  let src=document.createElement('canvas');src.width=W;src.height=H;src.getContext('2d').drawImage(im,0,0,W,H);URL.revokeObjectURL(u);
  const L=await getLM();let r=L.detect(src),tries=0;
  while(!r.faceLandmarks.length&&tries<3){tries++;const rc=document.createElement('canvas');rc.width=tries%2?H:W;rc.height=tries%2?W:H;const x=rc.getContext('2d');x.translate(rc.width/2,rc.height/2);x.rotate([1,3,2][tries-1]*Math.PI/2);x.drawImage(src,-W/2,-H/2);const r2=L.detect(rc);if(r2.faceLandmarks.length){r=r2;src=rc;break;}}
  const out=document.createElement('canvas');out.width=OW;out.height=OH;const o=out.getContext('2d');o.fillStyle='#ddd';o.fillRect(0,0,OW,OH);
  let aligned=false;
  if(r.faceLandmarks.length){
    const F=r.faceLandmarks[0],sw=src.width,sh=src.height;
    const le={x:(F[33].x+F[133].x)/2*sw,y:(F[33].y+F[133].y)/2*sh},re={x:(F[263].x+F[362].x)/2*sw,y:(F[263].y+F[362].y)/2*sh};
    const dx=re.x-le.x,dy=re.y-le.y,d=Math.hypot(dx,dy),a=Math.atan2(dy,dx),s=OW*.22/d,ex=(le.x+re.x)/2,ey=(le.y+re.y)/2;
    o.save();o.translate(OW*.5,OH*.38);o.rotate(-a);o.scale(s,s);o.translate(-ex,-ey);o.drawImage(src,0,0);o.restore();aligned=true;
  }else{const s=Math.max(OW/src.width,OH/src.height);o.drawImage(src,(OW-src.width*s)/2,(OH-src.height*s)/2,src.width*s,src.height*s);}
  const blob=await new Promise(rr=>out.toBlob(rr,'image/jpeg',.88));
  return {blob,aligned};
}
/* ---- log ---- */
function renderLog(b){
  const tip=el('<p class="hint">Best results: same spot, daylight from a window, no filters, no makeup. Glow lines up your face automatically so photos compare nicely.</p>');
  const row=el('<div class="row" style="gap:8px"><button class="primary" id="cam" style="flex:1">📷 Take selfie</button><button class="ghost" id="up">Choose photo</button></div>');
  const f1=el('<input type="file" accept="image/*" capture="user" hidden>'),f2=el('<input type="file" accept="image/*" hidden>');
  row.querySelector('#cam').onclick=()=>f1.click();row.querySelector('#up').onclick=()=>f2.click();
  const go=async f=>{if(!f)return;ctx.toast('Aligning your photo…');try{const a=await align(f);if(!a.aligned)ctx.toast('No face found – saved without alignment',3500);entrySheet({id:store.uid(),date:today(),blob:a.blob,notes:'',rating:3,tags:[],products:[],created:Date.now()},true);}catch(e){console.error(e);ctx.toast('Could not read that photo');}};
  f1.onchange=()=>{const f=f1.files[0];f1.value='';go(f);};f2.onchange=()=>{const f=f2.files[0];f2.value='';go(f);};
  b.appendChild(tip);b.appendChild(row);b.appendChild(f1);b.appendChild(f2);
  if(!entries.length){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:20px">No entries yet. Add your first selfie to start your skin timeline.</p>'));return;}
  const stat=el(`<p class="hint" style="margin-top:12px">${entries.length} entr${entries.length>1?'ies':'y'} · first ${entries[entries.length-1].date}</p>`);b.appendChild(stat);
  entries.forEach(e=>{
    const d=el(`<button class="dy-row"><img src="${url(e)}" alt=""><div><b>${new Date(e.date+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</b> ${MOODS[(e.rating||3)-1]}<div class="hint" style="margin:2px 0">${(e.tags||[]).join(' · ')||'—'}</div>${e.notes?`<div class="dy-note">${esc(e.notes)}</div>`:''}</div></button>`);
    d.onclick=()=>entrySheet(e,false);b.appendChild(d);
  });
}
function entrySheet(e,isNew){
  const m=el(`<div class="wd-modal dy-modal"><div class="card"><img class="gp-big" src="${isNew?URL.createObjectURL(e.blob):url(e)}" alt="">
    <label class="chip-row">Date <input type="date" id="dt" value="${e.date}"></label>
    <div class="dy-moods">${MOODS.map((x,i)=>`<button data-r="${i+1}" class="${(e.rating||3)===i+1?'on':''}">${x}</button>`).join('')}</div>
    <div class="chips">${TAGS.map(t=>`<button class="chip ${(e.tags||[]).includes(t)?'on':''}" data-t="${t}">${t}</button>`).join('')}</div>
    ${prods.length?`<h3>Products used</h3><div class="chips">${prods.map(p=>`<button class="chip ${(e.products||[]).includes(p.id)?'on':''}" data-p="${p.id}">${esc(p.name)}</button>`).join('')}</div>`:''}
    <textarea id="nt" rows="3" placeholder="Notes (sleep, diet, new product…)">${esc(e.notes)}</textarea>
    <button class="primary xl" id="s">${isNew?'Save entry':'Save changes'}</button>
    ${isNew?'':'<button class="ghost xl" id="sh">Save / Share photo</button><button class="link" id="d">Delete entry</button>'}<button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('.dy-moods').onclick=ev=>{const b=ev.target.closest('button');if(!b)return;e.rating=+b.dataset.r;m.querySelectorAll('.dy-moods button').forEach(x=>x.classList.toggle('on',x===b));};
  m.addEventListener('click',ev=>{const b=ev.target.closest('.chip');if(!b)return;
    if(b.dataset.t){const a=e.tags=e.tags||[],i=a.indexOf(b.dataset.t);i>=0?a.splice(i,1):a.push(b.dataset.t);b.classList.toggle('on');}
    if(b.dataset.p){const a=e.products=e.products||[],i=a.indexOf(b.dataset.p);i>=0?a.splice(i,1):a.push(b.dataset.p);b.classList.toggle('on');}});
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=async()=>{e.date=m.querySelector('#dt').value||today();e.notes=m.querySelector('#nt').value.trim();await store.keepSafe();await store.put('diary',e);m.remove();await refresh();render();ctx.toast('Saved ✓');};
  const sh=m.querySelector('#sh');if(sh)sh.onclick=async()=>{const f=new File([e.blob],'skin-'+e.date+'.jpg',{type:'image/jpeg'});try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}}catch(er){if(er.name==='AbortError')return;}const a=document.createElement('a');a.href=url(e);a.download=f.name;document.body.appendChild(a);a.click();a.remove();};
  const d=m.querySelector('#d');if(d)d.onclick=async()=>{if(!confirm('Delete this entry?'))return;await store.del('diary',e.id);m.remove();await refresh();render();};
}
/* ---- compare ---- */
function renderCompare(b){
  if(entries.length<2){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:20px">Add at least two entries to compare them.</p>'));return;}
  const asc=[...entries].sort((a,c)=>a.date.localeCompare(c.date));
  const opt=sel=>asc.map((e,i)=>`<option value="${e.id}" ${i===sel?'selected':''}>${e.date}</option>`).join('');
  const box=el(`<div><div class="row" style="gap:8px"><select id="a">${opt(0)}</select><select id="b">${opt(asc.length-1)}</select></div>
    <div class="dy-cmp" id="cmp"><img id="ib" alt=""><div class="dy-top" id="top"><img id="ia" alt=""></div><div class="dy-bar" id="bar"><i></i></div><span class="dy-lb l">Before</span><span class="dy-lb r">After</span></div>
    <button class="ghost xl" id="play">▶ Play timelapse</button><div id="tl" class="dy-tl" hidden><img id="tli" alt=""><div class="hint" id="tld" style="text-align:center"></div></div></div>`);
  b.appendChild(box);
  const get=id=>asc.find(e=>e.id===id),ia=box.querySelector('#ia'),ib=box.querySelector('#ib'),top=box.querySelector('#top'),bar=box.querySelector('#bar'),cmp=box.querySelector('#cmp');
  const set=()=>{ia.src=url(get(box.querySelector('#a').value));ib.src=url(get(box.querySelector('#b').value));};
  set();box.querySelector('#a').onchange=set;box.querySelector('#b').onchange=set;
  let pos=.5;const place=()=>{top.style.width=(pos*100)+'%';bar.style.left=(pos*100)+'%';ia.style.width=cmp.clientWidth+'px';};place();
  const mv=ev=>{const r=cmp.getBoundingClientRect();pos=Math.min(1,Math.max(0,(ev.clientX-r.left)/r.width));place();};
  cmp.addEventListener('pointerdown',ev=>{cmp.setPointerCapture(ev.pointerId);mv(ev);cmp._d=true;});
  cmp.addEventListener('pointermove',ev=>{if(cmp._d)mv(ev);});cmp.addEventListener('pointerup',()=>{cmp._d=false;});
  box.querySelector('#play').onclick=()=>{
    const tl=box.querySelector('#tl');tl.hidden=false;let i=0;clearInterval(timer);
    const step=()=>{const e=asc[i%asc.length];box.querySelector('#tli').src=url(e);box.querySelector('#tld').textContent=e.date;i++;};
    step();timer=setInterval(step,700);
  };
}
/* ---- products ---- */
function renderProds(b){
  const add=el('<button class="primary xl">＋ Add a product</button>');
  add.onclick=()=>prodSheet({id:'prod:'+store.uid(),name:'',brand:'',opened:today(),pao:12,created:Date.now()},true);
  b.appendChild(add);
  if(!prods.length){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:18px">Add your skincare and makeup. Glow shows how long each lasts after opening so nothing expires on you.</p>'));return;}
  const now=Date.now();
  prods.map(p=>{const end=new Date(p.opened+'T12:00:00');end.setMonth(end.getMonth()+(+p.pao||12));return {p,end,days:Math.round((end-now)/864e5)};}).sort((a,b)=>a.days-b.days).forEach(({p,end,days})=>{
    const cls=days<0?'bad':days<30?'warn':'ok',txt=days<0?`Expired ${-days} days ago`:days<30?`Use soon: ${days} days left`:`${Math.round(days/30)} months left`;
    const d=el(`<button class="dy-row"><div class="dy-pill ${cls}"></div><div><b>${esc(p.name)}</b>${p.brand?` <span class="hint">${esc(p.brand)}</span>`:''}<div class="hint" style="margin:2px 0">Opened ${p.opened} · ${p.pao} months · <b class="${cls}">${txt}</b></div></div></button>`);
    d.onclick=()=>prodSheet(p,false);b.appendChild(d);
  });
}
function prodSheet(p,isNew){
  const m=el(`<div class="wd-modal dy-modal"><div class="card"><h2>${isNew?'New product':'Product'}</h2>
    <input type="text" id="n" placeholder="Name (e.g. Vitamin C serum)" value="${esc(p.name)}"><input type="text" id="br" placeholder="Brand (optional)" value="${esc(p.brand)}">
    <label class="chip-row">Opened on <input type="date" id="op" value="${p.opened}"></label>
    <label class="chip-row">Good for <select id="pao" style="width:auto">${[3,6,9,12,18,24,36].map(x=>`<option ${x===+p.pao?'selected':''} value="${x}">${x} months</option>`).join('')}</select> after opening</label>
    <button class="primary xl" id="s">Save</button>${isNew?'':'<button class="link" id="d">Delete</button>'}<button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=async()=>{const n=m.querySelector('#n').value.trim();if(!n){ctx.toast('Give it a name');return;}p.name=n;p.brand=m.querySelector('#br').value.trim();p.opened=m.querySelector('#op').value||today();p.pao=+m.querySelector('#pao').value;await store.keepSafe();await store.put('kv',p);m.remove();await refresh();render();};
  const d=m.querySelector('#d');if(d)d.onclick=async()=>{if(!confirm('Delete this product?'))return;await store.del('kv',p.id);m.remove();await refresh();render();};
}
