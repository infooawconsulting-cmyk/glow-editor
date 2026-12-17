/* Wardrobe screens built on top of wardrobe.js (closet filters, item details, stats, trips, suggestions, try-on, resale). */
import * as X from './wardrobe-extra.js';
import {FilesetResolver,PoseLandmarker} from '../lib/vision_bundle.mjs';
const esc=s=>(s==null?'':String(s)).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
let cat='All',q='',flag='';
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});
const share=async(blob,name,type)=>{const f=new File([blob],name,{type:type||blob.type});try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}}catch(e){if(e.name==='AbortError')return;}const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();};

/* ================= closet ================= */
export function renderCloset(b,W){
  const {el,items,ctx}=W;
  const search=el(`<input type="text" id="q" placeholder="Search: name, brand, colour, tag…" value="${esc(q)}" style="margin-bottom:8px">`);
  b.appendChild(search);
  const c1=el(`<div class="chips">${['All',...X.CATS].map(k=>`<button class="chip ${cat===k?'on':''}" data-k="${k}">${k}</button>`).join('')}</div>`);
  const c2=el(`<div class="chips">${[['','Everything'],['wish','🛍 Wishlist'],['pal','✓ In my palette'],['stale','Not worn in 90 days'],['new','Never worn']].map(([k,l])=>`<button class="chip ${flag===k?'on':''}" data-f="${k}">${l}</button>`).join('')}</div>`);
  c1.onclick=e=>{const k=e.target.closest('.chip');if(k){cat=k.dataset.k;c1.querySelectorAll('.chip').forEach(x=>x.classList.toggle('on',x===k));grid();}};
  c2.onclick=e=>{const k=e.target.closest('.chip');if(k){flag=k.dataset.f;c2.querySelectorAll('.chip').forEach(x=>x.classList.toggle('on',x===k));grid();}};
  b.appendChild(c1);b.appendChild(c2);
  const add=el('<button class="primary xl">＋ Add clothes</button>');
  const fi=el('<input type="file" accept="image/*" multiple hidden>');
  add.onclick=()=>fi.click();
  fi.onchange=async()=>{const fl=[...fi.files];fi.value='';for(const f of fl){await W.addFlow(f,flag==='wish');}await W.refresh();W.render();};
  b.appendChild(add);b.appendChild(fi);
  const holder=el('<div></div>');b.appendChild(holder);
  search.oninput=()=>{q=search.value;grid();};
  function grid(){
    holder.innerHTML='';
    const W2=W.get(); // fresh arrays
    let list=W2.items.filter(i=>flag==='wish'?i.wish:!i.wish);
    if(cat!=='All')list=list.filter(i=>i.cat===cat);
    if(q.trim()){const t=q.trim().toLowerCase();list=list.filter(i=>[i.name,i.brand,i.cat,X.colourName(i.color||'#808080'),(i.tags||[]).join(' '),i.season,i.notes].join(' ').toLowerCase().includes(t));}
    if(flag==='pal'){if(!W2.pal){holder.appendChild(el('<p class="hint" style="text-align:center;margin-top:16px">Do the Colour guide first, then Glow can tell which pieces suit your palette.</p>'));return;}list=list.filter(i=>X.fitsPalette(i.color||'#808080',W2.pal));}
    if(flag==='stale')list=list.filter(i=>X.notWornDays(i)>=90);
    if(flag==='new')list=list.filter(i=>!X.wornDates(i).length);
    if(!list.length){holder.appendChild(el(`<p class="hint" style="text-align:center;margin-top:18px">${W2.items.length?'Nothing matches that.':'Your closet is empty. Add a photo of a piece of clothing, tap it, and Glow cuts it out for you.'}</p>`));return;}
    const g=el('<div class="wd-grid"></div>');
    list.forEach(it=>{
      const fit=W2.pal&&!it.wish&&X.fitsPalette(it.color||'#808080',W2.pal);
      const d=el(`<button class="wd-item"><img src="${W2.itemURL(it)}" alt=""><span>${esc(it.name||it.cat)}</span>${fit?'<i class="wd-badge">✓</i>':''}${(X.wornDates(it).length)?`<i class="wd-worn">${X.wornDates(it).length}×</i>`:''}</button>`);
      d.onclick=()=>itemSheet(it,W);g.appendChild(d);
    });
    holder.appendChild(g);
  }
  grid();
}

