import {FilesetResolver,FaceLandmarker,ImageSegmenter,PoseLandmarker} from './lib/vision_bundle.mjs';
import {Pipe,FILTERS,makeAdjust,adjustPass,clamp,dist,sstep,freeCanvas} from './engine.js';

const $=s=>document.querySelector(s);
const view=$('#view'),vctx=view.getContext('2d');

/* ============ state ============ */
const DEF={
  master:0,smooth:0,tone:0,glow:0,slim:0,eyeBig:0,nose:0,lipFull:0,waist:0,hips:0,legs:0,eyeBright:0,teeth:0,
  contourA:0,hlA:0,bronzeA:0,tan:0,define:0,flash:0,golden:0,lipA:0,lipColor:'#b5334f',lipGloss:0,blushA:0,blushColor:'#c5735c',shadowA:0,shadowColor:'#9a7468',linerA:0,wing:0,browA:0,
  exposure:0,contrast:0,highlights:0,shadows:0,saturation:0,warmth:0,tint:0,fade:0,sharpen:0,vignette:0,grain:0,
  filter:'none',filterAmt:100,
  bg:'none',bgColor:'#ffffff',bgBlur:75,bgEdge:8,
};
const MW={smooth:.7,tone:.45,glow:.25,eyeBright:.4,teeth:.25,browA:.55,linerA:.4,wing:0,shadowA:.22,blushA:.45,contourA:.9,hlA:.6,bronzeA:.76,golden:1,tan:.3,define:.7,lipGloss:.25,lipFull:.7,slim:0,eyeBig:0,nose:0,waist:0,hips:0,legs:0};
let P={...DEF};
const G0={rot:0,flip:false,angle:0,aspect:'orig',zoom:1,px:0,py:0};
let G={...G0};
let overlays=[],sel=-1,curTab='beauty';

const STAGE={};
['smooth','tone','glow','eyeBright','teeth','lipA','lipColor','lipGloss','blushA','blushColor','shadowA','shadowColor','linerA','wing','browA','contourA','hlA','bronzeA','tan','define','bg','bgColor','bgBlur','bgEdge'].forEach(k=>STAGE[k]=0);
['slim','eyeBig','nose','lipFull','waist','hips','legs'].forEach(k=>STAGE[k]=1);
['exposure','contrast','highlights','shadows','saturation','warmth','tint','fade','sharpen','vignette','grain','filter','filterAmt','flash','golden'].forEach(k=>STAGE[k]=2);

let img=null,pipe=null,det=null,bgImg=null,pixCanvas=null,bufs=[null,null,null],dirty=0,raf=0,showOrig=false;

/* ============ UI helpers ============ */
function toast(msg,ms=2600){const t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),ms);}
function busy(on,txt){$('#busy').hidden=!on;if(txt)$('#busyTxt').textContent=txt;}
const nextFrame=()=>new Promise(r=>{let d=false;const f=()=>{if(!d){d=true;r();}};requestAnimationFrame(()=>setTimeout(f,16));setTimeout(f,120);});

/* ============ models ============ */
let models=null,modelsPromise=null;
async function loadModels(){
  if(modelsPromise)return modelsPromise;
  modelsPromise=(async()=>{
    const fs=await FilesetResolver.forVisionTasks('./lib');
    const base=(p)=>({modelAssetPath:p,delegate:'CPU'});
    const face=await FaceLandmarker.createFromOptions(fs,{baseOptions:base('./models/face_landmarker.task'),runningMode:'IMAGE',numFaces:3});
    const seg=await ImageSegmenter.createFromOptions(fs,{baseOptions:base('./models/selfie_multiclass.tflite'),runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false});
    const pose=await PoseLandmarker.createFromOptions(fs,{baseOptions:base('./models/pose_landmarker_lite.task'),runningMode:'IMAGE',numPoses:1});
    models={face,seg,pose};return models;
  })();
  modelsPromise.then(()=>{$('#modelStatus').textContent='Ready – works offline ✓';},e=>{console.error(e);$('#modelStatus').textContent='Could not load beauty models (basic tools still work)';modelsPromise=null;});
  return modelsPromise;
}

