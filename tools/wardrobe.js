/* Wardrobe: closet (tap-to-cut-out), outfit builder, day planner. All stored on the phone (IndexedDB). */
import {FilesetResolver,InteractiveSegmenter} from '../lib/vision_bundle.mjs';
import * as X from './wardrobe-extra.js';
import * as UI from './wardrobe-ui.js';
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const sstep=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
const CATS=['Tops','Bottoms','Dresses','Outerwear','Shoes','Bags','Accessories','Other'];
const BGS=['#ffffff','#fff4f1','#f6ecdd','#e9eef7','#111111','#fbd5dc','#d7f7e8'];
let ctx=null,root=null,store=null,tab='closet',items=[],outfits=[],plans=[],pal=null,palName='';
/** bundle of shared state/helpers for the screens in wardrobe-ui.js */
const W=()=>({ctx,store,el,itemURL,loadImg,addFlow,builder,render:()=>render(),refresh,items,outfits,pal,palName,itemURL,get:()=>({items,outfits,plans,pal,palName,itemURL})});
async function loadPalette(){
  pal=null;palName='';
  try{const col=await store.get('kv','colours');if(col&&col.result){const m=await import('./colours.js');palName=col.result.manual||col.result.top[0];const s=m.SEASON_DATA[palName];if(s)pal=s.pal.concat(s.lips);}}catch(e){console.warn('palette',e);}
}
let seg=null;
const urlOf=new Map();
const itemURL=it=>{if(!urlOf.has(it.id))urlOf.set(it.id,URL.createObjectURL(it.blob));return urlOf.get(it.id);};
const el=(h)=>{const d=document.createElement('div');d.innerHTML=h.trim();return d.firstElementChild;};
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});

async function getSeg(){
  if(seg)return seg;
  const fs=await FilesetResolver.forVisionTasks('./lib');
  seg=await InteractiveSegmenter.createFromOptions(fs,{baseOptions:{modelAssetPath:'./models/interactive_segmentation.task',delegate:'CPU'}});
  return seg;
}
/* ---- cut-out helpers ---- */
function cropAlpha(c,pad=6){
  const w=c.width,h=c.height,d=c.getContext('2d').getImageData(0,0,w,h).data;
  let x0=w,y0=h,x1=0,y1=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(d[(y*w+x)*4+3]>25){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<=x0||y1<=y0)return c;
  x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(w-1,x1+pad);y1=Math.min(h-1,y1+pad);
  const o=document.createElement('canvas');o.width=x1-x0+1;o.height=y1-y0+1;o.getContext('2d').drawImage(c,x0,y0,o.width,o.height,0,0,o.width,o.height);return o;
}
function applyMask(base,mask,mw,mh){ // mask float 0..1 (mw×mh) -> canvas with alpha
  const w=base.width,h=base.height,c=document.createElement('canvas');c.width=w;c.height=h;
  const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(base,0,0);
  const id=x.getImageData(0,0,w,h),d=id.data;
  for(let y=0;y<h;y++){
    const fy=y*(mh-1)/(h-1||1),y0=fy|0,y1=Math.min(mh-1,y0+1),wy=fy-y0;
    for(let xx=0;xx<w;xx++){
      const fx=xx*(mw-1)/(w-1||1),x0=fx|0,x1=Math.min(mw-1,x0+1),wx=fx-x0;
      const m=(mask[y0*mw+x0]*(1-wx)+mask[y0*mw+x1]*wx)*(1-wy)+(mask[y1*mw+x0]*(1-wx)+mask[y1*mw+x1]*wx)*wy;
      d[(y*w+xx)*4+3]=sstep(.35,.65,m)*255;
    }
  }
  x.putImageData(id,0,0);return c;
}
function autoMask(base){ // plain-background removal: distance from border colour, biggest blob
  const S=Math.min(1,320/Math.max(base.width,base.height)),w=Math.round(base.width*S),h=Math.round(base.height*S);
  const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(base,0,0,w,h);
  const d=x.getImageData(0,0,w,h).data;
  const bd=[];for(let i=0;i<w;i++){bd.push(i*4,((h-1)*w+i)*4);}for(let j=0;j<h;j++){bd.push(j*w*4,(j*w+w-1)*4);}
  const med=k=>{const a=bd.map(i=>d[i+k]).sort((p,q)=>p-q);return a[a.length>>1];};
  const br=med(0),bg=med(1),bb=med(2);
  const m=new Uint8Array(w*h);
  for(let i=0;i<w*h;i++){const dr=d[i*4]-br,dg=d[i*4+1]-bg,db=d[i*4+2]-bb;m[i]=Math.sqrt(dr*dr+dg*dg+db*db)>42?1:0;}
  // largest connected component
  const lab=new Int32Array(w*h);let best=0,bestN=0,id=0;const st=[];
  for(let i=0;i<w*h;i++){if(!m[i]||lab[i])continue;id++;let n=0;st.push(i);lab[i]=id;
    while(st.length){const p=st.pop();n++;const px=p%w,py=(p/w)|0;
      for(const q of [px>0?p-1:-1,px<w-1?p+1:-1,py>0?p-w:-1,py<h-1?p+w:-1]){if(q>=0&&m[q]&&!lab[q]){lab[q]=id;st.push(q);}}}
    if(n>bestN){bestN=n;best=id;}}
  const f=new Float32Array(w*h);for(let i=0;i<w*h;i++)f[i]=lab[i]===best?1:0;
  // fill holes inside blob: flood background from border, anything else inside = solid
  const out=new Uint8Array(w*h);const q=[];
  for(let i=0;i<w;i++){q.push(i,(h-1)*w+i);}for(let j=0;j<h;j++){q.push(j*w,j*w+w-1);}
  const seen=new Uint8Array(w*h);for(const s of q)if(!f[s])seen[s]=1;
  const stack=q.filter(s=>!f[s]);
  while(stack.length){const p=stack.pop();const px=p%w,py=(p/w)|0;for(const r of [px>0?p-1:-1,px<w-1?p+1:-1,py>0?p-w:-1,py<h-1?p+w:-1]){if(r>=0&&!seen[r]&&!f[r]){seen[r]=1;stack.push(r);}}}
  for(let i=0;i<w*h;i++)f[i]=seen[i]?0:1;
  return {mask:f,mw:w,mh:h,ok:bestN>w*h*.02};
}

