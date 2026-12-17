/* Pose copy: pick a reference photo, copy its pose with a live overlay + match score + auto-capture. */
import {FilesetResolver,PoseLandmarker} from '../lib/vision_bundle.mjs';
let ctx=null,root=null,store=null,lib=[],imgPose=null,vidPose=null,fileset=null,stream=null,raf=0;
const urls=new Map();
const el=h=>{const d=document.createElement('div');d.innerHTML=h.trim();return d.firstElementChild;};
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});
const CONN=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32],[0,11],[0,12],[15,19],[16,20]];
const LIMBS=[[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[24,26],[26,28],[11,12],[23,24]]; // angles compared
async function getFS(){return fileset||(fileset=await FilesetResolver.forVisionTasks('./lib'));}
async function getImgPose(){if(imgPose)return imgPose;imgPose=await PoseLandmarker.createFromOptions(await getFS(),{baseOptions:{modelAssetPath:'./models/pose_landmarker_lite.task',delegate:'CPU'},runningMode:'IMAGE',numPoses:1});return imgPose;}
async function getVidPose(){if(vidPose)return vidPose;vidPose=await PoseLandmarker.createFromOptions(await getFS(),{baseOptions:{modelAssetPath:'./models/pose_landmarker_lite.task',delegate:'CPU'},runningMode:'VIDEO',numPoses:1});return vidPose;}
const thumbURL=p=>{if(!urls.has(p.id))urls.set(p.id,URL.createObjectURL(p.thumb));return urls.get(p.id);};

export async function mount(rootEl,c){ctx=c;root=rootEl;store=c.store;await refresh();render();}
export function unmount(){stopCam();for(const u of urls.values())URL.revokeObjectURL(u);urls.clear();document.querySelectorAll('.pc-cam').forEach(m=>m.remove());if(root)root.innerHTML='';}
async function refresh(){lib=(await store.all('kv')).filter(x=>x.id.startsWith('pose:')).sort((a,b)=>b.created-a.created);}

function render(){
  root.innerHTML='';
  const b=el(`<div class="tool-pad"><p class="hint">Pick a pose you love (from Pinterest, a screenshot, any photo). Glow draws its outline over your live camera and tells you how close you are. Hold it and the photo is taken for you.</p>
    <button class="primary xl" id="add">＋ Add a reference pose</button><input type="file" accept="image/*" id="f" hidden></div>`);
  const f=b.querySelector('#f');b.querySelector('#add').onclick=()=>f.click();
  f.onchange=async()=>{const file=f.files[0];f.value='';if(file)await addPose(file);};
  root.appendChild(b);
  if(!lib.length){b.appendChild(el('<p class="hint" style="text-align:center;margin-top:18px">No poses yet.</p>'));return;}
  const g=el('<div class="wd-grid out" style="margin-top:12px"></div>');
  lib.forEach(p=>{const d=el(`<button class="wd-item"><img src="${thumbURL(p)}" alt=""><span>${p.name||'Pose'}</span></button>`);d.onclick=()=>poseSheet(p);g.appendChild(d);});
  b.appendChild(g);
}
async function addPose(file){
  ctx.toast('Finding the pose…');
  try{
    const u=URL.createObjectURL(file),im=await loadImg(u),S=Math.min(1,1024/Math.max(im.naturalWidth,im.naturalHeight));
    const c=document.createElement('canvas');c.width=Math.round(im.naturalWidth*S);c.height=Math.round(im.naturalHeight*S);c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);
    const r=(await getImgPose()).detect(c);
    if(!r.landmarks||!r.landmarks[0]){ctx.toast('No body found in that photo. Try one showing more of the person.',4000);return;}
    const lm=r.landmarks[0].map(p=>({x:p.x,y:p.y,v:p.visibility==null?1:p.visibility}));
    const th=document.createElement('canvas'),ts=Math.min(1,520/Math.max(c.width,c.height));th.width=Math.round(c.width*ts);th.height=Math.round(c.height*ts);th.getContext('2d').drawImage(c,0,0,th.width,th.height);
    const thumb=await new Promise(rr=>th.toBlob(rr,'image/jpeg',.85));
    await store.keepSafe();
    await store.put('kv',{id:'pose:'+store.uid(),name:'',lm,thumb,ratio:c.width/c.height,created:Date.now()});
    await refresh();render();ctx.toast('Pose saved ✓');
  }catch(e){console.error(e);ctx.toast('Could not read that photo');}
}
function poseSheet(p){
  const m=el(`<div class="wd-modal"><div class="card"><img class="gp-big" src="${thumbURL(p)}" alt="">
    <input type="text" id="n" placeholder="Name this pose" value="${(p.name||'').replace(/"/g,'&quot;')}">
    <button class="primary xl" id="go">Copy this pose with the camera</button><button class="ghost xl" id="s">Save name</button>
    <button class="link" id="d">Delete pose</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=async()=>{p.name=m.querySelector('#n').value.trim();await store.put('kv',p);m.remove();render();};
  m.querySelector('#d').onclick=async()=>{if(!confirm('Delete this pose?'))return;await store.del('kv',p.id);m.remove();await refresh();render();};
  m.querySelector('#go').onclick=()=>{m.remove();camera(p);};
}

/* ---------- live camera ---------- */
function stopCam(){cancelAnimationFrame(raf);raf=0;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}}
const ang=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const adiff=(a,b)=>{let d=Math.abs(a-b)%(2*Math.PI);return d>Math.PI?2*Math.PI-d:d;};
async function camera(p){
  const o=el(`<div class="pc-cam"><video playsinline muted autoplay></video><canvas class="ov"></canvas>
    <div class="pc-top"><button id="back">‹ Back</button><button id="flip">⟲ Camera</button><button id="ghost" class="on">Outline</button><button id="auto" class="on">Auto-capture</button></div>
    <div class="pc-score"><b id="sc">–</b><span id="hint">Getting the camera ready…</span></div>
    <button class="pc-shot" id="shot" aria-label="Take photo"></button><div class="pc-count" id="cnt" hidden></div></div>`);
  document.body.appendChild(o);
  const v=o.querySelector('video'),cv=o.querySelector('canvas'),cx=cv.getContext('2d');
  let facing='user',mirror=true,showOut=true,auto=true,holdSince=0,busy=false,lastT=0,live=null,done=false;
  const hint=o.querySelector('#hint'),sc=o.querySelector('#sc'),cnt=o.querySelector('#cnt');
  const close=()=>{done=true;stopCam();o.remove();};
  o.querySelector('#back').onclick=close;
  o.querySelector('#ghost').onclick=e=>{showOut=!showOut;e.target.classList.toggle('on',showOut);};
  o.querySelector('#auto').onclick=e=>{auto=!auto;e.target.classList.toggle('on',auto);};
  async function start(){
    stopCam();
    try{
      stream=window.__fakeStream||await navigator.mediaDevices.getUserMedia({video:{facingMode:facing,width:{ideal:1280},height:{ideal:1280}},audio:false});
      v.srcObject=stream;await v.play();mirror=facing==='user';v.style.transform=mirror?'scaleX(-1)':'';
      hint.textContent='Step back so your whole body is in view';
    }catch(e){hint.textContent='Camera not available. Allow camera access, or use your phone camera app.';}
  }
  o.querySelector('#flip').onclick=async()=>{facing=facing==='user'?'environment':'user';await start();};
  await start();
  const det=await getVidPose();
  const toDisp=pt=>({x:mirror?1-pt.x:pt.x,y:pt.y});
  const refLM=p.lm.map(q=>({x:mirror?1-q.x:q.x,y:q.y,v:q.v})); // mirrored with the preview so it reads like a mirror
  function frame(){
    if(done)return;raf=requestAnimationFrame(frame);
    if(!v.videoWidth)return;
    if(cv.width!==v.clientWidth*2||cv.height!==v.clientHeight*2){cv.width=v.clientWidth*2;cv.height=v.clientHeight*2;}
    const t=performance.now();
    if(t-lastT>90&&!busy){lastT=t;try{const r=det.detectForVideo(v,t);live=r.landmarks&&r.landmarks[0]?r.landmarks[0].map(q=>({...toDisp(q),v:q.visibility==null?1:q.visibility})):null;}catch(e){live=null;}}
    // map normalised video coords -> canvas (video is object-fit: cover)
    const W=cv.width,H=cv.height,va=v.videoWidth/v.videoHeight,ca=W/H;let sw=W,sh=H,ox=0,oy=0;
    if(va>ca){sw=H*va;ox=(W-sw)/2;}else{sh=W/va;oy=(H-sh)/2;}
    const P=q=>({x:ox+q.x*sw,y:oy+q.y*sh});
    cx.clearRect(0,0,W,H);
    // fit the reference to the live person (shoulder mid + torso length) so only the pose matters
    let R=refLM;
    if(live&&live[11].v>.4&&live[12].v>.4&&live[23].v>.3){
      const sm=(a)=>({x:(a[11].x+a[12].x)/2,y:(a[11].y+a[12].y)/2}),hm=(a)=>({x:(a[23].x+a[24].x)/2,y:(a[23].y+a[24].y)/2});
      const rs=sm(refLM),rh=hm(refLM),ls=sm(live),lh=hm(live);
      const rl=Math.hypot(rh.x-rs.x,rh.y-rs.y)||1,ll=Math.hypot(lh.x-ls.x,lh.y-ls.y)||1,k=ll/rl;
      R=refLM.map(q=>({x:ls.x+(q.x-rs.x)*k,y:ls.y+(q.y-rs.y)*k,v:q.v}));
    }else{const k=.9;R=refLM.map(q=>({x:.5+(q.x-.5)*k,y:.5+(q.y-.5)*k,v:q.v}));}
    if(showOut){
      cx.lineCap='round';cx.lineWidth=Math.max(6,W*.012);cx.strokeStyle='rgba(240,105,138,.9)';
      for(const [a,b] of CONN){if(R[a].v<.3||R[b].v<.3)continue;const A=P(R[a]),B=P(R[b]);cx.beginPath();cx.moveTo(A.x,A.y);cx.lineTo(B.x,B.y);cx.stroke();}
      cx.fillStyle='rgba(255,255,255,.95)';for(const i of [0,11,12,13,14,15,16,23,24,25,26,27,28]){if(R[i].v<.3)continue;const A=P(R[i]);cx.beginPath();cx.arc(A.x,A.y,W*.012,0,7);cx.fill();}
    }
    // score
    let score=null;
    if(live){
      let tot=0,n=0;
      for(const [a,b] of LIMBS){if(live[a].v<.35||live[b].v<.35||refLM[a].v<.35||refLM[b].v<.35)continue;
        const d=adiff(ang(live[a],live[b]),ang(refLM[a],refLM[b]));tot+=Math.max(0,1-d/(Math.PI/4));n++;}
      if(n>=4)score=Math.round(100*tot/n);
    }
    if(score==null){sc.textContent='–';hint.textContent=live?'Get more of your body in view':'Step into the frame';holdSince=0;cnt.hidden=true;return;}
    sc.textContent=score+'%';
    hint.textContent=score>=85?'Perfect – hold it!':score>=65?'Close – adjust your arms and legs':'Match the pink outline';
    sc.style.color=score>=85?'#2fbf71':score>=65?'#f5a623':'#fff';
    if(auto&&score>=85){
      if(!holdSince)holdSince=t;const left=Math.ceil((1200-(t-holdSince))/400);
      cnt.hidden=false;cnt.textContent=Math.max(1,left);
      if(t-holdSince>1200){holdSince=0;cnt.hidden=true;shoot();}
    }else{holdSince=0;cnt.hidden=true;}
  }
  async function shoot(){
    if(busy)return;busy=true;
    const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;const x=c.getContext('2d');
    if(mirror){x.translate(c.width,0);x.scale(-1,1);}x.drawImage(v,0,0);
    const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.93));
    const f=new File([blob],'pose-'+Date.now()+'.jpg',{type:'image/jpeg'});
    const rv=el(`<div class="wd-modal gp-modal"><div class="card"><img class="gp-big" src="${URL.createObjectURL(blob)}" alt="">
      <button class="primary xl" id="a">Save / Share</button><button class="ghost xl" id="b">Edit in Glow</button><button class="link" id="c">Keep shooting</button></div></div>`);
    document.body.appendChild(rv);rv.style.zIndex=60;
    rv.querySelector('#c').onclick=()=>{rv.remove();busy=false;};
    rv.querySelector('#a').onclick=async()=>{try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}}catch(e){if(e.name==='AbortError')return;}const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=f.name;document.body.appendChild(a);a.click();a.remove();};
    rv.querySelector('#b').onclick=async()=>{const im=await loadImg(URL.createObjectURL(blob));rv.remove();close();ctx.openEditor(im);};
  }
  o.querySelector('#shot').onclick=shoot;
  window.__poseDebug={get live(){return live;},get refLM(){return refLM;}};
  frame();
}