/* biggest face in a canvas, as normalised landmarks */
function bestFace(m,c){
  try{
    const r=m.face.detect(c);let best=null,bs=0,box=null;
    for(const f of r.faceLandmarks||[]){
      let x0=1,x1=0,y0=1,y1=0;for(const p of f){x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);}
      const s=(x1-x0)*(y1-y0);if(s>bs){bs=s;best=f;box={x0,x1,y0,y1};}
    }
    return best?{pts:best.map(p=>({x:p.x,y:p.y})),box}:null;
  }catch(e){console.warn('face',e);return null;}
}
/* look at one square of the full-size photo, enlarged; result is mapped back to whole-photo coordinates */
function faceInSquare(m,full,cx,cy,size){
  const W=full.naturalWidth||full.width,H=full.naturalHeight||full.height,S=640;
  const c=document.createElement('canvas');c.width=c.height=S;
  const x=c.getContext('2d');x.imageSmoothingQuality='high';x.fillStyle='#777';x.fillRect(0,0,S,S);
  const x0=cx-size/2,y0=cy-size/2,k=S/size;x.drawImage(full,-x0*k,-y0*k,W*k,H*k);
  const f=bestFace(m,c);if(!f)return null;
  const mx=v=>(x0+v*size)/W,my=v=>(y0+v*size)/H;
  return{pts:f.pts.map(p=>({x:mx(p.x),y:my(p.y)})),box:{x0:mx(f.box.x0),x1:mx(f.box.x1),y0:my(f.box.y0),y1:my(f.box.y1)}};
}
/* find a face even when it is small in the frame: whole photo, then around the body's head, then tile by tile */
function findFace(m,canvas,full,pose,tiles,upright){
  const W=full.naturalWidth||full.width,H=full.naturalHeight||full.height,long=Math.max(W,H);
  // "upright" drops maps lying on their side (forehead more than 45° off the top)
  const ok=g=>g&&(!upright||Math.abs(Math.atan2((g.pts[10].x-g.pts[152].x)*W,(g.pts[152].y-g.pts[10].y)*H))<Math.PI/4)?g:null;
  let f=ok(bestFace(m,canvas));
  // a small face has to sit where the body's nose is, otherwise the map is probably misplaced
  const onNose=g=>{if(!pose||pose[0].visibility<.6)return true;const n=g.pts[1],w=(g.box.x1-g.box.x0)*W,h=(g.box.y1-g.box.y0)*H;return Math.hypot((n.x-pose[0].x)*W,(n.y-pose[0].y)*H)<Math.max(w,h)*.3;};
  const small=g=>(g.box.x1-g.box.x0)*W<long*.2;
  const doubt=f&&small(f)&&!onNose(f)?f:null;if(doubt)f=null;
  if(!f&&pose){
    const head=pose.slice(0,11),cx=head.reduce((a,p)=>a+p.x,0)/11*W,cy=head.reduce((a,p)=>a+p.y,0)/11*H;
    const ears=Math.hypot((pose[7].x-pose[8].x)*W,(pose[7].y-pose[8].y)*H),sh=Math.hypot((pose[11].x-pose[12].x)*W,(pose[11].y-pose[12].y)*H);
    const size=Math.max(ears*2.6,sh*.9,long*.06);
    for(const k of [1,1.7,.7]){const g=ok(faceInSquare(m,full,cx,cy,size*k));if(g&&onNose(g)){f=g;break;}}
  }
  if(!f&&tiles){
    for(const frac of [.55,.36,.24,.16]){
      const size=long*frac,step=size*.6;let bs=0;
      for(let y=0;y<H;y+=step)for(let x=0;x<W;x+=step){
        let g=faceInSquare(m,full,Math.min(x+size/2,Math.max(W-size/2,W/2)),Math.min(y+size/2,Math.max(H-size/2,H/2)),size);
        g=ok(g);
        if(g){const s=(g.box.x1-g.box.x0)*(g.box.y1-g.box.y0);if(s>bs){bs=s;f=g;}}
      }
      if(f)break;
    }
  }
  if(!f)f=doubt; // nothing better turned up
  if(!f)return null;
  // small in the frame: run again on a close crop so the outline, lips and eyes are placed precisely
  const bw=(f.box.x1-f.box.x0)*W,bh=(f.box.y1-f.box.y0)*H;
  if(Math.max(bw,bh)<long*.45){
    const g=ok(faceInSquare(m,full,(f.box.x0+f.box.x1)/2*W,(f.box.y0+f.box.y1)/2*H,Math.max(bw,bh)*2));
    if(g&&(onNose(g)||!onNose(f)))f=g;
  }
  return f.pts;
}

async function detect(canvas,full=canvas,tiles=false,upright=false){
  const out={};
  let m;try{m=await loadModels();}catch(e){return out;}
  try{
    const r=m.pose.detect(canvas);
    if(r.landmarks&&r.landmarks[0])out.pose=r.landmarks[0].map(p=>({x:p.x,y:p.y,visibility:p.visibility}));
  }catch(e){console.warn('pose',e);}
  const face=findFace(m,canvas,full,out.pose,tiles,upright);if(face)out.face=face;
  try{
    const r=m.seg.segment(canvas);const cm=r.confidenceMasks;
    if(cm&&cm.length>=4){
      const sw=cm[0].width,sh=cm[0].height,n=sw*sh;
      const c0=cm[0].getAsFloat32Array(),c2=cm[2].getAsFloat32Array(),c3=cm[3].getAsFloat32Array();
      const sk=new Float32Array(n),pe=new Float32Array(n);
      for(let i=0;i<n;i++){sk[i]=Math.min(1,c2[i]+c3[i]);pe[i]=sstep(.25,.75,1-c0[i]);}
      out.skinSeg=sk;out.personSeg=pe;out.sw=sw;out.sh=sh;
    }
    try{r.close&&r.close();}catch(e){}
  }catch(e){console.warn('seg',e);}
  return out;
}

/* which quarter-turn (clockwise) puts the person the right way up? The face map and the body model both vote. */
async function uprightTurns(dc){
  let m;try{m=await loadModels();}catch(e){return 0;}
  let best=0,bs=0;
  for(const q of [0,1,2,3]){
    const c=q?rotCanvas(dc,q):dc;let score=0;
    const f=bestFace(m,c);
    if(f){
      const roll=Math.abs(Math.atan2((f.pts[10].x-f.pts[152].x)*c.width,(f.pts[152].y-f.pts[10].y)*c.height))*180/Math.PI;
      if(roll<40)score+=2+(1-roll/40)*.5+Math.min(1,(f.box.x1-f.box.x0)*(f.box.y1-f.box.y0)*4);
    }
    try{
      const p=m.pose.detect(c).landmarks?.[0];
      if(p&&p[11].visibility>.5&&p[12].visibility>.5){
        const dx=((p[11].x+p[12].x)/2-p[0].x)*c.width,dy=((p[11].y+p[12].y)/2-p[0].y)*c.height;
        if(dy>Math.abs(dx))score+=2; // shoulders below the nose
      }
    }catch(e){}
    if(q===0){if(score>=4)return 0;score+=score?.4:0;} // clearly upright already, and ties stay as they are
    if(score>bs){bs=score;best=q;}
  }
  return best;
}