/* ---- UI ---- */
export async function mount(rootEl,c){
  ctx=c;root=rootEl;store=c.store;
  await refresh();await loadPalette();render();
}
export function unmount(){for(const u of urlOf.values())URL.revokeObjectURL(u);urlOf.clear();document.querySelectorAll('.wd-modal').forEach(m=>m.remove());if(root)root.innerHTML='';}
async function refresh(){
  items=(await store.all('items')).sort((a,b)=>b.created-a.created);
  outfits=(await store.all('outfits')).sort((a,b)=>b.created-a.created);
  plans=await store.all('plans');
}
function render(){
  root.innerHTML='';
  const tabs=el(`<div class="wd-tabs five">${['closet','outfits','plan','stats','trips'].map(t=>`<button data-t="${t}" class="${tab===t?'on':''}">${{closet:'👗 Closet',outfits:'🧥 Outfits',plan:'📅 Plan',stats:'📊 Stats',trips:'🧳 Trips'}[t]}</button>`).join('')}</div>`);
  tabs.onclick=e=>{const t=e.target.closest('button');if(t){tab=t.dataset.t;render();}};
  root.appendChild(tabs);
  const body=el('<div class="tool-pad"></div>');root.appendChild(body);
  ({closet:renderCloset,outfits:renderOutfits,plan:renderPlan,stats:b=>UI.renderStats(b,W()),trips:b=>UI.renderTrips(b,W())}[tab])(body);
}
/* ===== closet (screens live in wardrobe-ui.js) ===== */
function renderCloset(b){return UI.renderCloset(b,W());}
/* add flow: tap to cut out */
function addFlow(file,wish=false){
  return new Promise(async resolve=>{
    const url=URL.createObjectURL(file);let im;
    try{im=await loadImg(url);}catch(e){ctx.toast('Could not read that photo');resolve();return;}
    const S=Math.min(1,1024/Math.max(im.naturalWidth,im.naturalHeight)),W=Math.round(im.naturalWidth*S),H=Math.round(im.naturalHeight*S);
    const base=document.createElement('canvas');base.width=W;base.height=H;base.getContext('2d').drawImage(im,0,0,W,H);
    let full=null,strokes=[],mode=1,refinable=false; // full = canvas (same size as photo) with alpha
    const m=el(`<div class="wd-modal full"><div class="wd-edit">
      <div class="wd-stage"><canvas id="cv"></canvas><div id="busy2" class="wd-busy" hidden><div class="spin"></div></div></div>
      <p class="hint" id="msg">Tap the piece of clothing to cut it out.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="chip on" id="mAdd" hidden>＋ Add area</button><button class="chip" id="mSub" hidden>－ Remove area</button><button class="chip" id="auto">Auto cut-out</button><button class="chip" id="whole">Keep whole photo</button><button class="chip" id="redo">Start over</button>
      </div>
      <input type="text" id="n" placeholder="Name (e.g. black blazer)"><select id="c">${CATS.map(k=>`<option>${k}</option>`).join('')}</select>
      <label class="chip-row"><input type="checkbox" id="wish" ${wish?'checked':''}> Wishlist item (not owned yet)</label>
      <button class="primary xl" id="save" disabled>Save to closet</button><button class="link" id="skip">Skip this photo</button>
    </div></div>`);
    document.body.appendChild(m);
    const cv=m.querySelector('#cv'),cx=cv.getContext('2d'),msg=m.querySelector('#msg'),busy=m.querySelector('#busy2'),save=m.querySelector('#save'),bAdd=m.querySelector('#mAdd'),bSub=m.querySelector('#mSub');
    cv.width=W;cv.height=H;
    const showBase=()=>{cv.classList.remove('checker');cx.clearRect(0,0,W,H);cx.drawImage(base,0,0);};
    const showResult=()=>{cx.clearRect(0,0,W,H);cx.drawImage(full,0,0);cv.classList.add('checker');save.disabled=false;
      msg.textContent=refinable?'Looks right? Name it and save. Tap to add missing parts, or switch to Remove area and tap what should go.':'Looks right? Name it and save.';
      bAdd.hidden=bSub.hidden=!refinable;};
    showBase();
    const done=()=>{m.remove();URL.revokeObjectURL(url);resolve();};
    m.querySelector('#skip').onclick=done;
    const setMode=k=>{mode=k;bAdd.classList.toggle('on',k===1);bSub.classList.toggle('on',k===2);};
    bAdd.onclick=()=>setMode(1);bSub.onclick=()=>setMode(2);
    m.querySelector('#redo').onclick=()=>{full=null;strokes=[];refinable=false;setMode(1);bAdd.hidden=bSub.hidden=true;showBase();save.disabled=true;msg.textContent='Tap the piece of clothing to cut it out.';};
    m.querySelector('#whole').onclick=()=>{full=base;refinable=false;showResult();};
    m.querySelector('#auto').onclick=()=>{
      busy.hidden=false;setTimeout(()=>{const a=autoMask(base);busy.hidden=true;
        if(!a.ok){msg.textContent='Auto cut-out needs a plain background. Try tapping the item instead.';return;}
        full=applyMask(base,a.mask,a.mw,a.mh);refinable=false;showResult();},30);
    };
    cv.onclick=async e=>{
      if(full&&!refinable)return; // whole-photo / auto results aren't refinable
      const r=cv.getBoundingClientRect(),nx=(e.clientX-r.left)/r.width,ny=(e.clientY-r.top)/r.height;
      busy.hidden=false;msg.textContent='Cutting out…';await new Promise(r=>setTimeout(r,30));
      try{
        const sg=await getSeg();
        if(!base._set){sg.setImage(base);base._set=true;}
        strokes.push({brushMode:mode,point:[{x:nx,y:ny}],isCompleted:true});
        const mk=sg.segment(strokes);
        const mw=mk.width,mh=mk.height;const mask=Float32Array.from(mk.getAsFloat32Array());
        let mx=0;for(let i=0;i<mask.length;i++)if(mask[i]>mx)mx=mask[i];if(mx>1.5)for(let i=0;i<mask.length;i++)mask[i]/=mx;
        // if the first positive tap lands on 'background', the mask is inverted: flip it
        const p0=strokes.find(s=>s.brushMode===1).point[0],tx=Math.min(mw-1,Math.max(0,Math.round(p0.x*mw))),ty=Math.min(mh-1,Math.max(0,Math.round(p0.y*mh)));
        if(mask[ty*mw+tx]<.5)for(let i=0;i<mask.length;i++)mask[i]=1-mask[i];
        full=applyMask(base,mask,mw,mh);refinable=true;showResult();
      }catch(err){console.error(err);strokes.pop();msg.textContent=full?'That tap did not work. Try another spot.':'Could not cut that out. Try Auto cut-out or Keep whole photo.';}
      busy.hidden=true;
    };
    save.onclick=async()=>{
      const result=cropAlpha(full);
      const S2=Math.min(1,900/Math.max(result.width,result.height)),o=document.createElement('canvas');o.width=Math.round(result.width*S2);o.height=Math.round(result.height*S2);o.getContext('2d').drawImage(result,0,0,o.width,o.height);
      const blob=await new Promise(r=>o.toBlob(r,'image/png'));
      await store.keepSafe();
      await store.put('items',{id:store.uid(),name:m.querySelector('#n').value.trim(),cat:m.querySelector('#c').value,blob,created:Date.now(),w:o.width,h:o.height,color:X.dominantColour(o),season:'All year',tags:[],worn:[],brand:'',price:'',notes:'',wish:m.querySelector('#wish').checked});
      ctx.toast('Saved to closet ✓');done();
    };
  });
}
/* ===== outfits ===== */
function renderOutfits(b){
  const nb=el('<button class="primary xl">＋ New outfit</button>');
  nb.onclick=()=>{if(!items.length){ctx.toast('Add some clothes to your closet first');tab='closet';render();return;}builder(null,[]);};
  b.appendChild(nb);
  const sg=el('<button class="ghost xl">✨ Suggest outfits from my closet</button>');
  sg.onclick=()=>{if(items.filter(i=>!i.wish).length<2){ctx.toast('Add more clothes first');return;}UI.suggestSheet(W());};
  b.appendChild(sg);
  if(!outfits.length){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:18px">No outfits yet. Combine pieces from your closet into looks you can plan.</p>'));return;}
  const g=el('<div class="wd-grid out"></div>');
  outfits.forEach(o=>{const url=o.thumb?URL.createObjectURL(o.thumb):'';const d=el(`<button class="wd-item"><img src="${url}" alt=""><span>${o.name||'Outfit'}</span></button>`);d.onclick=()=>builder(o,[]);g.appendChild(d);});
  b.appendChild(g);
}
async function builder(existing,startIds,preLayout){
  const CW=1080,CH=1350;
  const state=existing?JSON.parse(JSON.stringify({bg:existing.bg,layout:existing.layout,pose:existing.pose||null,pw:existing.pw||0,ph:existing.ph||0})):{bg:'#ffffff',layout:[],pose:null,pw:0,ph:0};
  let photoBlob=existing&&existing.photo||null,photoImg=null;
  if(photoBlob){try{photoImg=await loadImg(URL.createObjectURL(photoBlob));}catch(e){photoBlob=null;}}
  const imgs=new Map();
  const getI=async id=>{if(imgs.has(id))return imgs.get(id);const it=items.find(x=>x.id===id);if(!it)return null;const i=await loadImg(itemURL(it));imgs.set(id,i);return i;};
  let selIdx=-1;
  const m=el(`<div class="wd-modal full"><div class="wd-edit">
    <div class="wd-stage"><canvas id="cv" width="${CW}" height="${CH}"></canvas></div>
    <div class="sw" id="bgs"></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:center"><button class="chip" id="ph">📷 Photo of me</button><button class="chip on" id="ap" hidden>✨ Auto-place on me</button><button class="chip" id="rp" hidden>Remove photo</button><button class="chip" id="wt">✓ Wore it today</button></div><input type="file" id="phf" accept="image/*" hidden>
    <div id="ctl" hidden>
      <label class="sl"><div class="t"><span>Size</span><b id="sv"></b></div><input type="range" id="sz" min="10" max="200"></label>
      <label class="sl"><div class="t"><span>Rotate</span><b id="rv"></b></div><input type="range" id="rt" min="-90" max="90"></label>
      <div class="row" style="gap:8px;justify-content:center"><button class="chip" id="fw">Bring front</button><button class="chip" id="bk">Send back</button><button class="chip" id="dl">Remove</button></div>
    </div>
    <h3>Tap to add from closet</h3><div class="wd-strip" id="strip"></div>
    <input type="text" id="nm" placeholder="Outfit name" value="${existing?(existing.name||'').replace(/"/g,'&quot;'):''}">
    <button class="primary xl" id="sv2">Save outfit</button>
    <button class="ghost xl" id="sh">Share picture</button>
    ${existing?'<button class="link" id="del">Delete outfit</button>':''}<button class="link" id="cl">Close</button>
  </div></div>`);
  document.body.appendChild(m);
  const cv=m.querySelector('#cv'),cx=cv.getContext('2d');
  const draw=async(forExport)=>{
    cx.fillStyle=state.bg;cx.fillRect(0,0,CW,CH);
    if(photoImg){const s=Math.max(CW/photoImg.width,CH/photoImg.height),pw=photoImg.width*s,ph=photoImg.height*s;cx.drawImage(photoImg,(CW-pw)/2,(CH-ph)/2,pw,ph);}
    for(let i=0;i<state.layout.length;i++){
      const L=state.layout[i],im=await getI(L.id);if(!im)continue;
      const w=CW*.42*L.s,h=w*im.height/im.width;
      cx.save();cx.translate(L.x*CW,L.y*CH);cx.rotate(L.r*Math.PI/180);cx.drawImage(im,-w/2,-h/2,w,h);
      if(!forExport&&i===selIdx){cx.strokeStyle='#f0698a';cx.lineWidth=5;cx.setLineDash([22,16]);cx.strokeRect(-w/2,-h/2,w,h);}
      cx.restore();
    }
  };
  const sync=()=>{const c=m.querySelector('#ctl');c.hidden=selIdx<0;if(selIdx>=0){const L=state.layout[selIdx];m.querySelector('#sz').value=L.s*100;m.querySelector('#rt').value=L.r;m.querySelector('#sv').textContent=Math.round(L.s*100);m.querySelector('#rv').textContent=Math.round(L.r)+'°';}};
  // background swatches
  const bgs=m.querySelector('#bgs');BGS.forEach(c=>{const b=document.createElement('button');b.style.background=c;b.onclick=async()=>{state.bg=c;await draw();};bgs.appendChild(b);});
  const pc=document.createElement('input');pc.type='color';pc.value=state.bg;pc.oninput=async()=>{state.bg=pc.value;await draw();};bgs.appendChild(pc);
  // strip
  const strip=m.querySelector('#strip');
  items.forEach(it=>{const b=el(`<button><img src="${itemURL(it)}" alt=""></button>`);b.onclick=async()=>{state.layout.push({id:it.id,x:.5,y:.5,s:.7,r:0});selIdx=state.layout.length-1;sync();await draw();};strip.appendChild(b);});
  // start items
  if(preLayout)state.layout.push(...preLayout.map(l=>({...l})));
  for(const id of startIds)state.layout.push({id,x:.5,y:.5,s:.8,r:0});
  state.layout=state.layout.filter(L=>items.some(i=>i.id===L.id));
  await draw();
  // photo of me + auto-place (uses body detection on the photo; plain geometry to place pieces)
  const phb=m.querySelector('#ph'),apb=m.querySelector('#ap'),rpb=m.querySelector('#rp'),phf=m.querySelector('#phf');
  const syncPh=()=>{apb.hidden=!(photoImg&&state.pose);rpb.hidden=!photoImg;};syncPh();
  phb.onclick=()=>phf.click();
  phf.onchange=async()=>{const f=phf.files[0];phf.value='';if(!f)return;ctx.toast('Finding your body in the photo…',3000);
    try{const r=await UI.loadPhotoOfMe(f);photoBlob=r.blob;photoImg=await loadImg(URL.createObjectURL(r.blob));state.pose=r.pose;state.pw=r.w;state.ph=r.h;syncPh();await draw();
      ctx.toast(r.pose?'Now tap “Auto-place on me”':'No body found. You can still place pieces by hand.',3500);}catch(e){console.error(e);ctx.toast('Could not use that photo');}};
  rpb.onclick=async()=>{photoImg=null;photoBlob=null;state.pose=null;syncPh();await draw();};
  apb.onclick=async()=>{
    const lm=UI.poseToCanvas(state.pose,photoImg.width,photoImg.height,CW,CH),list=[];
    for(const L of state.layout){const it=items.find(i=>i.id===L.id),im=await getI(L.id);if(it&&im)list.push({id:it.id,cat:it.cat,w:im.width,h:im.height});}
    if(!list.length){ctx.toast('Add some pieces first');return;}
    state.layout=UI.autoPlace(list,lm,CW,CH);selIdx=-1;sync();await draw();ctx.toast('Placed. Drag or resize to fine-tune.',3000);
  };
  m.querySelector('#wt').onclick=async()=>{
    if(!state.layout.length)return;const t=X.today();
    for(const L of state.layout){const it=items.find(i=>i.id===L.id);if(it){it.worn=it.worn||[];if(!it.worn.includes(t)){it.worn.push(t);await store.put('items',it);}}}
    ctx.toast('Marked as worn today ✓');
  };
  // dragging
  let drag=null;
  const hit=(nx,ny)=>{for(let i=state.layout.length-1;i>=0;i--){const L=state.layout[i],im=imgs.get(L.id);if(!im)continue;const w=L.s*.42,h=w*im.height/im.width*CW/CH;
    const dx=(nx-L.x)*CW,dy=(ny-L.y)*CH,r=-L.r*Math.PI/180,lx=dx*Math.cos(r)-dy*Math.sin(r),ly=dx*Math.sin(r)+dy*Math.cos(r);
    if(Math.abs(lx)<=w*CW/2&&Math.abs(ly)<=h*CH/2)return i;}return -1;};
  cv.addEventListener('pointerdown',async e=>{const r=cv.getBoundingClientRect(),nx=(e.clientX-r.left)/r.width,ny=(e.clientY-r.top)/r.height;selIdx=hit(nx,ny);if(selIdx>=0){drag={dx:state.layout[selIdx].x-nx,dy:state.layout[selIdx].y-ny};cv.setPointerCapture(e.pointerId);}sync();await draw();});
  cv.addEventListener('pointermove',async e=>{if(!drag||selIdx<0)return;const r=cv.getBoundingClientRect();state.layout[selIdx].x=clamp((e.clientX-r.left)/r.width+drag.dx,0,1);state.layout[selIdx].y=clamp((e.clientY-r.top)/r.height+drag.dy,0,1);await draw();});
  cv.addEventListener('pointerup',()=>{drag=null;});cv.addEventListener('pointercancel',()=>{drag=null;});
  m.querySelector('#sz').oninput=async e=>{if(selIdx<0)return;state.layout[selIdx].s=e.target.value/100;sync();await draw();};
  m.querySelector('#rt').oninput=async e=>{if(selIdx<0)return;state.layout[selIdx].r=+e.target.value;sync();await draw();};
  m.querySelector('#fw').onclick=async()=>{if(selIdx<0)return;const [L]=state.layout.splice(selIdx,1);state.layout.push(L);selIdx=state.layout.length-1;await draw();};
  m.querySelector('#bk').onclick=async()=>{if(selIdx<0)return;const [L]=state.layout.splice(selIdx,1);state.layout.unshift(L);selIdx=0;await draw();};
  m.querySelector('#dl').onclick=async()=>{if(selIdx<0)return;state.layout.splice(selIdx,1);selIdx=-1;sync();await draw();};
  m.querySelector('#cl').onclick=()=>m.remove();
  const render2=async()=>{const sel=selIdx;selIdx=-1;await draw(true);const out=document.createElement('canvas');out.width=CW;out.height=CH;out.getContext('2d').drawImage(cv,0,0);selIdx=sel;await draw();return out;};
  m.querySelector('#sv2').onclick=async()=>{
    if(!state.layout.length){ctx.toast('Add at least one piece');return;}
    const full=await render2(),th=document.createElement('canvas');th.width=540;th.height=675;th.getContext('2d').drawImage(full,0,0,540,675);
    const thumb=await new Promise(r=>th.toBlob(r,'image/jpeg',.85));
    await store.keepSafe();
    await store.put('outfits',{id:existing?existing.id:store.uid(),name:m.querySelector('#nm').value.trim()||'Outfit',bg:state.bg,layout:state.layout,thumb,photo:photoBlob,pose:state.pose,pw:state.pw,ph:state.ph,created:existing?existing.created:Date.now()});
    ctx.toast('Outfit saved ✓');m.remove();await refresh();render();
  };
  m.querySelector('#sh').onclick=async()=>{
    const full=await render2(),blob=await new Promise(r=>full.toBlob(r,'image/jpeg',.92)),f=new File([blob],'outfit.jpg',{type:'image/jpeg'});
    try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}}catch(e){if(e.name==='AbortError')return;}
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='outfit.jpg';document.body.appendChild(a);a.click();a.remove();
  };
  const dl=m.querySelector('#del');
  if(dl)dl.onclick=async()=>{if(!confirm('Delete this outfit?'))return;await store.del('outfits',existing.id);m.remove();await refresh();render();};
}
/* ===== plan ===== */
let viewY=new Date().getFullYear(),viewM=new Date().getMonth();
function renderPlan(b){
  const names=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const head=el(`<div class="wd-cal-h"><button id="pm">‹</button><b>${names[viewM]} ${viewY}</b><button id="nm2">›</button></div>`);
  head.querySelector('#pm').onclick=()=>{viewM--;if(viewM<0){viewM=11;viewY--;}render();};
  head.querySelector('#nm2').onclick=()=>{viewM++;if(viewM>11){viewM=0;viewY++;}render();};
  b.appendChild(head);
  const grid=el('<div class="wd-cal"></div>');
  ['M','T','W','T','F','S','S'].forEach(d=>grid.appendChild(el(`<div class="dow">${d}</div>`)));
  const first=new Date(viewY,viewM,1),lead=(first.getDay()+6)%7,days=new Date(viewY,viewM+1,0).getDate();
  for(let i=0;i<lead;i++)grid.appendChild(el('<div></div>'));
  const today=new Date();
  for(let d=1;d<=days;d++){
    const key=`${viewY}-${String(viewM+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const p=plans.find(x=>x.id===key),o=p&&outfits.find(x=>x.id===p.outfitId);
    const isT=today.getFullYear()===viewY&&today.getMonth()===viewM&&today.getDate()===d;
    const cell=el(`<button class="day ${isT?'today':''}"><span>${d}</span>${o&&o.thumb?`<img src="${URL.createObjectURL(o.thumb)}" alt="">`:''}${p&&p.note?'<i>•</i>':''}</button>`);
    cell.onclick=()=>daySheet(key);grid.appendChild(cell);
  }
  b.appendChild(grid);
}
function daySheet(key){
  const p=plans.find(x=>x.id===key)||{id:key,outfitId:null,note:''};
  const m=el(`<div class="wd-modal"><div class="card"><h2>${new Date(key+'T12:00:00').toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long'})}</h2>
    <div class="wd-strip" id="os"></div><input type="text" id="nt" placeholder="Note (event, weather…)" value="${(p.note||'').replace(/"/g,'&quot;')}">
    <div id="warn" class="cg-warn" hidden></div>
    <button class="primary xl" id="s">Save</button><button class="ghost xl" id="wr">✓ Mark this outfit as worn</button><button class="link" id="c">Clear this day</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  const os=m.querySelector('#os');
  const warnEl=m.querySelector('#warn');
  const checkRepeat=o=>{const recent=[];for(const L of (o&&o.layout)||[]){const it=items.find(i=>i.id===L.id);if(!it)continue;
    if((it.worn||[]).some(d=>{const diff=Math.abs((new Date(key+'T12:00:00')-new Date(d+'T12:00:00'))/864e5);return diff>0&&diff<=14;}))recent.push(it.name||it.cat);}
    warnEl.hidden=!recent.length;if(recent.length)warnEl.textContent='You wore '+recent.slice(0,3).join(', ')+(recent.length>3?' and more':'')+' in the last 2 weeks.';};
  checkRepeat(outfits.find(o=>o.id===p.outfitId));
  if(!outfits.length)os.innerHTML='<p class="hint">Create an outfit first.</p>';
  outfits.forEach(o=>{const b=el(`<button class="${p.outfitId===o.id?'on':''}"><img src="${o.thumb?URL.createObjectURL(o.thumb):''}" alt=""></button>`);b.onclick=()=>{p.outfitId=o.id;os.querySelectorAll('button').forEach(x=>x.classList.remove('on'));b.classList.add('on');checkRepeat(o);};os.appendChild(b);});
  m.querySelector('#wr').onclick=async()=>{const o=outfits.find(x=>x.id===p.outfitId);if(!o){ctx.toast('Choose an outfit first');return;}
    for(const L of o.layout){const it=items.find(i=>i.id===L.id);if(it){it.worn=it.worn||[];if(!it.worn.includes(key)){it.worn.push(key);await store.put('items',it);}}}ctx.toast('Marked as worn ✓');};
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=async()=>{p.note=m.querySelector('#nt').value.trim();await store.keepSafe();if(!p.outfitId&&!p.note)await store.del('plans',key);else await store.put('plans',p);m.remove();await refresh();render();};
  m.querySelector('#c').onclick=async()=>{await store.del('plans',key);m.remove();await refresh();render();};
}