/* ================= item details ================= */
export async function itemSheet(it,W){
  const {el,ctx,store}=W;
  if(!it.color){try{const im=await loadImg(W.itemURL(it)),c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext('2d').drawImage(im,0,0);it.color=X.dominantColour(c);}catch(e){}}
  it.tags=it.tags||[];it.worn=it.worn||[];
  const lw=X.lastWorn(it);
  const m=el(`<div class="wd-modal"><div class="card">
    <img class="wd-big" src="${W.itemURL(it)}" alt="">
    <div class="hint" style="margin:2px 0">${it.color?`<span class="cg-sw" style="display:inline-block;width:14px;height:14px;vertical-align:-2px;background:${it.color}"></span> ${X.colourName(it.color)} · `:''}${it.wish?'On your wishlist':`Worn ${it.worn.length}× ${lw?'· last '+lw:''}`}</div>
    <input type="text" id="n" value="${esc(it.name)}" placeholder="Name (e.g. black blazer)">
    <div class="row" style="gap:8px"><select id="c">${X.CATS.map(k=>`<option ${k===it.cat?'selected':''}>${k}</option>`).join('')}</select><select id="se">${X.SEASONS.map(k=>`<option ${k===(it.season||'All year')?'selected':''}>${k}</option>`).join('')}</select></div>
    <div class="row" style="gap:8px"><input type="text" id="br" placeholder="Brand" value="${esc(it.brand)}"><input type="text" id="pr" placeholder="Price (optional)" inputmode="decimal" value="${esc(it.price)}"></div>
    <div class="chips" id="oc">${X.OCCASIONS.map(t=>`<button class="chip ${it.tags.includes(t)?'on':''}" data-t="${t}">${t}</button>`).join('')}</div>
    <textarea id="nt" rows="2" placeholder="Notes (size, fit, care…)">${esc(it.notes)}</textarea>
    <button class="primary xl" id="s">Save</button>
    ${it.wish?'<button class="ghost xl" id="bought">I bought it ✓ (move to closet)</button>':'<button class="ghost xl" id="wore">✓ Wore it today</button>'}
    <button class="ghost xl" id="o">Use in a new outfit</button>
    ${it.wish?'':'<button class="ghost xl" id="sell">Prepare to sell</button>'}
    ${it.wish?`<p class="hint">${W.get().items.filter(o=>!o.wish&&o.cat===it.cat&&X.pairScore(o.color||'#808080',it.color||'#808080')>=.9&&X.colourName(o.color||'#808080')===X.colourName(it.color||'#808080')).length} similar ${it.cat.toLowerCase()} in your closet already.</p>`:''}
    <button class="link" id="d">Delete this item</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('#oc').onclick=e=>{const k=e.target.closest('.chip');if(!k)return;const t=k.dataset.t,i=it.tags.indexOf(t);i>=0?it.tags.splice(i,1):it.tags.push(t);k.classList.toggle('on');};
  const collect=()=>{it.name=m.querySelector('#n').value.trim();it.cat=m.querySelector('#c').value;it.season=m.querySelector('#se').value;it.brand=m.querySelector('#br').value.trim();it.price=m.querySelector('#pr').value.trim();it.notes=m.querySelector('#nt').value.trim();};
  const save=async(close=true)=>{collect();await store.put('items',it);if(close){m.remove();await W.refresh();W.render();}};
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=()=>save(true);
  const wore=m.querySelector('#wore');if(wore)wore.onclick=async()=>{const t=X.today();if(!it.worn.includes(t))it.worn.push(t);await save(true);ctx.toast('Marked as worn today ✓');};
  const bought=m.querySelector('#bought');if(bought)bought.onclick=async()=>{it.wish=false;await save(true);ctx.toast('Moved to your closet ✓');};
  m.querySelector('#o').onclick=async()=>{await save(false);m.remove();W.builder(null,[it.id]);};
  const sell=m.querySelector('#sell');if(sell)sell.onclick=async()=>{await save(false);sellSheet(it,W);};
  m.querySelector('#d').onclick=async()=>{if(!confirm('Delete this item? It will also be removed from saved outfits.'))return;await store.del('items',it.id);m.remove();await W.refresh();W.render();};
}

/* ================= resale helper ================= */
async function sellSheet(it,W){
  const {el,ctx}=W,S=1080,c=document.createElement('canvas');c.width=c.height=S;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,S,S);
  const im=await loadImg(W.itemURL(it)),k=Math.min(S*.86/im.width,S*.86/im.height);x.drawImage(im,(S-im.width*k)/2,(S-im.height*k)/2,im.width*k,im.height*k);
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.92));
  const title=[it.brand,it.name||X.colourName(it.color||'#808080')+' '+it.cat.toLowerCase().replace(/s$/,'')].filter(Boolean).join(' ');
  const txt=`${title}\n\nColour: ${X.colourName(it.color||'#808080')}\nSize: \nCondition: Very good, worn ${it.worn?it.worn.length:0} times\n${it.season&&it.season!=='All year'?'Season: '+it.season+'\n':''}${it.notes?'\n'+it.notes+'\n':''}\nFrom a smoke-free home. Happy to answer questions or send more photos.`;
  const m=el(`<div class="wd-modal"><div class="card"><h2>Ready to sell</h2><img class="gp-big" src="${URL.createObjectURL(blob)}" alt="">
    <textarea id="t" rows="9">${esc(txt)}</textarea><button class="primary xl" id="a">Share the photo</button><button class="ghost xl" id="b">Copy the text</button><button class="link" id="c">Close</button></div></div>`);
  document.body.appendChild(m);m.style.zIndex=40;
  m.querySelector('#c').onclick=()=>m.remove();
  m.querySelector('#a').onclick=()=>share(blob,'listing.jpg','image/jpeg');
  m.querySelector('#b').onclick=async()=>{try{await navigator.clipboard.writeText(m.querySelector('#t').value);ctx.toast('Text copied ✓');}catch(e){m.querySelector('#t').select();ctx.toast('Select and copy the text');}};
}

/* ================= stats ================= */
export function renderStats(b,W){
  const {el}=W,W2=W.get(),st=X.stats(W2.items);
  if(!st.total){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:20px">Add some clothes to see your wardrobe stats.</p>'));return;}
  const th=(it)=>`<button class="wd-mini" data-id="${it.id}"><img src="${W2.itemURL(it)}" alt=""><span>${esc(it.name||it.cat)}</span></button>`;
  const max=Math.max(...st.byCat.map(x=>x[1]));
  const box=el(`<div class="st">
    <div class="st-top"><div><b>${st.total}</b><span>pieces</span></div><div><b>${W2.outfits.length}</b><span>outfits</span></div><div><b>${st.never.length}</b><span>never worn</span></div></div>
    <h3>By category</h3>${st.byCat.map(([c,n])=>`<div class="st-bar"><span>${c}</span><i style="width:${n/max*100}%"></i><b>${n}</b></div>`).join('')}
    <h3>Your colours</h3><div class="st-cols">${st.byColour.map(([n,v])=>`<div><i style="background:${v.hex}"></i><span>${n} ${v.n}</span></div>`).join('')}</div>
    ${W2.pal?`<h3>In your palette</h3><p class="hint" style="margin:0">${W2.items.filter(i=>!i.wish&&X.fitsPalette(i.color||'#808080',W2.pal)).length} of ${st.total} pieces fit your ${esc(W2.palName)} colours.</p>`:''}
    ${st.mostWorn.length?`<h3>Most worn</h3><div class="wd-minis">${st.mostWorn.map(th).join('')}</div>`:''}
    ${st.stale.length?`<h3>Not worn in 90+ days</h3><div class="wd-minis">${st.stale.slice(0,12).map(th).join('')}</div>`:''}
    ${st.never.length?`<h3>Never worn</h3><div class="wd-minis">${st.never.slice(0,12).map(th).join('')}</div><p class="hint">Tip: open a piece and tap “Prepare to sell” if you’re ready to let it go.</p>`:''}
  </div>`);
  box.onclick=e=>{const t=e.target.closest('.wd-mini');if(t){const it=W2.items.find(x=>x.id===t.dataset.id);if(it)itemSheet(it,W);}};
  b.appendChild(box);
}

/* ================= suggestions ================= */
const TEMPLATE={Dresses:[.5,.44,.78],Tops:[.36,.3,.58],Outerwear:[.66,.3,.6],Bottoms:[.36,.66,.58],Shoes:[.66,.84,.36],Bags:[.7,.62,.36],Accessories:[.5,.12,.3],Other:[.5,.5,.4]};
export function templateLayout(ids,items){
  return ids.map(id=>{const it=items.find(x=>x.id===id);const t=TEMPLATE[it.cat]||TEMPLATE.Other;return {id,x:t[0],y:t[1],s:t[2],r:0};});
}
export async function suggestSheet(W){
  const {el,ctx}=W;let season='All year',occ='',n=0;
  const m=el(`<div class="wd-modal"><div class="card"><h2>Outfit ideas</h2>
    <div class="chips" id="se">${X.SEASONS.map(s=>`<button class="chip ${s===season?'on':''}" data-v="${s}">${s}</button>`).join('')}</div>
    <div class="chips" id="oc">${[['','Any occasion'],...X.OCCASIONS.map(o=>[o,o])].map(([v,l])=>`<button class="chip ${v===occ?'on':''}" data-v="${v}">${l}</button>`).join('')}</div>
    <div id="res"></div><button class="primary xl" id="go">Shuffle</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#se').onclick=e=>{const k=e.target.closest('.chip');if(k){season=k.dataset.v;m.querySelectorAll('#se .chip').forEach(x=>x.classList.toggle('on',x===k));run();}};
  m.querySelector('#oc').onclick=e=>{const k=e.target.closest('.chip');if(k){occ=k.dataset.v;m.querySelectorAll('#oc .chip').forEach(x=>x.classList.toggle('on',x===k));run();}};
  m.querySelector('#go').onclick=()=>run();
  async function run(){
    const W2=W.get(),res=m.querySelector('#res');res.innerHTML='';
    const sets=X.suggest(W2.items,{season,occasion:occ||null},3);
    if(!sets.length){res.innerHTML='<p class="hint">Not enough pieces for that. You need a top + bottom (or a dress), ideally shoes too. Check seasons and occasion tags.</p>';return;}
    for(const ids of sets){
      const lay=templateLayout(ids,W2.items),cv=document.createElement('canvas');cv.width=270;cv.height=338;const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,270,338);
      for(const L of lay){const it=W2.items.find(i=>i.id===L.id),im=await loadImg(W2.itemURL(it)),w=270*.42*L.s,h=w*im.height/im.width;x.drawImage(im,L.x*270-w/2,L.y*338-h/2,w,h);}
      const row=el(`<button class="wd-sug"></button>`);cv.className='wd-sugc';row.appendChild(cv);row.appendChild(el(`<span>Tap to open in the builder</span>`));
      row.onclick=()=>{m.remove();W.builder(null,[],lay);};res.appendChild(row);
    }
  }
  run();
}