/* ============ loading a photo ============ */
async function openFile(file){
  if(!file)return;
  busy(true,'Opening photo…');await nextFrame();
  try{
    const url=URL.createObjectURL(file);
    const im=new Image();im.decoding='async';im.src=url;await im.decode();
    await setImage(im);
  }catch(e){console.error(e);toast('Could not open that photo');}
  busy(false);
}
/** copy of an image/canvas turned q quarter-turns clockwise, optionally capped to maxLong px */
function rotCanvas(src,q,maxLong){
  const w=src.naturalWidth||src.width,h=src.naturalHeight||src.height;
  const s=maxLong?Math.min(1,maxLong/Math.max(w,h)):1,sw=Math.round(w*s),sh=Math.round(h*s);
  const c=document.createElement('canvas');c.width=q%2?sh:sw;c.height=q%2?sw:sh;
  const x=c.getContext('2d');x.imageSmoothingQuality='high';x.translate(c.width/2,c.height/2);x.rotate(q*Math.PI/2);x.drawImage(src,-sw/2,-sh/2,sw,sh);
  return c;
}
async function setImage(im){
  busy(true,models?'Finding face & body…':'Loading beauty models…');await nextFrame();
  const dc=rotCanvas(im,0,1280);
  const fixed=await uprightTurns(dc);
  const up=fixed?rotCanvas(dc,fixed):dc,full=fixed?rotCanvas(im,fixed,4096):im;
  det=await detect(up,full);
  if(!det.face&&models){ // small, distant face: search the photo piece by piece
    busy(true,'Looking for a face…');await nextFrame();
    const d4=await detect(up,full,true,true);if(d4.face)det=d4;
  }
  if(fixed)im=full;
  img=im;
  const nw=im.naturalWidth||im.width,nh=im.naturalHeight||im.height;
  const sc=Math.min(1,1280/Math.max(nw,nh)),W=Math.round(nw*sc),H=Math.round(nh*sc);
  busy(true,'Preparing…');await nextFrame();
  pipe=new Pipe(W,H,det,im);
  pixCanvas=document.createElement('canvas');pixCanvas.width=W;pixCanvas.height=H;
  P={...DEF};G={...G0};overlays=[];sel=-1;bufs=[null,null,null];dirty=0;
  $('#empty').hidden=true;view.hidden=false;
  $('#btnSave').disabled=false;$('#btnBefore').disabled=false;
  buildThumbs();switchTab(curTab,true);
  draw();resetZoom();busy(false);
  const notes=[];
  if(fixed)notes.push('Straightened your photo');
  if(!det.face)notes.push('No face found – face tools are off for this photo');
  else if(!det.pose)notes.push('Body not in frame – body tools are off');
  if(notes.length)toast(notes.join('. '),4200);
}

/* ============ rendering ============ */
function schedule(stage=3){dirty=Math.min(dirty,stage);if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw();});}
function draw(){
  if(!pipe)return;
  const d=dirty;dirty=3;
  if(d<=0||!bufs[0])bufs[0]=pipe.stage1(P,bgImg);
  if(d<=1||!bufs[1])bufs[1]=pipe.stage2(bufs[0],P);
  if(d<=2||!bufs[2])bufs[2]=pipe.stage3(bufs[1],P);
  const W=pipe.W,H=pipe.H;
  const buf=showOrig?pipe.src:bufs[2];
  pixCanvas.getContext('2d').putImageData(new ImageData(buf,W,H),0,0);
  const was=view.width/view.height;
  renderFinal(view,pixCanvas,G,showOrig?[]:overlays,true);
  if(Math.abs(view.width/view.height-was)>.01)resetZoom();else applyZoom();
}
function setParam(k,v){P[k]=v;schedule(STAGE[k]??0);}

