/* Best shot: rank many similar photos by eyes open, sharpness, exposure and head angle. */
import {FilesetResolver,FaceLandmarker} from '../lib/vision_bundle.mjs';
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
let lm=null;
async function getLM(){
  if(lm)return lm;
  const fs=await FilesetResolver.forVisionTasks('./lib');
  lm=await FaceLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:'./models/face_landmarker.task',delegate:'CPU'},runningMode:'IMAGE',numFaces:6,outputFaceBlendshapes:true});
  return lm;
}
const rotC=(src,q)=>{const c=document.createElement('canvas');c.width=q%2?src.height:src.width;c.height=q%2?src.width:src.height;const x=c.getContext('2d');x.translate(c.width/2,c.height/2);x.rotate(q*Math.PI/2);x.drawImage(src,-src.width/2,-src.height/2);return c;};
const bs=(r,i,name)=>{const c=r.faceBlendshapes[i].categories.find(k=>k.categoryName===name);return c?c.score:0;};

function lapVar(ctx,x,y,w,h){
  const S=Math.min(1,256/Math.max(w,h)),cw=Math.max(8,Math.round(w*S)),ch=Math.max(8,Math.round(h*S));
  const t=document.createElement('canvas');t.width=cw;t.height=ch;const tc=t.getContext('2d',{willReadFrequently:true});
  tc.drawImage(ctx.canvas,x,y,w,h,0,0,cw,ch);
  const d=tc.getImageData(0,0,cw,ch).data,g=new Float32Array(cw*ch);
  for(let i=0;i<cw*ch;i++)g[i]=.299*d[i*4]+.587*d[i*4+1]+.114*d[i*4+2];
  let s=0,s2=0,n=0;
  for(let yy=1;yy<ch-1;yy++)for(let xx=1;xx<cw-1;xx++){
    const i=yy*cw+xx,l=4*g[i]-g[i-1]-g[i+1]-g[i-cw]-g[i+cw];s+=l;s2+=l*l;n++;
  }
  const m=s/n;return s2/n-m*m;
}
function meanLuma(ctx,x,y,w,h){
  const d=ctx.getImageData(Math.max(0,x|0),Math.max(0,y|0),Math.max(1,w|0),Math.max(1,h|0)).data;let s=0,n=d.length/4;
  for(let i=0;i<d.length;i+=4)s+=.299*d[i]+.587*d[i+1]+.114*d[i+2];return s/n;
}

async function analyse(file){
  const url=URL.createObjectURL(file),im=new Image();im.src=url;await im.decode();
  const s=Math.min(1,720/Math.max(im.naturalWidth,im.naturalHeight)),W=Math.round(im.naturalWidth*s),H=Math.round(im.naturalHeight*s);
  let c=document.createElement('canvas');c.width=W;c.height=H;c.getContext('2d').drawImage(im,0,0,W,H);
  const L=await getLM();
  let r=L.detect(c),turned=0;
  if(!r.faceLandmarks.length){ // maybe sideways
    for(const q of [1,3,2]){const rc=rotC(c,q),r2=L.detect(rc);if(r2.faceLandmarks.length){r=r2;c=rc;turned=q;break;}}
  }
  const ctx=c.getContext('2d',{willReadFrequently:true});
  const m={file,url,thumb:null,faces:r.faceLandmarks.length,turned};
  // thumbnail
  const th=document.createElement('canvas'),ts=Math.min(1,360/Math.max(c.width,c.height));th.width=Math.round(c.width*ts);th.height=Math.round(c.height*ts);th.getContext('2d').drawImage(c,0,0,th.width,th.height);
  m.thumb=th.toDataURL('image/jpeg',.8);
  if(!m.faces){m.sharp=lapVar(ctx,c.width*.2,c.height*.2,c.width*.6,c.height*.6);m.eyes=null;return m;}
  let eyes=1,smile=0,jaw=0,front=0,luma=0,sharp=0,big=0;
  for(let i=0;i<r.faceLandmarks.length;i++){
    const F=r.faceLandmarks[i];
    let x0=1,y0=1,x1=0,y1=0;for(const p of F){x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);}
    const bw=(x1-x0)*c.width,bh=(y1-y0)*c.height;
    if(bw*bh<big*.25&&i>0)continue; // ignore tiny background faces
    big=Math.max(big,bw*bh);
    const bl=Math.max(bs(r,i,'eyeBlinkLeft'),bs(r,i,'eyeBlinkRight'));
    eyes=Math.min(eyes,1-clamp((bl-.2)/.4,0,1));
    smile=Math.max(smile,(bs(r,i,'mouthSmileLeft')+bs(r,i,'mouthSmileRight'))/2);
    jaw=Math.max(jaw,bs(r,i,'jawOpen'));
    const rr=(F[1].x-F[234].x)/((F[454].x-F[234].x)||1);front=Math.max(front,1-clamp(Math.abs(rr-.5)*3,0,1));
    const px=Math.max(0,x0*c.width-bw*.1),py=Math.max(0,y0*c.height-bh*.1),pw=Math.min(c.width-px,bw*1.2),ph=Math.min(c.height-py,bh*1.2);
    sharp=Math.max(sharp,lapVar(ctx,px,py,pw,ph));luma=Math.max(luma,meanLuma(ctx,px,py,pw,ph));
  }
  Object.assign(m,{eyes,smile,jaw,front,luma,sharp});
  return m;
}

