/* Colour guide: reads skin/hair/eye colour from selfies -> a seasonal palette (a guide, not a verdict), plus an "does this item suit me?" check. */
import {FilesetResolver,FaceLandmarker,ImageSegmenter} from '../lib/vision_bundle.mjs';
let ctx=null,root=null,store=null,fs=null,lm=null,sg=null,saved=null;
const el=h=>{const d=document.createElement('div');d.innerHTML=h.trim();return d.firstElementChild;};
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
async function getFS(){return fs||(fs=await FilesetResolver.forVisionTasks('./lib'));}
async function getLM(){return lm||(lm=await FaceLandmarker.createFromOptions(await getFS(),{baseOptions:{modelAssetPath:'./models/face_landmarker.task',delegate:'CPU'},runningMode:'IMAGE',numFaces:1}));}
async function getSG(){return sg||(sg=await ImageSegmenter.createFromOptions(await getFS(),{baseOptions:{modelAssetPath:'./models/selfie_multiclass.tflite',delegate:'CPU'},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false}));}

/* ---- colour maths ---- */
const lin=c=>{c/=255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);};
function lab(r,g,b){
  const R=lin(r),G=lin(g),B=lin(b);
  let x=(R*.4124+G*.3576+B*.1805)/.95047,y=R*.2126+G*.7152+B*.0722,z=(R*.0193+G*.1192+B*.9505)/1.08883;
  const f=t=>t>.008856?Math.cbrt(t):7.787*t+16/116;x=f(x);y=f(y);z=f(z);
  return {L:116*y-16,a:500*(x-y),b:200*(y-z)};
}
const hexRGB=h=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
const hexLab=h=>{const [r,g,b]=hexRGB(h);return lab(r,g,b);};
const dE=(p,q)=>Math.hypot(p.L-q.L,p.a-q.a,p.b-q.b);
const toHex=(r,g,b)=>'#'+[r,g,b].map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');

/* ---- 12 seasons: prototype (warmth -1..1, depth 0..1, clarity 0..1), palette, lips, avoid ---- */
const SEASONS={
 'Light Spring':{p:[.5,.1,.5],pal:['#f9d9b6','#fbb98d','#f6a8a0','#f29c7a','#f6e08a','#a9d8a3','#7fcfc4','#8fb8e0'],lips:['#f29a8a','#f48fa0','#e8806e'],avoid:'heavy black, dark burgundy'},
 'True Spring':{p:[.8,.3,.7],pal:['#ffcf6b','#ff9f4a','#ff7b6b','#e8505b','#8fcf5a','#3fbfa0','#4aa8e0','#f4e3a1'],lips:['#f2705a','#ee5b4b','#f48b6a'],avoid:'dusty or greyed tones'},
 'Bright Spring':{p:[.4,.4,.95],pal:['#ff5e7a','#ff8a3d','#ffd23f','#3ddc97','#12b5cb','#3a7bd5','#ff4fa3','#fff1d0'],lips:['#f23c68','#ff5a5a','#e8307a'],avoid:'muted, dusty colours'},
 'Light Summer':{p:[-.5,.1,.35],pal:['#f4d6e0','#e8b8d0','#c9b8e8','#a8c8ee','#a8e0d8','#cfe8b8','#f0e6c8','#d8dce8'],lips:['#e8a0b4','#d98aa8','#f0a8a0'],avoid:'orange, harsh black'},
 'True Summer':{p:[-.7,.3,.4],pal:['#d8a0c0','#b890c8','#7aa0d8','#6ac0c8','#88b8a0','#e8c0d0','#9aa8c0','#dcd0e0'],lips:['#c8688a','#b8587a','#d87a98'],avoid:'orange, golden yellow'},
 'Soft Summer':{p:[-.3,.45,.1],pal:['#b8a0b0','#a0a8c0','#98b8b0','#c0b0a0','#a08898','#8090a8','#b8c8b8','#d8c8c8'],lips:['#b8708a','#a8687a','#c08090'],avoid:'neon, very bright colours'},
 'Soft Autumn':{p:[.3,.5,.1],pal:['#c8a878','#b89870','#a8a070','#98a888','#c08870','#b87868','#d8c098','#8a9090'],lips:['#c0705a','#b86a60','#c88070'],avoid:'icy pastels, stark black'},
 'True Autumn':{p:[.8,.6,.4],pal:['#d88a30','#b86a28','#a05a30','#8a7a30','#6a8a40','#c0452f','#e8b860','#5a7a60'],lips:['#c0503a','#b0402a','#c8683a'],avoid:'cool pinks, icy blue'},
 'Deep Autumn':{p:[.6,.9,.45],pal:['#7a3a20','#a0482a','#b06820','#5a6a30','#2f5a48','#7a2a30','#c88a30','#3a3028'],lips:['#a03a30','#8a2a28','#b04a30'],avoid:'pastels, cool greys'},
 'Deep Winter':{p:[-.6,.9,.7],pal:['#1a1a2a','#3a1a4a','#7a1a3a','#c01a4a','#0a5a6a','#1a4a8a','#e8e8f0','#2a5a3a'],lips:['#a01a4a','#7a1a3a','#c0285a'],avoid:'orange, muted beige'},
 'True Winter':{p:[-.85,.6,.8],pal:['#d01a5a','#6a1a8a','#1a4ac0','#0a8a9a','#e8e8f8','#101018','#1a8a5a','#e04a8a'],lips:['#c8185a','#a8186a','#d82a6a'],avoid:'earthy browns, golden tones'},
 'Bright Winter':{p:[-.4,.5,.95],pal:['#ff2a7a','#9a2ae8','#2a6aff','#00c8d8','#00d890','#ffffff','#111111','#ff5ac8'],lips:['#f01a6a','#e8208a','#ff3a5a'],avoid:'soft, dusty or earthy tones'},
};
function classify(t,v,c){
  const arr=Object.entries(SEASONS).map(([n,s])=>({n,d:Math.hypot((t-s.p[0])*1.2,(v-s.p[1])*1.0,(c-s.p[2])*.8)})).sort((a,b)=>a.d-b.d);
  return arr;
}