/* geometry (rotate / flip / straighten / crop) + overlays */
const ASPECT={orig:null,'1:1':1,'4:5':4/5,'3:4':3/4,'9:16':9/16,'16:9':16/9,'3:2':3/2};
function renderFinal(target,pc,g,ovs,showSel,maxLong){
  let src=pc;
  if(g.rot%4){
    const r=document.createElement('canvas'),q=g.rot%4;
    r.width=q%2?pc.height:pc.width;r.height=q%2?pc.width:pc.height;
    const x=r.getContext('2d');x.translate(r.width/2,r.height/2);x.rotate(q*Math.PI/2);x.drawImage(pc,-pc.width/2,-pc.height/2);
    src=r;
  }
  const temp=src!==pc?src:null;
  const w=src.width,h=src.height;
  const th=Math.abs(g.angle)*Math.PI/180,c=Math.cos(th),s=Math.sin(th);
  const a=ASPECT[g.aspect]||(w/h);
  let bw,bh;if(a>=w/h){bw=w;bh=w/a;}else{bh=h;bw=h*a;}
  bw/=g.zoom;bh/=g.zoom;
  const k=Math.min(1,w/(bw*c+bh*s),h/(bw*s+bh*c));bw*=k;bh*=k;
  const sx=Math.max(0,(w-(bw*c+bh*s))/2),sy=Math.max(0,(h-(bw*s+bh*c))/2);
  const cx=w/2+g.px*sx,cy=h/2+g.py*sy;
  let ow=Math.round(bw),oh=Math.round(bh);
  if(maxLong){const m=Math.max(ow,oh);if(m>maxLong){ow=Math.round(ow*maxLong/m);oh=Math.round(oh*maxLong/m);}}
  const sc=ow/bw;
  if(target.width!==ow||target.height!==oh){target.width=ow;target.height=oh;}
  const x=target.getContext('2d');x.save();x.imageSmoothingQuality='high';
  x.fillStyle='#fff';x.fillRect(0,0,ow,oh);
  x.translate(ow/2,oh/2);x.rotate(g.angle*Math.PI/180);x.scale(sc*(g.flip?-1:1),sc);x.drawImage(src,-cx,-cy);x.restore();
  if(temp)freeCanvas(temp);
  drawOverlays(x,ow,oh,ovs,showSel);
}
const FONTS={sans:'-apple-system,Helvetica,Arial,sans-serif',serif:'Georgia,"Times New Roman",serif',script:'"Snell Roundhand","Brush Script MT","Segoe Script",cursive',mono:'Menlo,Consolas,monospace'};
const EMOJI_FONT='"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
function setFont(x,o,w){const px=o.size*w;x.font=o.type==='text'?`${o.bold?'700':'400'} ${px}px ${FONTS[o.font]||FONTS.sans}`:`${px}px ${EMOJI_FONT}`;return px;}
function drawOverlays(x,w,h,list,showSel){
  list.forEach((o,i)=>{
    x.save();x.translate(o.x*w,o.y*h);x.rotate(o.rot*Math.PI/180);
    x.textAlign='center';x.textBaseline='middle';const px=setFont(x,o,w);
    if(o.type==='text'){
      if(o.shadow){x.shadowColor='rgba(0,0,0,.45)';x.shadowBlur=px*.12;x.shadowOffsetY=px*.04;}
      x.fillStyle=o.color;x.fillText(o.text,0,0);
    }else x.fillText(o.text,0,0);
    if(showSel&&i===sel){
      x.shadowColor='transparent';const m=x.measureText(o.text),bw=m.width+px*.3,bh=px*1.25;
      x.strokeStyle='#f0698a';x.lineWidth=Math.max(2,w*.003);x.setLineDash([w*.012,w*.01]);x.strokeRect(-bw/2,-bh/2,bw,bh);
    }
    x.restore();
  });
}
function hitTest(nx,ny){
  const w=view.width,h=view.height,x=view.getContext('2d');
  for(let i=overlays.length-1;i>=0;i--){
    const o=overlays[i];x.save();const px=setFont(x,o,w);const m=x.measureText(o.text);x.restore();
    const bw=m.width+px*.3,bh=px*1.25;
    const dx=nx*w-o.x*w,dy=ny*h-o.y*h,r=-o.rot*Math.PI/180;
    const lx=dx*Math.cos(r)-dy*Math.sin(r),ly=dx*Math.sin(r)+dy*Math.cos(r);
    if(Math.abs(lx)<=bw/2&&Math.abs(ly)<=bh/2)return i;
  }
  return -1;
}
/* drag overlays */
let drag=null;
view.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||(curTab!=='text'&&curTab!=='stickers'))return;
  const r=view.getBoundingClientRect(),nx=(e.clientX-r.left)/r.width,ny=(e.clientY-r.top)/r.height;
  const i=hitTest(nx,ny);sel=i;
  if(i>=0){drag={dx:overlays[i].x-nx,dy:overlays[i].y-ny};view.setPointerCapture(e.pointerId);}
  syncSel();draw();
});
view.addEventListener('pointermove',e=>{
  if(!drag||sel<0)return;
  const r=view.getBoundingClientRect();
  overlays[sel].x=clamp((e.clientX-r.left)/r.width+drag.dx,0,1);overlays[sel].y=clamp((e.clientY-r.top)/r.height+drag.dy,0,1);
  schedule(3);
});
const endDrag=()=>{drag=null;};
view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);