function scoreAll(list,preferSmile){
  const maxS=Math.max(1e-6,...list.map(m=>m.sharp||0));
  for(const m of list){
    const sharpRel=clamp(Math.sqrt((m.sharp||0)/maxS),0,1);
    m.sharpRel=sharpRel;m.tags=[];
    if(m.eyes==null){m.score=Math.round(40*sharpRel);m.tags.push('No face found');continue;}
    const ex=1-clamp(Math.max((70-m.luma)/70,(m.luma-205)/50),0,1);
    let sc=.38*m.eyes+.30*sharpRel+.14*ex+.08*m.front+.05*(1-clamp((m.jaw-.35)/.4,0,1))+.05*(preferSmile?m.smile:1-Math.abs(m.smile-.3));
    sc*=100;
    if(m.eyes<.5){sc=Math.min(sc,45);m.tags.push('Eyes closed');}
    else if(m.eyes<.8)m.tags.push('Half blink');
    if(sharpRel<.6)m.tags.push('Blurry');
    if(m.luma<70)m.tags.push('Too dark');
    if(m.luma>205)m.tags.push('Too bright');
    if(m.jaw>.55)m.tags.push('Mouth open');
    if(m.front<.35)m.tags.push('Turned away');
    m.score=Math.round(clamp(sc,0,99));
  }
  return list.sort((a,b)=>b.score-a.score);
}

let ctx=null,root=null;
export async function mount(el,c){
  ctx=c;root=el;
  el.innerHTML=`
    <div class="tool-pad">
      <p class="hint">Choose a batch of similar photos (burst, retakes, a photoshoot). Glow ranks them by <b>eyes open</b>, <b>sharpness</b>, <b>lighting</b> and <b>head angle</b> and points out the best ones. Nothing leaves your phone.</p>
      <label class="chip-row"><input type="checkbox" id="bsSmile"> Prefer smiling photos</label>
      <button id="bsPick" class="primary xl">Choose photos</button>
      <input type="file" id="bsFile" accept="image/*" multiple hidden>
      <div id="bsProg" class="hint" hidden></div>
      <div id="bsOut"></div>
    </div>`;
  const pick=el.querySelector('#bsPick'),file=el.querySelector('#bsFile'),prog=el.querySelector('#bsProg'),out=el.querySelector('#bsOut'),sm=el.querySelector('#bsSmile');
  let last=[];
  pick.onclick=()=>file.click();
  const render=()=>{
    scoreAll(last,sm.checked);
    out.innerHTML='';
    const best=last[0];
    const card=(m,i)=>{
      const d=document.createElement('button');d.className='bs-card'+(i===0?' best':i<3?' top':'');
      d.innerHTML=`<img src="${m.thumb}" alt=""><span class="bs-score">${m.score}</span>${i===0?'<span class="bs-badge">★ Best</span>':i<3?'<span class="bs-badge sec">#'+(i+1)+'</span>':''}<div class="bs-tags">${m.tags.length?m.tags.map(t=>'<u>'+t+'</u>').join(''):'<u class="ok">Looks good</u>'}</div>`;
      d.onclick=()=>viewer(m);return d;
    };
    if(best){
      const h=document.createElement('h3');h.textContent='Your top picks';out.appendChild(h);
      const g1=document.createElement('div');g1.className='bs-grid top3';last.slice(0,3).forEach((m,i)=>g1.appendChild(card(m,i)));out.appendChild(g1);
      if(last.length>3){const h2=document.createElement('h3');h2.textContent='The rest';out.appendChild(h2);const g=document.createElement('div');g.className='bs-grid';last.slice(3).forEach((m,i)=>g.appendChild(card(m,i+3)));out.appendChild(g);}
    }
  };
  sm.onchange=()=>{if(last.length)render();};
  file.onchange=async()=>{
    const files=[...file.files];file.value='';if(!files.length)return;
    last.forEach(m=>URL.revokeObjectURL(m.url));last=[];out.innerHTML='';prog.hidden=false;pick.disabled=true;
    for(let i=0;i<files.length;i++){
      prog.textContent=`Checking photo ${i+1} of ${files.length}…`;await new Promise(r=>setTimeout(r,20));
      try{last.push(await analyse(files[i]));}catch(e){console.warn('skip',e);}
    }
    prog.hidden=true;pick.disabled=false;
    if(!last.length){ctx.toast('Could not read those photos');return;}
    render();
  };
  function viewer(m){
    const o=document.createElement('div');o.className='bs-view';
    o.innerHTML=`<div class="card"><img src="${m.url}" alt=""><div class="bs-tags big">${(m.tags.length?m.tags:['Looks good']).map(t=>'<u>'+t+'</u>').join('')}</div>
      <button class="primary xl" id="v1">Edit in Glow</button><button class="ghost xl" id="v2">Save / Share original</button><button class="link" id="v3">Close</button></div>`;
    document.body.appendChild(o);
    o.querySelector('#v3').onclick=()=>o.remove();
    o.querySelector('#v1').onclick=async()=>{const im=new Image();im.src=m.url;await im.decode();o.remove();ctx.openEditor(im);};
    o.querySelector('#v2').onclick=async()=>{
      try{if(navigator.canShare&&navigator.canShare({files:[m.file]})){await navigator.share({files:[m.file]});return;}}catch(e){if(e.name==='AbortError')return;}
      const a=document.createElement('a');a.href=m.url;a.download=m.file.name||'photo.jpg';document.body.appendChild(a);a.click();a.remove();
    };
  }
}
export function unmount(){if(root)root.innerHTML='';document.querySelectorAll('.bs-view').forEach(e=>e.remove());}