/* ---- sampling ---- */
function trimmedMedianRGB(px){ // px: [[r,g,b],...] -> drop darkest/brightest 20%, average the rest
  if(!px.length)return null;
  px.sort((a,b)=>(a[0]*.3+a[1]*.59+a[2]*.11)-(b[0]*.3+b[1]*.59+b[2]*.11));
  const a=Math.floor(px.length*.2),z=Math.ceil(px.length*.8),s=px.slice(a,z)||px;let r=0,g=0,b=0;
  for(const p of s){r+=p[0];g+=p[1];b+=p[2];}const n=s.length||1;return [r/n,g/n,b/n];
}
function brightHalf(px,frac=.5){ // keep the brighter fraction (drops pupil, lashes, shadow)
  if(!px.length)return null;const a=[...px].sort((p,q)=>(p[0]*.3+p[1]*.59+p[2]*.11)-(q[0]*.3+q[1]*.59+q[2]*.11));const s=a.slice(Math.floor(a.length*(1-frac)));let r=0,g=0,b=0;for(const p of s){r+=p[0];g+=p[1];b+=p[2];}const n=s.length||1;return [r/n,g/n,b/n];
}
async function analyse(file){
  const u=URL.createObjectURL(file),im=await loadImg(u),S=Math.min(1,1000/Math.max(im.naturalWidth,im.naturalHeight));
  let c=document.createElement('canvas');c.width=Math.round(im.naturalWidth*S);c.height=Math.round(im.naturalHeight*S);c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);
  const L=await getLM();let r=L.detect(c);
  for(const q of [1,3,2]){if(r.faceLandmarks.length)break;const rc=document.createElement('canvas');rc.width=q%2?c.height:c.width;rc.height=q%2?c.width:c.height;const x=rc.getContext('2d');x.translate(rc.width/2,rc.height/2);x.rotate(q*Math.PI/2);x.drawImage(c,-c.width/2,-c.height/2);const r2=L.detect(rc);if(r2.faceLandmarks.length){r=r2;c=rc;}}
  if(!r.faceLandmarks.length)throw new Error('no face');
  const F=r.faceLandmarks[0],W=c.width,H=c.height,x=c.getContext('2d',{willReadFrequently:true});
  const P=i=>({x:F[i].x*W,y:F[i].y*H});
  const fw=Math.hypot(P(234).x-P(454).x,P(234).y-P(454).y),rad=Math.max(3,fw*.035);
  const patch=(pt,rr)=>{const x0=Math.max(0,Math.round(pt.x-rr)),y0=Math.max(0,Math.round(pt.y-rr)),w=Math.max(2,Math.min(W-x0,Math.round(rr*2))),h=Math.max(2,Math.min(H-y0,Math.round(rr*2)));const d=x.getImageData(x0,y0,w,h).data,o=[];for(let i=0;i<d.length;i+=4)o.push([d[i],d[i+1],d[i+2]]);return o;};
  // lighting: the whites of the eyes are near-white in any light, so use them to correct colour cast and exposure
  let sc=[];
  if(F.length>=478){for(const [ci,co,cn] of [[468,33,133],[473,263,362]]){const c0=P(ci);for(const ck of [co,cn]){const cc=P(ck);sc=sc.concat(patch({x:c0.x+(cc.x-c0.x)*.78,y:c0.y+(cc.y-c0.y)*.78},Math.max(1.5,fw*.012)));}}}
  const white=brightHalf(sc,.4);let gains=[1,1,1],corrected=false;
  if(white&&(white[0]+white[1]+white[2])/3>95){const m=(white[0]+white[1]+white[2])/3,tg=222;gains=white.map(w=>clamp(tg/Math.max(40,w),.65,1.7));corrected=true;void m;}
  // skin: cheeks + forehead
  let sk=[];for(const i of [50,280,205,425,151])sk=sk.concat(patch(P(i),rad));
  let skin=trimmedMedianRGB(sk);
  // eyes: ring inside each iris
  let ey=[];
  if(F.length>=478){for(const [ci,ri] of [[468,469],[473,474]]){const cc=P(ci),ir=Math.hypot(P(ri).x-cc.x,P(ri).y-cc.y);for(let k=0;k<12;k++){const a=k/12*Math.PI*2;ey=ey.concat(patch({x:cc.x+Math.cos(a)*ir*.72,y:cc.y+Math.sin(a)*ir*.72},Math.max(1.5,ir*.14)));}}}
  let eye=brightHalf(ey,.55);
  // hair: pixels where the hair class is confident, above the forehead
  let hair=null;
  try{
    const sres=(await getSG()).segment(c),cm=sres.confidenceMasks;
    if(cm&&cm.length>1){
      const mw=cm[0].width,mh=cm[0].height,hm=cm[1].getAsFloat32Array(),d=x.getImageData(0,0,W,H).data,hp=[];
      const top=Math.min(P(10).y,P(151).y);
      for(let yy=0;yy<H;yy+=2)for(let xx=0;xx<W;xx+=2){
        const mi=Math.min(mh-1,Math.floor(yy/H*mh))*mw+Math.min(mw-1,Math.floor(xx/W*mw));
        if(hm[mi]>.85&&yy<top+fw*.2){const i=(yy*W+xx)*4;hp.push([d[i],d[i+1],d[i+2]]);}
      }
      hair=brightHalf(hp,.65);
      try{sres.close&&sres.close();}catch(e){}
    }
  }catch(e){console.warn('hair',e);}
  const thumb=document.createElement('canvas');const ts=Math.min(1,160/Math.max(W,H));thumb.width=Math.round(W*ts);thumb.height=Math.round(H*ts);thumb.getContext('2d').drawImage(c,0,0,thumb.width,thumb.height);
  const g=v=>v&&v.map((q,i)=>clamp(q*gains[i],0,255));
  return {skin:g(skin),eye:g(eye),hair:g(hair),corrected,thumb:thumb.toDataURL('image/jpeg',.7)};
}
function decide(samples){
  const avg=(k)=>{const a=samples.map(s=>s[k]).filter(Boolean);if(!a.length)return null;return [0,1,2].map(i=>a.reduce((s,p)=>s+p[i],0)/a.length);};
  const skin=avg('skin'),eye=avg('eye'),hair=avg('hair');
  const sl=lab(...skin),hl=hair?lab(...hair):null,el_=eye?lab(...eye):null;
  const hue=Math.atan2(sl.b,sl.a)*180/Math.PI;           // higher = yellower/warmer
  let temp=clamp((hue-58)/10,-1,1);
  if(hl){const hh=Math.atan2(hl.b,hl.a)*180/Math.PI;temp=temp*.75+clamp((hh-62)/25,-1,1)*.25;}
  const Lc=hl?sl.L*.7+hl.L*.3:sl.L;
  const depth=clamp((74-Lc)/26,0,1);
  const contrast=hl?Math.abs(sl.L-hl.L):20,eyeC=el_?Math.hypot(el_.a,el_.b):15;
  const clarity=clamp(contrast/45*.55+eyeC/30*.45,0,1);
  const ranked=classify(temp,depth,clarity);
  return {temp,depth,clarity,ranked,skin:toHex(...skin),eye:eye&&toHex(...eye),hair:hair&&toHex(...hair),conf:clamp((ranked[1].d-ranked[0].d)/.35,0,1)};
}