/* pinch / double-tap zoom: only changes how the photo is shown, never what is saved */
const stageEl=$("#stage"),zoomBtn=$("#zoomBtn");
const Z={s:1,x:0,y:0},ZMAX=6,pts=new Map();
let pinch=null,tap=null,lastTap=null;
function applyZoom(){
  const mx=Math.max(0,(view.offsetWidth*Z.s-stageEl.clientWidth)/2),my=Math.max(0,(view.offsetHeight*Z.s-stageEl.clientHeight)/2);
  Z.x=clamp(Z.x,-mx,mx);Z.y=clamp(Z.y,-my,my);
  view.style.transform=Z.s>1?"translate("+Z.x+"px,"+Z.y+"px) scale("+Z.s+")":"";
  zoomBtn.hidden=Z.s<=1;zoomBtn.textContent=Z.s.toFixed(1)+"× ✕";
}
function resetZoom(){Z.s=1;Z.x=Z.y=0;pinch=tap=lastTap=null;applyZoom();}
/* screen position measured from the middle of the stage */
const fromMid=(x,y)=>{const r=stageEl.getBoundingClientRect();return{x:x-r.left-r.width/2,y:y-r.top-r.height/2};};
/* change zoom while the photo point under "from" stays under "to" */
function zoomTo(s,from,to=from){
  s=clamp(s,1,ZMAX);
  Z.x=to.x-(from.x-Z.x)*s/Z.s;Z.y=to.y-(from.y-Z.y)*s/Z.s;Z.s=s;
  if(s<1.02){Z.s=1;Z.x=Z.y=0;}
  applyZoom();
}
const twoFingers=()=>{const[a,b]=[...pts.values()];return{d:Math.hypot(a.x-b.x,a.y-b.y)||1,c:fromMid((a.x+b.x)/2,(a.y+b.y)/2)};};
stageEl.addEventListener("pointerdown",e=>{
  if(!pipe||view.hidden||e.target===zoomBtn)return;
  if(e.isPrimary)pts.clear(); // a lifted finger can get lost if iOS takes over a gesture
  pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pts.size===1)tap={x:e.clientX,y:e.clientY,t:e.timeStamp,ok:!drag};
  else{tap=lastTap=null;drag=null;pinch=pts.size===2?twoFingers():null;}
  if(!drag)try{stageEl.setPointerCapture(e.pointerId);}catch(_){}
});
stageEl.addEventListener("pointermove",e=>{
  const p=pts.get(e.pointerId);if(!p)return;
  const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
  if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>10)tap.ok=false;
  if(pts.size===2&&pinch){const n=twoFingers();zoomTo(Z.s*n.d/pinch.d,pinch.c,n.c);pinch=n;}
  else if(pts.size===1&&!drag&&Z.s>1){Z.x+=dx;Z.y+=dy;applyZoom();}
});
const lift=e=>{
  if(!pts.delete(e.pointerId))return;
  pinch=null;
  if(e.type==="pointerup"&&!pts.size&&tap&&tap.ok&&e.timeStamp-tap.t<300){
    if(lastTap&&e.timeStamp-lastTap.t<350&&Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<40){
      lastTap=null;
      if(Z.s>1)resetZoom();else zoomTo(2.5,fromMid(e.clientX,e.clientY));
    }else lastTap={x:e.clientX,y:e.clientY,t:e.timeStamp};
  }
};
stageEl.addEventListener("pointerup",lift);stageEl.addEventListener("pointercancel",lift);
stageEl.addEventListener("wheel",e=>{if(!pipe)return;e.preventDefault();zoomTo(Z.s*Math.exp(-e.deltaY*.002),fromMid(e.clientX,e.clientY));},{passive:false});
["gesturestart","gesturechange"].forEach(ev=>stageEl.addEventListener(ev,e=>e.preventDefault()));
zoomBtn.addEventListener("click",resetZoom);
addEventListener("resize",applyZoom);

/* ============ UI building ============ */
const panel=$('#panel'),tabsEl=$('#tabs');
const sliders={};
function slider(parent,key,label,min=0,max=100,opts={}){
  const wrap=document.createElement('label');wrap.className='sl'+(opts.cls?' '+opts.cls:'');
  wrap.innerHTML=`<div class="t"><span>${label}</span><b></b></div><input type="range" min="${min}" max="${max}" step="${opts.step||1}">`;
  const inp=wrap.querySelector('input'),b=wrap.querySelector('b');
  const get=opts.get||(()=>P[key]),set=opts.set||(v=>setParam(key,v));
  const upd=()=>{const v=+inp.value;b.textContent=opts.fmt?opts.fmt(v):v;inp.style.setProperty('--p',((v-min)/(max-min)*100)+'%');};
  inp.value=get();upd();
  inp.addEventListener('input',()=>{upd();set(+inp.value);});
  parent.appendChild(wrap);
  (sliders[key]=sliders[key]||[]).push({inp,upd,get});
  return wrap;
}
function refreshSliders(){for(const k in sliders)sliders[k].forEach(s=>{s.inp.value=s.get();s.upd();});}
const h3=(p,t)=>{const e=document.createElement('h3');e.textContent=t;p.appendChild(e);};
function chips(parent,items,cur,onPick){
  const c=document.createElement('div');c.className='chips';
  items.forEach(([v,l])=>{const b=document.createElement('button');b.className='chip'+(cur()===v?' on':'');b.textContent=l;b.onclick=()=>{onPick(v);c.querySelectorAll('.chip').forEach(x=>x.classList.remove('on'));b.classList.add('on');};c.appendChild(b);});
  parent.appendChild(c);return c;
}
function swatches(parent,key,cols){
  const s=document.createElement('div');s.className='sw';
  cols.forEach(c=>{const b=document.createElement('button');b.style.background=c;b.className=P[key]===c?'on':'';b.onclick=()=>{s.querySelectorAll('button').forEach(x=>x.classList.remove('on'));b.classList.add('on');setParam(key,c);};s.appendChild(b);});
  const inp=document.createElement('input');inp.type='color';inp.value=P[key];inp.oninput=()=>{s.querySelectorAll('button').forEach(x=>x.classList.remove('on'));setParam(key,inp.value);};
  s.appendChild(inp);parent.appendChild(s);
}
function resetKeys(keys){keys.forEach(k=>P[k]=DEF[k]);bufs=[null,null,null];schedule(0);switchTab(curTab,true);}
function resetBtn(parent,keys,fn){const b=document.createElement('button');b.className='reset';b.textContent='Reset this tab';b.onclick=fn||(()=>resetKeys(keys));parent.appendChild(b);}