/* ================= trips / packing ================= */
export async function renderTrips(b,W){
  const {el,ctx,store}=W;
  const trips=(await store.all('kv')).filter(x=>x.id.startsWith('trip:')).sort((a,c)=>c.created-a.created);
  const nb=el('<button class="primary xl">＋ Plan a trip</button>');nb.onclick=()=>newTrip(W);b.appendChild(nb);
  if(!trips.length){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:18px">Plan a trip and Glow picks a small set of pieces that all mix and match, plus a packing checklist.</p>'));return;}
  trips.forEach(t=>{const done=t.items.filter(i=>i.done).length+t.extras.filter(i=>i.done).length,tot=t.items.length+t.extras.length;
    const d=el(`<button class="dy-row"><div><b>${esc(t.name)}</b><div class="hint" style="margin:2px 0">${t.days} days · ${done}/${tot} packed</div></div></button>`);d.onclick=()=>tripSheet(t,W);b.appendChild(d);});
}
function newTrip(W){
  const {el,ctx,store}=W;let occ=[],season='All year';
  const m=el(`<div class="wd-modal"><div class="card"><h2>New trip</h2><input type="text" id="n" placeholder="Where to? (e.g. Dubai weekend)">
    <label class="chip-row">Days <input type="number" id="d" min="1" max="30" value="4" style="width:80px"></label>
    <div class="chips" id="se">${X.SEASONS.map(s=>`<button class="chip ${s===season?'on':''}" data-v="${s}">${s}</button>`).join('')}</div>
    <div class="chips" id="oc">${X.OCCASIONS.map(o=>`<button class="chip" data-v="${o}">${o}</button>`).join('')}</div>
    <button class="primary xl" id="go">Pick what to pack</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#se').onclick=e=>{const k=e.target.closest('.chip');if(k){season=k.dataset.v;m.querySelectorAll('#se .chip').forEach(x=>x.classList.toggle('on',x===k));}};
  m.querySelector('#oc').onclick=e=>{const k=e.target.closest('.chip');if(k){const v=k.dataset.v,i=occ.indexOf(v);i>=0?occ.splice(i,1):occ.push(v);k.classList.toggle('on');}};
  m.querySelector('#go').onclick=async()=>{
    const days=Math.max(1,+m.querySelector('#d').value||3),items=X.packList(W.get().items,{days,occasions:occ,season});
    if(!items.length){ctx.toast('Add more clothes to your closet first');return;}
    const trip={id:'trip:'+store.uid(),name:m.querySelector('#n').value.trim()||'My trip',days,created:Date.now(),items:items.map(i=>({id:i.id,done:false})),extras:['Passport / ID','Phone + charger','Toiletries','Makeup bag','Underwear & socks','Medication'].map(t=>({t,done:false}))};
    await store.put('kv',trip);m.remove();W.render();tripSheet(trip,W);
  };
}
function tripSheet(t,W){
  const {el,ctx,store}=W,W2=W.get();
  const m=el(`<div class="wd-modal"><div class="card" style="text-align:left"><h2>${esc(t.name)}</h2><p class="hint">${t.days} days · tick things off as you pack</p>
    <div id="its"></div><h3>Also pack</h3><div id="ex"></div>
    <div class="row" style="gap:8px"><input type="text" id="nx" placeholder="Add something…"><button class="ghost" id="ax">Add</button></div>
    <button class="ghost xl" id="mk">Make these into an outfit board</button><button class="link" id="dl">Delete trip</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  const persist=()=>store.put('kv',t);
  const draw=()=>{
    const its=m.querySelector('#its');its.innerHTML='';
    t.items.forEach((r,i)=>{const it=W2.items.find(x=>x.id===r.id);if(!it)return;const row=el(`<label class="trip-row"><input type="checkbox" ${r.done?'checked':''}><img src="${W2.itemURL(it)}" alt=""><span>${esc(it.name||it.cat)}</span><button class="link" data-i="${i}" style="width:auto;padding:4px 8px">✕</button></label>`);
      row.querySelector('input').onchange=e=>{r.done=e.target.checked;persist();};row.querySelector('button').onclick=ev=>{ev.preventDefault();t.items.splice(i,1);persist();draw();};its.appendChild(row);});
    const ex=m.querySelector('#ex');ex.innerHTML='';
    t.extras.forEach((r,i)=>{const row=el(`<label class="trip-row"><input type="checkbox" ${r.done?'checked':''}><span style="flex:1">${esc(r.t)}</span><button class="link" style="width:auto;padding:4px 8px">✕</button></label>`);
      row.querySelector('input').onchange=e=>{r.done=e.target.checked;persist();};row.querySelector('button').onclick=ev=>{ev.preventDefault();t.extras.splice(i,1);persist();draw();};ex.appendChild(row);});
  };
  draw();
  m.querySelector('#ax').onclick=()=>{const v=m.querySelector('#nx').value.trim();if(!v)return;t.extras.push({t:v,done:false});m.querySelector('#nx').value='';persist();draw();};
  m.querySelector('#mk').onclick=()=>{m.remove();W.builder(null,t.items.map(r=>r.id).slice(0,6));};
  m.querySelector('#x').onclick=()=>{m.remove();W.render();};
  m.querySelector('#dl').onclick=async()=>{if(!confirm('Delete this trip?'))return;await store.del('kv',t.id);m.remove();W.render();};
}

/* ================= try-on: photo of me + auto-place ================= */
let poseDet=null;
async function getPose(){if(poseDet)return poseDet;const fs=await FilesetResolver.forVisionTasks('./lib');poseDet=await PoseLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:'./models/pose_landmarker_lite.task',delegate:'CPU'},runningMode:'IMAGE',numPoses:1});return poseDet;}
/** returns {img, pose} for a chosen file; pose = normalised landmarks or null */
export async function loadPhotoOfMe(file){
  const u=URL.createObjectURL(file),im=await loadImg(u);
  const S=Math.min(1,1400/Math.max(im.naturalWidth,im.naturalHeight)),c=document.createElement('canvas');c.width=Math.round(im.naturalWidth*S);c.height=Math.round(im.naturalHeight*S);c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);
  let pose=null;try{const r=(await getPose()).detect(c);if(r.landmarks&&r.landmarks[0])pose=r.landmarks[0].map(p=>({x:p.x,y:p.y,visibility:p.visibility==null?1:p.visibility}));}catch(e){console.warn(e);}
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));
  return {blob,pose,w:c.width,h:c.height};
}
/** pose landmarks (normalised to the photo) -> canvas pixel landmarks under 'cover' fit */
export function poseToCanvas(pose,pw,ph,CW,CH){
  const s=Math.max(CW/pw,CH/ph),ox=(CW-pw*s)/2,oy=(CH-ph*s)/2;
  return pose.map(p=>({x:ox+p.x*pw*s,y:oy+p.y*ph*s,visibility:p.visibility}));
}
export const autoPlace=X.autoPlace;