export async function mount(rootEl,c){ctx=c;root=rootEl;store=c.store;saved=await store.get('kv','colours');render();}
export function unmount(){document.querySelectorAll('.cg-modal').forEach(m=>m.remove());if(root)root.innerHTML='';}
function render(){
  root.innerHTML='';
  const b=el('<div class="tool-pad"></div>');root.appendChild(b);
  b.appendChild(el(`<p class="hint">Take or choose 1–3 selfies in <b>natural daylight</b>, <b>no filter</b> and ideally no makeup. Glow reads your skin, eyes and hair and suggests the colours that tend to suit you. It's a <b>guide</b>: lighting changes results, so trust your mirror too.</p>`));
  const row=el('<div class="row" style="gap:8px"><button class="primary" id="cam" style="flex:1">📷 Take selfie</button><button class="ghost" id="up">Choose photos</button></div>');
  const f1=el('<input type="file" accept="image/*" capture="user" hidden>'),f2=el('<input type="file" accept="image/*" multiple hidden>');
  row.querySelector('#cam').onclick=()=>f1.click();row.querySelector('#up').onclick=()=>f2.click();
  const run=async files=>{if(!files.length)return;ctx.toast('Reading your colours…',4000);const sm=[];for(const f of files.slice(0,3)){try{sm.push(await analyse(f));}catch(e){console.warn(e);}}
    if(!sm.length){ctx.toast('No face found. Try a clearer, front-facing photo.',4000);return;}
    const d=decide(sm);const tops=sm.map(x=>decide([x]).ranked[0].n),fam=n=>n.split(' ').pop(),topFam=fam(d.ranked[0].n),agree=sm.length>1?tops.filter(n=>fam(n)===topFam).length/sm.length:null;saved={id:'colours',result:{tops,agree,n:sm.length,corrected:sm.some(x=>x.corrected),top:d.ranked.slice(0,2).map(x=>x.n),skin:d.skin,eye:d.eye,hair:d.hair,temp:d.temp,depth:d.depth,clarity:d.clarity,conf:d.conf},date:new Date().toISOString().slice(0,10)};await store.keepSafe();await store.put('kv',saved);render();};
  f1.onchange=()=>{const f=[...f1.files];f1.value='';run(f);};f2.onchange=()=>{const f=[...f2.files];f2.value='';run(f);};
  b.appendChild(row);b.appendChild(f1);b.appendChild(f2);
  if(saved)result(b);
}
function result(b){
  const r=saved.result,name=r.manual||r.top[0],s=SEASONS[name],alt=r.manual?r.top[0]:r.top[1];
  const warn=r.manual?'<p class="cg-warn ok">You chose this season yourself. Your photos suggested: '+r.top[0]+'.</p>':(r.n>1&&r.agree<.6)?'<p class="cg-warn">Your photos disagree with each other ('+(r.tops||[]).join(', ')+'). Lighting changes colours a lot, so treat this as a rough guess. Try 2–3 selfies in the same daylight spot, or pick your season yourself below.</p>':r.n===1?'<p class="cg-warn">Only one photo was used. Try 2–3 selfies in daylight for a steadier result.</p>':(r.agree>=.99?'<p class="cg-warn ok">All your photos point to the same season family, which is a good sign.</p>':'<p class="cg-warn">Most of your photos agree, but one differs ('+(r.tops||[]).join(', ')+'). Check the close match too.</p>');
  const word=(v,lo,hi)=>v<-.25?lo:v>.25?hi:'neutral';
  const card=el(`<div class="cg-card"><div class="cg-dots">${[['Skin',r.skin],['Eyes',r.eye],['Hair',r.hair]].filter(x=>x[1]).map(([l,h])=>`<div><i style="background:${h}"></i><span>${l}</span></div>`).join('')}</div>
    <h2>${name}</h2>${warn}<p class="hint" style="margin:0">Also close: <b>${alt}</b></p>
    <p class="hint">${r.corrected?'Lighting was corrected using the whites of your eyes. ':'Could not check the lighting, so treat this as rough. '}Undertone looks <b>${word(r.temp,'cool','warm')}</b> · depth <b>${r.depth<.35?'light':r.depth>.65?'deep':'medium'}</b> · contrast <b>${r.clarity<.4?'soft':r.clarity>.65?'high / clear':'medium'}</b></p>
    <h3>Your colours</h3><div class="cg-pal">${s.pal.map(h=>`<i style="background:${h}"></i>`).join('')}</div>
    <h3>Lip shades to try</h3><div class="cg-pal">${s.lips.map(h=>`<i style="background:${h}"></i>`).join('')}</div>
    <h3>Go easy on</h3><p class="hint" style="margin:0">${s.avoid}</p>
    <h3>Also try the ${alt} palette</h3><div class="cg-pal">${SEASONS[alt].pal.map(h=>`<i style="background:${h}"></i>`).join('')}</div>
    <button class="ghost xl" id="chk">Does this item suit me?</button>
    <h3>Choose your season yourself</h3><select id="pick"><option value="">— pick one —</option>${Object.keys(SEASONS).map(k=>'<option '+(name===k?'selected':'')+'>'+k+'</option>').join('')}</select>
    <button class="link" id="all">Browse all 12 palettes</button><div id="allbox"></div></div>`);
  b.appendChild(card);
  card.querySelector('#chk').onclick=()=>itemCheck(s,alt);
  card.querySelector('#pick').onchange=async e=>{if(!e.target.value)return;saved.result.manual=e.target.value;await store.put('kv',saved);render();};
  card.querySelector('#all').onclick=()=>{const bx=card.querySelector('#allbox');if(bx.innerHTML){bx.innerHTML='';return;}bx.innerHTML=Object.entries(SEASONS).map(([k,v])=>'<h3>'+k+'</h3><div class="cg-pal">'+v.pal.map(h=>'<i style="background:'+h+'"></i>').join('')+'</div>').join('');};
}
function itemCheck(s,alt){
  const m=el(`<div class="wd-modal cg-modal"><div class="card"><h2>Check a colour</h2>
    <p class="hint">Choose a photo of the clothing or makeup, then tap the exact colour.</p>
    <button class="primary xl" id="pick">Choose a photo</button><input type="file" accept="image/*" hidden>
    <canvas id="cv" hidden style="max-width:100%;max-height:34dvh;border-radius:12px;touch-action:none"></canvas>
    <div id="res" class="cg-res" hidden></div><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  const fi=m.querySelector('input'),cv=m.querySelector('canvas'),res=m.querySelector('#res');
  m.querySelector('#x').onclick=()=>m.remove();m.querySelector('#pick').onclick=()=>fi.click();
  fi.onchange=async()=>{const f=fi.files[0];fi.value='';if(!f)return;const u=URL.createObjectURL(f),im=await loadImg(u),S=Math.min(1,700/Math.max(im.naturalWidth,im.naturalHeight));cv.width=Math.round(im.naturalWidth*S);cv.height=Math.round(im.naturalHeight*S);cv.getContext('2d').drawImage(im,0,0,cv.width,cv.height);URL.revokeObjectURL(u);cv.hidden=false;res.hidden=false;res.textContent='Tap the colour you want to check.';};
  cv.onclick=e=>{
    const r=cv.getBoundingClientRect(),x=Math.round((e.clientX-r.left)/r.width*cv.width),y=Math.round((e.clientY-r.top)/r.height*cv.height),rr=6;
    const d=cv.getContext('2d').getImageData(Math.max(0,x-rr),Math.max(0,y-rr),rr*2,rr*2).data;let R=0,G=0,B=0,n=d.length/4;for(let i=0;i<d.length;i+=4){R+=d[i];G+=d[i+1];B+=d[i+2];}
    const hex=toHex(R/n,G/n,B/n),L=lab(R/n,G/n,B/n);
    const best=(pal)=>Math.min(...pal.map(h=>dE(L,hexLab(h))));
    const d1=best(s.pal.concat(s.lips)),d2=best(SEASONS[alt].pal);
    const verdict=d1<16?['Great match','#2f8a55']:d1<28?['Could work','#c47d0a']:d2<18?['Fits your close-match palette','#c47d0a']:['Probably not your best colour','#c0485f'];
    res.innerHTML=`<span class="cg-sw" style="background:${hex}"></span><b style="color:${verdict[1]}">${verdict[0]}</b><div class="hint" style="margin:2px 0">Nearest colour in your palette is ${d1<16?'very close':d1<28?'fairly close':'quite different'}.</div>`;
  };
}
export const SEASON_DATA=SEASONS;