const TABS=[
 {id:'beauty',name:'Beauty',icon:'✨',build(p){
   const m=slider(p,'master','Beauty',0,100,{cls:'master',set:v=>{P.master=v;for(const k in MW){P[k]=Math.min(100,Math.round(v*MW[k]));}refreshSliders();schedule(0);}});
   const hint=document.createElement('div');hint.className='hint';hint.textContent='One slider for the whole look. Makeup look: soft skin, blush, cheek contour, fuller lips, defined eyes. Fine-tune in Makeup.';p.appendChild(hint);
   slider(p,'flash','📸 Camera flash');
   slider(p,'golden','☀️ Golden warmth');
   h3(p,'Skin');slider(p,'smooth','Smooth skin');slider(p,'tone','Even tone');slider(p,'glow','Glow');slider(p,'tan','Warm tan');
   h3(p,'Face');slider(p,'slim','Slim face');slider(p,'eyeBig','Bigger eyes');slider(p,'nose','Slim nose');slider(p,'lipFull','Fuller lips');
   h3(p,'Details');slider(p,'eyeBright','Brighten eyes');slider(p,'teeth','Whiten teeth');slider(p,'define','Definition');
   h3(p,'Body');slider(p,'waist','Waist');slider(p,'hips','Hips & thighs');slider(p,'legs','Legs');
   resetBtn(p,Object.keys(MW).concat('master','flash'));
 }},
 {id:'makeup',name:'Makeup',icon:'💄',build(p){
   h3(p,'Lipstick');swatches(p,'lipColor',['#b5334f','#d9546e','#e8858f','#c7625b','#8e2a3c','#6b1d2e','#d98a7a','#e0527d']);
   slider(p,'lipA','Colour');slider(p,'lipGloss','Gloss');
   h3(p,'Blush');swatches(p,'blushColor',['#c5735c','#a8624a','#e8967a','#d4707a','#f0817f','#f4a0a6','#e86b86']);slider(p,'blushA','Amount');
   h3(p,'Eyeshadow');swatches(p,'shadowColor',['#b07a8c','#c9a27a','#8a6a9e','#6e8aa6','#7a5a4a','#d9a0a8','#555555']);slider(p,'shadowA','Amount');
   h3(p,'Eyeliner');slider(p,'linerA','Liner');slider(p,'wing','Wing');
   h3(p,'Cheeks');slider(p,'bronzeA','Bronzer');slider(p,'contourA','Cheekbone contour');slider(p,'hlA','Highlight');
   h3(p,'Brows');slider(p,'browA','Darken');
   resetBtn(p,['lipA','lipGloss','bronzeA','contourA','hlA','blushA','shadowA','linerA','wing','browA']);
 }},
 {id:'adjust',name:'Adjust',icon:'🎚',build(p){
   [['exposure','Brightness'],['contrast','Contrast'],['highlights','Highlights'],['shadows','Shadows'],['saturation','Colour'],['warmth','Warmth'],['tint','Tint']].forEach(([k,l])=>slider(p,k,l,-100,100));
   slider(p,'fade','Fade',0,100);slider(p,'sharpen','Sharpen',0,100);slider(p,'vignette','Vignette',0,100);slider(p,'grain','Grain',0,100);
   resetBtn(p,['exposure','contrast','highlights','shadows','saturation','warmth','tint','fade','sharpen','vignette','grain']);
 }},
 {id:'filters',name:'Filters',icon:'🎞',build(p){
   const t=document.createElement('div');t.className='thumbs';
   Object.keys(FILTERS).forEach(name=>{
     const b=document.createElement('button');b.className=P.filter===name?'on':'';
     const c=thumbCanvases[name];b.appendChild(c||document.createElement('canvas'));
     const s=document.createElement('span');s.textContent=name==='none'?'Original':name[0].toUpperCase()+name.slice(1);b.appendChild(s);
     b.onclick=()=>{t.querySelectorAll('button').forEach(x=>x.classList.remove('on'));b.classList.add('on');setParam('filter',name);};
     t.appendChild(b);
   });
   p.appendChild(t);slider(p,'filterAmt','Intensity',0,100);
   resetBtn(p,['filter','filterAmt']);
 }},
 {id:'bg',name:'Background',icon:'🏞',build(p){
   const hint=document.createElement('div');hint.className='hint';hint.textContent=det&&det.personSeg?'Replace or blur what’s behind you.':'Background tools need the models to load.';p.appendChild(hint);
   chips(p,[['none','Original'],['blur','Blur'],['white','White'],['blush','Blush'],['cream','Cream'],['black','Black'],['sunset','Sunset'],['lavender','Lavender'],['mint','Mint'],['studio','Studio'],['rose','Rose']],()=>P.bg,v=>setParam('bg',v));
   const row=document.createElement('div');row.className='chips';
   const bi=document.createElement('button');bi.className='chip';bi.textContent='📷 My image';bi.onclick=()=>$('#bgfile').click();row.appendChild(bi);
   const cl=document.createElement('input');cl.type='color';cl.value=P.bgColor;cl.style.cssText='width:40px;height:34px;border:0;background:none';cl.oninput=()=>{P.bgColor=cl.value;setParam('bg','color');};row.appendChild(cl);
   p.appendChild(row);
   slider(p,'bgBlur','Blur amount');slider(p,'bgEdge','Soften edge');
   resetBtn(p,['bg','bgBlur','bgEdge']);
 }},
 {id:'crop',name:'Crop',icon:'✂️',build(p){
   h3(p,'Shape');chips(p,Object.keys(ASPECT).map(k=>[k,k==='orig'?'Original':k]),()=>G.aspect,v=>{G.aspect=v;G.px=G.py=0;refreshSliders();schedule(3);});
   const row=document.createElement('div');row.className='chips';
   [['⟲ Rotate',()=>{G.rot=(G.rot+3)%4;}],['⟳ Rotate',()=>{G.rot=(G.rot+1)%4;}],['⇋ Flip',()=>{G.flip=!G.flip;}]].forEach(([l,f])=>{const b=document.createElement('button');b.className='chip';b.textContent=l;b.onclick=()=>{f();schedule(3);};row.appendChild(b);});
   p.appendChild(row);
   const g=(k,l,min,max,step,fmt)=>slider(p,'g_'+k,l,min,max,{step,fmt,get:()=>G[k],set:v=>{G[k]=v;schedule(3);}});
   g('angle','Straighten',-30,30,.5,v=>v+'°');g('zoom','Zoom',1,3,.01,v=>v.toFixed(2)+'×');g('px','Move left / right',-1,1,.01,v=>'');g('py','Move up / down',-1,1,.01,v=>'');
   resetBtn(p,[],()=>{G={...G0};switchTab('crop',true);schedule(3);});
 }},
 {id:'text',name:'Text',icon:'Aa',build(p){
   const inp=document.createElement('input');inp.type='text';inp.placeholder='Type something…';inp.id='txtIn';p.appendChild(inp);
   const add=document.createElement('button');add.className='primary xl';add.textContent='Add text';
   add.onclick=()=>{const t=inp.value.trim();if(!t)return;overlays.push({type:'text',text:t,x:.5,y:.5,size:.08,rot:0,color:'#ffffff',font:'sans',bold:true,shadow:true});sel=overlays.length-1;inp.value='';syncSel();schedule(3);};
   p.appendChild(add);
   p.appendChild(selControls(true));
 }},
 {id:'stickers',name:'Stickers',icon:'🌸',build(p){
   const g=document.createElement('div');g.className='emoji';
   '✨💖🎀🌸⭐🦋💋🔥💫🌹🌷🍓🍒☁️🌈💕😍🥰😘😎🤍🖤💎👑🧿🌙☀️🍀🌻🪩🎉'.match(/\p{Extended_Pictographic}(️)?(‍\p{Extended_Pictographic}️?)*/gu).forEach(e=>{
     const b=document.createElement('button');b.textContent=e;b.onclick=()=>{overlays.push({type:'sticker',text:e,x:.5,y:.5,size:.16,rot:0});sel=overlays.length-1;syncSel();schedule(3);};g.appendChild(b);
   });
   p.appendChild(g);p.appendChild(selControls(false));
 }},
];
const thumbCanvases={};
function buildThumbs(){
  if(!pipe)return;
  const tw=96,th=Math.round(96*pipe.H/pipe.W),c=document.createElement('canvas');c.width=tw;c.height=th;
  c.getContext('2d').drawImage(pixCanvas||img,0,0,tw,th);
  const base=c.getContext('2d').getImageData(0,0,tw,th).data;
  for(const k of Object.keys(FILTERS)){
    const o=document.createElement('canvas');o.width=tw;o.height=th;
    const A=makeAdjust({...DEF,filter:k,filterAmt:100});
    const d=A?adjustPass(base,tw,th,A):base;
    o.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d),tw,th),0,0);
    thumbCanvases[k]=o;
  }
}
function selControls(isText){
  const d=document.createElement('div');d.id='selBox';
  d.appendChild(Object.assign(document.createElement('h3'),{textContent:'Selected'}));
  const none=document.createElement('div');none.className='hint';none.id='selNone';none.textContent='Tap an item on the photo to select it, drag to move.';d.appendChild(none);
  const box=document.createElement('div');box.id='selCtl';box.hidden=true;d.appendChild(box);
  const so=(k)=>({get:()=>sel>=0?overlays[sel][k]*(k==='size'?100:1):0,set:v=>{if(sel>=0){overlays[sel][k]=k==='size'?v/100:v;schedule(3);}}});
  slider(box,'o_size','Size',2,60,so('size'));slider(box,'o_rot','Rotate',-180,180,{...so('rot'),fmt:v=>v+'°'});
  if(isText){
    const r=document.createElement('div');r.className='row';
    const col=document.createElement('input');col.type='color';col.value='#ffffff';col.style.cssText='width:44px;height:40px;border:0;background:none';
    col.oninput=()=>{if(sel>=0&&overlays[sel].type==='text'){overlays[sel].color=col.value;schedule(3);}};col.id='selColor';
    const fs=document.createElement('select');[['sans','Clean'],['serif','Elegant'],['script','Script'],['mono','Mono']].forEach(([v,l])=>fs.appendChild(new Option(l,v)));
    fs.onchange=()=>{if(sel>=0){overlays[sel].font=fs.value;schedule(3);}};fs.id='selFont';
    r.appendChild(col);r.appendChild(fs);box.appendChild(r);
  }
  const del=document.createElement('button');del.className='reset';del.textContent='Delete selected';del.onclick=()=>{if(sel>=0){overlays.splice(sel,1);sel=-1;syncSel();schedule(3);}};box.appendChild(del);
  return d;
}
function syncSel(){
  const box=$('#selCtl'),none=$('#selNone');if(!box)return;
  box.hidden=sel<0;none.hidden=sel>=0;
  if(sel>=0){
    ['o_size','o_rot'].forEach(k=>sliders[k]&&sliders[k].forEach(s=>{s.inp.value=s.get();s.upd();}));
    const o=overlays[sel];const c=$('#selColor'),f=$('#selFont');if(c&&o.type==='text')c.value=o.color;if(f&&o.type==='text')f.value=o.font;
  }
}
function switchTab(id,force){
  if(id===curTab&&!force&&panel.childElementCount)return;
  curTab=id;
  for(const k in sliders)delete sliders[k];
  panel.innerHTML='';panel.scrollTop=0;
  TABS.find(t=>t.id===id).build(panel);
  tabsEl.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.id===id));
  if(id==='text'||id==='stickers')syncSel();
  if(pipe)schedule(3);
}
TABS.forEach(t=>{const b=document.createElement('button');b.dataset.id=t.id;b.innerHTML=`<i>${t.icon}</i>${t.name}`;b.onclick=()=>switchTab(t.id);tabsEl.appendChild(b);});

/* ============ buttons ============ */
const fileIn=$('#file');
$('#btnOpen').onclick=$('#btnOpen2').onclick=()=>fileIn.click();
fileIn.onchange=()=>{const f=fileIn.files[0];fileIn.value='';openFile(f);};
$('#bgfile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  const u=URL.createObjectURL(f),im=new Image();im.src=u;await im.decode();bgImg=im;
  if(pipe){pipe.cache.bgKey=null;}
  setParam('bg','image');
};
const bb=$('#btnBefore');
const holdOn=e=>{e.preventDefault();if(!pipe)return;showOrig=true;bb.classList.add('on');draw();};
const holdOff=()=>{if(!showOrig)return;showOrig=false;bb.classList.remove('on');draw();};
bb.addEventListener('pointerdown',holdOn);['pointerup','pointerleave','pointercancel'].forEach(ev=>bb.addEventListener(ev,holdOff));
bb.addEventListener('contextmenu',e=>e.preventDefault());
// drag & drop (desktop)
addEventListener('dragover',e=>e.preventDefault());
addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f&&f.type.startsWith('image/'))openFile(f);});

/* ============ export ============ */
let outBlob=null,outName='glow.jpg';
/* Saving is the memory-hungry part, and an iPhone closes the whole app if it runs out. So: a size it can manage,
   nothing kept that isn't needed, and if it still dies, a smaller size next time. */
const SAVE_SIZES=[2048,1600,1200];
let saveStep=Math.min(SAVE_SIZES.length-1,+localStorage.getItem('glowSaveStep')||0);
const died=localStorage.getItem('glowSaving');
if(died!==null){
  localStorage.removeItem('glowSaving');
  saveStep=Math.min(SAVE_SIZES.length-1,+died+1);localStorage.setItem('glowSaveStep',saveStep);
  setTimeout(()=>toast('Saving didn’t finish last time. Your next save will be a bit smaller.',5000),800);
}
async function renderPhoto(maxSide){
  const nw=img.naturalWidth||img.width,nh=img.naturalHeight||img.height;
  const sc=Math.min(1,maxSide/Math.max(nw,nh)),W=Math.round(nw*sc),H=Math.round(nh*sc);
  const ep=W===pipe.W&&H===pipe.H?pipe:new Pipe(W,H,det,img);
  let pc=null,out=null;
  try{
    await nextFrame();
    let buf=ep.stage1(P,bgImg);ep.slim();await nextFrame();
    buf=ep.stage2(buf,P);await nextFrame();
    buf=ep.stage3(buf,P);ep.cache={};await nextFrame();
    pc=document.createElement('canvas');pc.width=W;pc.height=H;
    pc.getContext('2d').putImageData(new ImageData(buf,W,H),0,0);buf=null;
    out=document.createElement('canvas');
    renderFinal(out,pc,G,overlays,false);
    freeCanvas(pc);
    const blob=await new Promise(r=>out.toBlob(r,'image/jpeg',.95));
    if(!blob)throw new Error('no image');
    return blob;
  }finally{if(pc)freeCanvas(pc);if(out)freeCanvas(out);}
}
$('#btnSave').onclick=async()=>{
  if(!img)return;
  busy(true,'Rendering full-size photo…');await nextFrame();
  // let go of the preview's working memory first; it is rebuilt on the next slider move
  pipe.cache={};bufs=[null,null,null];
  outBlob=null;
  for(let step=saveStep;step<SAVE_SIZES.length&&!outBlob;step++){
    localStorage.setItem('glowSaving',step);
    try{outBlob=await renderPhoto(SAVE_SIZES[step]);}catch(e){console.error(e);}
    localStorage.removeItem('glowSaving');
  }
  if(outBlob){
    outName='glow-'+Date.now()+'.jpg';
    URL.revokeObjectURL($('#sheetImg').src);
    $('#sheetImg').src=URL.createObjectURL(outBlob);
    $('#sheet').hidden=false;
  }else toast('Could not save – try again');
  busy(false);
};
$('#btnClose').onclick=()=>{$('#sheet').hidden=true;};
$('#btnShare').onclick=async()=>{
  if(!outBlob)return;
  const file=new File([outBlob],outName,{type:'image/jpeg'});
  try{
    if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file]});return;}
  }catch(e){if(e.name==='AbortError')return;}
  if(IOS)toast('Press and hold the photo above, then choose Save to Photos',5000);else download();
};
const IOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
if(IOS)$('#btnDl').hidden=true;
function download(){const a=document.createElement('a');a.href=URL.createObjectURL(outBlob);a.download=outName;document.body.appendChild(a);a.click();a.remove();}
$('#btnDl').onclick=download;

/* ============ boot ============ */
switchTab('beauty',true);
loadModels();
if('serviceWorker'in navigator&&(location.hostname!=='localhost'||location.search.includes('sw')))addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
window.__glow={setImage,get P(){return P},setParam,get det(){return det},get pipe(){return pipe},draw,switchTab};
window.GlowAPI={openImage:async im=>{await setImage(im);},openFile};
window.__loadURL=async u=>{const im=new Image();im.src=u;await im.decode();await setImage(im);};

/* ============ version + self-update ============ */
const BUILD='v18';
$('#ver').textContent=BUILD;const hv=document.getElementById('homeVer');if(hv)hv.textContent=BUILD;
fetch('version.json?'+Date.now(),{cache:'no-store'}).then(r=>r.json()).then(async v=>{
  if(v.build&&v.build!==BUILD&&!sessionStorage.getItem('glowReloaded')){
    sessionStorage.setItem('glowReloaded','1');
    try{for(const r of await navigator.serviceWorker.getRegistrations())await r.unregister();for(const k of await caches.keys())await caches.delete(k);}catch(e){}
    location.reload();
  }
}).catch(()=>{});
