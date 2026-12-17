/* Glow – image engine: masks, beauty, makeup, warp, adjust. Pure functions, no DOM except offscreen canvases. */

export const clamp=(v,a,b)=>v<a?a:v>b?b:v;
export const sstep=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
export const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
export const hex=h=>{h=h.replace('#','');return[parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]};

/* ---------- box blur (3 passes ≈ gaussian) ---------- */
function boxH(src,dst,w,h,r,s,c){
  const d=2*r+1;
  for(let y=0;y<h;y++){
    const row=y*w*s;
    for(let ch=0;ch<c;ch++){
      let sum=0;
      for(let i=-r;i<=r;i++){const x=i<0?0:(i>=w?w-1:i);sum+=src[row+x*s+ch];}
      for(let x=0;x<w;x++){
        dst[row+x*s+ch]=sum/d;
        const a=x+r+1,b=x-r;
        sum+=src[row+(a>=w?w-1:a)*s+ch]-src[row+(b<0?0:b)*s+ch];
      }
    }
  }
}
function boxV(src,dst,w,h,r,s,c){
  const d=2*r+1,st=w*s;
  for(let x=0;x<w;x++){
    const col=x*s;
    for(let ch=0;ch<c;ch++){
      let sum=0;
      for(let i=-r;i<=r;i++){const y=i<0?0:(i>=h?h-1:i);sum+=src[y*st+col+ch];}
      for(let y=0;y<h;y++){
        dst[y*st+col+ch]=sum/d;
        const a=y+r+1,b=y-r;
        sum+=src[(a>=h?h-1:a)*st+col+ch]-src[(b<0?0:b)*st+col+ch];
      }
    }
  }
}
/** s = stride (4 for RGBA, 1 for mask), c = channels to blur */
export function blur(src,w,h,r,s,c,it){
  r=Math.max(1,Math.round(r));
  const A=new src.constructor(src.length),B=new src.constructor(src.length);
  let cur=src;
  for(let k=0;k<it;k++){boxH(cur,A,w,h,r,s,c);boxV(A,B,w,h,r,s,c);cur=B;}
  if(s===4)for(let i=3;i<B.length;i+=4)B[i]=255;
  return B;
}
export const blurMask=(m,w,h,r,it=2)=>blur(m,w,h,r,1,1,it);

export function resampleU8(f,sw,sh,W,H){
  const o=new Uint8ClampedArray(W*H);
  const xs=(sw-1)/((W-1)||1),ys=(sh-1)/((H-1)||1);
  for(let y=0;y<H;y++){
    const fy=y*ys,y0=fy|0,y1=Math.min(sh-1,y0+1),wy=fy-y0;
    for(let x=0;x<W;x++){
      const fx=x*xs,x0=fx|0,x1=Math.min(sw-1,x0+1),wx=fx-x0;
      const a=f[y0*sw+x0],b=f[y0*sw+x1],c=f[y1*sw+x0],d=f[y1*sw+x1];
      o[y*W+x]=((a+(b-a)*wx)*(1-wy)+(c+(d-c)*wx)*wy)*255;
    }
  }
  return o;
}

/** Draw into one canvas using R,G,B as three independent mask channels. */
function drawMasks(W,H,fn){
  const c=document.createElement('canvas');c.width=W;c.height=H;
  const x=c.getContext('2d',{willReadFrequently:true});
  x.fillStyle='#000';x.fillRect(0,0,W,H);
  x.globalCompositeOperation='lighter';
  fn(x);
  const d=x.getImageData(0,0,W,H).data,N=W*H;
  const o=[new Uint8ClampedArray(N),new Uint8ClampedArray(N),new Uint8ClampedArray(N)];
  for(let i=0,j=0;i<N;i++,j+=4){o[0][i]=d[j];o[1][i]=d[j+1];o[2][i]=d[j+2];}
  return o;
}

/* ---------- face-mesh landmark groups ---------- */
export const LM={
  LIPS_O:[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146],
  LIPS_I:[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95],
  EYE_L:[33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7],
  EYE_R:[263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249],
  BROW_L:[70,63,105,66,107,55,65,52,53,46],
  BROW_R:[300,293,334,296,336,285,295,282,283,276],
  LID_L:[33,246,161,160,159,158,157,173,133],
  LID_R:[263,466,388,387,386,385,384,398,362],
  OVAL:[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109],
};

/* ---------- pipeline ---------- */
export class Pipe{
  constructor(W,H,det,img){
    this.W=W;this.H=H;this.N=W*H;this.det=det;this.cache={};
    const c=document.createElement('canvas');c.width=W;c.height=H;
    const x=c.getContext('2d',{willReadFrequently:true});
    x.imageSmoothingQuality='high';x.drawImage(img,0,0,W,H);
    this.src=x.getImageData(0,0,W,H).data;
    this.F=det.face?det.face.map(p=>({x:p.x*W,y:p.y*H})):null;
  }
  get long(){return Math.max(this.W,this.H)}
  low(){return this.cache.low||(this.cache.low=blur(this.src,this.W,this.H,this.long*.0055,4,3,2))}
  lowBig(){return this.cache.lowBig||(this.cache.lowBig=blur(this.src,this.W,this.H,this.long*.016,4,3,2))}

  masks(){
    if(this.cache.m)return this.cache.m;
    const {W,H,N,F,det}=this;const M={fw:0};
    const rawSkin=det.skinSeg?resampleU8(det.skinSeg,det.sw,det.sh,W,H):null;
    M.person=det.personSeg?resampleU8(det.personSeg,det.sw,det.sh,W,H):null;
    if(F){
      const fw=dist(F[234],F[454]);M.fw=fw;
      const rs=Math.max(1,Math.round(fw*.006));
      const poly=(x,idx)=>{x.beginPath();idx.forEach((k,n)=>n?x.lineTo(F[k].x,F[k].y):x.moveTo(F[k].x,F[k].y));x.closePath();x.fill();};
      const eyeInfo=[[33,133,105],[263,362,334]].map(([o,i,b])=>{
        const O=F[o],I=F[i],c=mid(O,I),ew=dist(O,I);
        let ux=F[b].x-c.x,uy=F[b].y-c.y;const l=Math.hypot(ux,uy)||1;ux/=l;uy/=l;
        return {O,I,c,ew,ux,uy,ang:Math.atan2(I.y-O.y,I.x-O.x)};
      });
      const cA=drawMasks(W,H,x=>{
        x.fillStyle='rgb(255,0,0)';poly(x,LM.LIPS_O);
        x.fillStyle='rgb(0,255,0)';poly(x,LM.EYE_L);poly(x,LM.EYE_R);
        x.fillStyle='rgb(0,0,255)';poly(x,LM.BROW_L);poly(x,LM.BROW_R);
      });
      const cB=drawMasks(W,H,x=>{
        x.fillStyle='rgb(255,0,0)';poly(x,LM.LIPS_I);
        x.fillStyle='rgb(0,255,0)';poly(x,LM.OVAL);
      });
      const cC=drawMasks(W,H,x=>{
        // blush (R)
        for(const k of [50,280]){
          const p=F[k],r=fw*.2;
          const g=x.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
          g.addColorStop(0,'rgba(255,0,0,1)');g.addColorStop(.5,'rgba(255,0,0,.55)');g.addColorStop(1,'rgba(255,0,0,0)');
          x.fillStyle=g;x.fillRect(p.x-r,p.y-r,2*r,2*r);
        }
        // eyeshadow ellipses (G)
        x.fillStyle='rgb(0,255,0)';
        for(const e of eyeInfo){
          x.beginPath();
          x.ellipse(e.c.x+e.ux*e.ew*.36,e.c.y+e.uy*e.ew*.36,e.ew*.66,e.ew*.3,e.ang,0,Math.PI*2);x.fill();
        }
        // eyeliner along upper lid (B)
        x.strokeStyle='rgb(0,0,255)';x.lineCap='round';x.lineJoin='round';
        for(const [idx,e] of [[LM.LID_L,eyeInfo[0]],[LM.LID_R,eyeInfo[1]]]){
          x.lineWidth=Math.max(1.5,e.ew*.06);x.beginPath();
          idx.forEach((k,n)=>n?x.lineTo(F[k].x,F[k].y):x.moveTo(F[k].x,F[k].y));x.stroke();
        }
      });
      const cD=drawMasks(W,H,x=>{ // eyeliner wing (R)
        x.strokeStyle='rgb(255,0,0)';x.lineCap='round';x.lineJoin='round';
        for(const e of eyeInfo){
          let dx=e.O.x-e.I.x,dy=e.O.y-e.I.y;const l=Math.hypot(dx,dy)||1;dx/=l;dy/=l;
          const tipx=e.O.x+dx*e.ew*.28+e.ux*e.ew*.16,tipy=e.O.y+dy*e.ew*.28+e.uy*e.ew*.16;
          x.lineWidth=Math.max(1.5,e.ew*.07);x.beginPath();x.moveTo(e.O.x,e.O.y);x.lineTo(tipx,tipy);x.stroke();
          x.beginPath();x.moveTo(e.O.x,e.O.y);x.lineTo(tipx,tipy);x.lineTo(e.O.x+e.ux*e.ew*.05,e.O.y+e.uy*e.ew*.05);x.closePath();
          x.fillStyle='rgb(255,0,0)';x.fill();
        }
      });
      const lerpP=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
      const cE=drawMasks(W,H,x=>{
        x.lineCap='round';x.lineJoin='round';
        for(const [ear,low,hol,bone] of [[234,93,207,117],[454,323,427,346]]){
          const S=lerpP(F[ear],F[low],.5),E=lerpP(F[hol],F[low],.1);
          // contour (R): soft band under the cheekbone, from ear towards mouth corner
          x.strokeStyle='rgb(255,0,0)';x.lineWidth=fw*.1;x.beginPath();x.moveTo(S.x,S.y);x.lineTo(E.x,E.y);x.stroke();
          // highlight (G): top of cheekbone
          const ang=Math.atan2(E.y-S.y,E.x-S.x);
          x.fillStyle='rgb(0,255,0)';x.beginPath();x.ellipse(F[bone].x,F[bone].y+fw*.02,fw*.09,fw*.04,ang,0,Math.PI*2);x.fill();
        }
        // nose bridge highlight (G)
        x.strokeStyle='rgb(0,255,0)';x.lineWidth=fw*.03;x.beginPath();x.moveTo(F[168].x,F[168].y);x.lineTo(F[4].x,F[4].y-fw*.02);x.stroke();
      });
      M.contour=blurMask(cE[0],W,H,fw*.045,2);
      M.hl=blurMask(cE[1],W,H,fw*.03,2);
      // lips = outer - inner
      const lipsRaw=new Uint8ClampedArray(N);
      for(let i=0;i<N;i++)lipsRaw[i]=cA[0][i]-cB[0][i];
      M.lips=blurMask(lipsRaw,W,H,rs,2);
      M.lipsFull=blurMask(cA[0],W,H,rs*2,2);
      M.eyes=blurMask(cA[1],W,H,rs,2);
      M.brows=blurMask(cA[2],W,H,rs,2);
      M.teeth=blurMask(cB[0],W,H,Math.max(1,rs*.6),2);
      M.blush=cC[0];
      const shRaw=new Uint8ClampedArray(N);
      for(let i=0;i<N;i++)shRaw[i]=cC[1][i]-cA[1][i]*1.0;
      M.shadow=blurMask(shRaw,W,H,fw*.02,2);
      M.liner=blurMask(cC[2],W,H,rs,1);
      M.wing=blurMask(cD[0],W,H,rs,1);
      // skin
      const exA=blurMask(cA[1],W,H,Math.max(2,fw*.015),2);
      const exB=M.brows,exL=M.lipsFull;
      const oval=blurMask(cB[1],W,H,rs*2,2);
      // skin colour likelihood from cheeks/forehead patches
      let cb0=0,cr0=0,cn=0;
      for(const k of [50,280,205,425,151]){
        const px=F[k].x|0,py=F[k].y|0;
        for(let yy=-2;yy<=2;yy++)for(let xx=-2;xx<=2;xx++){
          const X=clamp(px+xx,0,W-1),Y=clamp(py+yy,0,H-1),j=(Y*W+X)*4;
          const r=this.src[j],g=this.src[j+1],b=this.src[j+2];
          cb0+=-.169*r-.331*g+.5*b;cr0+=.5*r-.419*g-.081*b;cn++;
        }
      }
      cb0/=cn;cr0/=cn;
      const skin=new Uint8ClampedArray(N),src=this.src,inv=1/(2*18*18);
      for(let i=0,j=0;i<N;i++,j+=4){
        const r=src[j],g=src[j+1],b=src[j+2];
        const cb=-.169*r-.331*g+.5*b-cb0,cr=.5*r-.419*g-.081*b-cr0;
        const like=Math.exp(-(cb*cb+cr*cr)*inv);
        let s=oval[i]*.9;
        if(rawSkin&&rawSkin[i]>s)s=rawSkin[i];
        s*=like;
        const ex=Math.max(exA[i]*1.6,exB[i],exL[i]);
        s*=1-Math.min(255,ex)/255;
        skin[i]=s;
      }
      M.skin=skin;
    }else if(rawSkin){
      M.skin=rawSkin;
    }
    this.cache.m=M;return M;
  }

  /* person mask softened by edge amount; cached */
  personMask(edge){
    const M=this.masks();if(!M.person)return null;
    const key='pm'+edge;
    if(this.cache[key])return this.cache[key];
    const r=Math.max(1,Math.round(this.long*.0012*(1+edge/12)));
    return this.cache[key]=blurMask(M.person,this.W,this.H,r,2);
  }

  bgBuffer(P,bgImg){
    const {W,H}=this;
    const key='bg|'+P.bg+'|'+P.bgColor+'|'+(P.bg==='image'?(bgImg?bgImg.src||'i':'none'):'');
    if(this.cache.bgKey===key)return this.cache.bgBuf;
    let buf=null;
    if(P.bg==='blur'){
      buf=blur(this.src,W,H,this.long*.02,4,3,3);
    }else{
      const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d',{willReadFrequently:true});
      const G={white:['#ffffff'],blush:['#fbd5dc'],cream:['#f6ecdd'],black:['#111111'],
        sunset:['#ffe0b8','#ff9aa8'],lavender:['#efdcff','#9ccbff'],mint:['#d7f7e8','#8fd6bd'],studio:['#f6f6f6','#c8c8cc'],rose:['#ffeef0','#f4a6b8']};
      if(P.bg==='image'&&bgImg){
        const s=Math.max(W/bgImg.width,H/bgImg.height),w=bgImg.width*s,h=bgImg.height*s;
        x.drawImage(bgImg,(W-w)/2,(H-h)/2,w,h);
      }else if(P.bg==='color'){x.fillStyle=P.bgColor;x.fillRect(0,0,W,H);}
      else{
        const g=G[P.bg]||['#fff'];
        if(g.length===1){x.fillStyle=g[0];x.fillRect(0,0,W,H);}
        else{const gr=x.createLinearGradient(0,0,W*.3,H);gr.addColorStop(0,g[0]);gr.addColorStop(1,g[1]);x.fillStyle=gr;x.fillRect(0,0,W,H);}
      }
      buf=x.getImageData(0,0,W,H).data;
    }
    this.cache.bgKey=key;return this.cache.bgBuf=buf;
  }

  /* ===== stage 1: colour work (skin, eyes, makeup, background) ===== */
  stage1(P,bgImg){
    const {W,H,N,src}=this;const out=new Uint8ClampedArray(src);
    const sm=P.smooth/100,tn=P.tone/100,gl=P.glow/100,eb=P.eyeBright/100,te=P.teeth/100;
    const lipA=P.lipA/100,lipG=P.lipGloss/100,blA=P.blushA/100,shA=P.shadowA/100,lnA=P.linerA/100,wg=P.wing/100,brA=P.browA/100,coA=P.contourA/100,hlA=P.hlA/100;
    const useBg=P.bg!=='none';
    const anyBeauty=sm>0||tn>0||gl>0,anyFace=eb>0||te>0||lipA>0||lipG>0||blA>0||shA>0||lnA>0||brA>0||coA>0||hlA>0;
    if(!anyBeauty&&!anyFace&&!useBg)return out;
    const M=this.masks();
    const skin=anyBeauty?M.skin:null;
    const low=sm>0&&skin?this.low():null,big=tn>0&&skin?this.lowBig():null;
    const face=anyFace&&this.F;
    const lc=hex(P.lipColor),bc=hex(P.blushColor),sc=hex(P.shadowColor);
    const lcL=.299*lc[0]+.587*lc[1]+.114*lc[2]+1,bcL=.299*bc[0]+.587*bc[1]+.114*bc[2]+1,scL=.299*sc[0]+.587*sc[1]+.114*sc[2]+1;
    let pm=null,bgb=null,bgAmt=1,bgBlurMode=false;
    if(useBg&&M.person){pm=this.personMask(P.bgEdge);bgb=this.bgBuffer(P,bgImg);if(P.bg==='blur'){bgBlurMode=true;bgAmt=P.bgBlur/100;}}
    const T2=Math.pow(10+sm*8,2);
    for(let i=0,j=0;i<N;i++,j+=4){
      let r=src[j],g=src[j+1],b=src[j+2];
      if(skin){
        const s=skin[i];
        if(s){
          const k0=s/255;
          if(low){
            const lr=low[j],lg=low[j+1],lb=low[j+2];
            const d=(Math.abs(r-lr)+Math.abs(g-lg)+Math.abs(b-lb))*.3333;
            const k=k0*sm*.92/(1+d*d/T2);
            r+=(lr-r)*k;g+=(lg-g)*k;b+=(lb-b)*k;
          }
          if(big){
            const tr=big[j],tg=big[j+1],tb=big[j+2];
            const L=.299*r+.587*g+.114*b,TL=.299*tr+.587*tg+.114*tb+1,f=L/TL,k=k0*tn*.65;
            r+=(tr*f-r)*k;g+=(tg*f-g)*k;b+=(tb*f-b)*k;
          }
          if(gl>0){
            const L=(.299*r+.587*g+.114*b)/255,k=k0*gl*(.45+.55*L);
            r+=(255-r)*.16*k+4*k;g+=(255-g)*.14*k+3*k;b+=(255-b)*.12*k+3*k;
          }
        }
      }
      if(face){
        if(eb>0){
          const e=M.eyes[i];
          if(e){const k=e/255*eb,L=(.299*r+.587*g+.114*b)/255;
            const lift=k*(.35+.65*L);r+=(255-r)*.22*lift+(r-110)*.1*k;g+=(255-g)*.22*lift+(g-110)*.1*k;b+=(255-b)*.22*lift+(b-110)*.1*k;}
        }
        if(shA>0){const e=M.shadow[i];if(e){const a=e/255*shA*.75,L=.299*r+.587*g+.114*b,t=clamp(L/scL,.3,1.6);r+=(sc[0]*t-r)*a;g+=(sc[1]*t-g)*a;b+=(sc[2]*t-b)*a;}}
        if(blA>0){const e=M.blush[i];if(e){const a=e/255*blA*.85,L=.299*r+.587*g+.114*b,t=clamp(L/bcL,.3,1.8);r+=(bc[0]*t-r)*a;g+=(bc[1]*t-g)*a;b+=(bc[2]*t-b)*a;}}
        if(lipA>0||lipG>0){
          const e=M.lips[i];
          if(e){const k=e/255,L=.299*r+.587*g+.114*b;
            if(lipA>0){const t=clamp(L/lcL,.25,2.4),a=k*lipA*.88;r+=(lc[0]*t-r)*a;g+=(lc[1]*t-g)*a;b+=(lc[2]*t-b)*a;}
            if(lipG>0){const h=sstep(110,225,L)*k*lipG*60;r+=h;g+=h;b+=h;}
          }
        }
        if(te>0){
          const e=M.teeth[i];
          if(e){const L=.299*r+.587*g+.114*b,k=e/255*te*sstep(95,170,L);
            r=L+(r-L)*(1-.65*k);g=L+(g-L)*(1-.65*k);b=L+(b-L)*(1-.5*k);const m=1+.14*k;r*=m;g*=m;b*=m;}
        }
        if(lnA>0){
          let e=M.liner[i];const w=M.wing[i]*wg;if(w>e)e=w;
          if(e){const a=e/255*lnA*.95;r*=1-a;g*=1-a;b*=1-a;}
        }
        if(coA>0){
          const c=M.contour[i];
          if(c){const k=c/255*coA*(M.skin?M.skin[i]/255:1)*.75;r*=1-.26*k;g*=1-.36*k;b*=1-.46*k;}
        }
        if(hlA>0){
          const h=M.hl[i];
          if(h){const k=h/255*hlA*(M.skin?M.skin[i]/255:1)*.5;r+=(255-r)*.55*k;g+=(255-g)*.5*k;b+=(255-b)*.45*k;}
        }
        if(brA>0){
          const e=M.brows[i];
          if(e){const a=e/255*brA*.7;r+=(r*.42-r)*a;g+=(g*.36-g)*a;b+=(b*.32-b)*a;}
        }
      }
      if(pm){
        const m=pm[i]/255;
        if(m<1){
          let br,bgc,bb;
          if(bgBlurMode){br=src[j]+(bgb[j]-src[j])*bgAmt;bgc=src[j+1]+(bgb[j+1]-src[j+1])*bgAmt;bb=src[j+2]+(bgb[j+2]-src[j+2])*bgAmt;}
          else{br=bgb[j];bgc=bgb[j+1];bb=bgb[j+2];}
          r=br+(r-br)*m;g=bgc+(g-bgc)*m;b=bb+(b-bb)*m;
        }
      }
      out[j]=r;out[j+1]=g;out[j+2]=b;
    }
    return out;
  }

  /* ===== warp ops ===== */
  faceOps(P){
    const F=this.F,ops=[];if(!F)return ops;
    const fw=dist(F[234],F[454]);
    const A=F[10],B=F[152];let ux=B.x-A.x,uy=B.y-A.y;const l=Math.hypot(ux,uy)||1;ux/=l;uy/=l;const nx=-uy,ny=ux;
    if(Math.abs(Math.atan2(-ux,uy)*180/Math.PI)>55)return ops; // face not upright / map unreliable: no reshaping
    const slim=P.slim/100,eyeBig=P.eyeBig/100,nose=P.nose/100,lip=P.lipFull/100;
    if(slim>0){
      const pts=[[93,.5],[132,.8],[58,1],[172,1],[136,.85],[150,.55],[149,.35],[323,.5],[361,.8],[288,1],[397,1],[365,.85],[379,.55],[378,.35]];
      for(const [i,wt] of pts){
        const p=F[i],t=(p.x-A.x)*nx+(p.y-A.y)*ny,sg=t>0?-1:1,s=fw*.04*slim*wt;
        ops.push({t:'p',x:p.x,y:p.y,r:fw*.3,dx:nx*sg*s,dy:ny*sg*s});
      }
      ops.push({t:'p',x:F[152].x,y:F[152].y-fw*.02,r:fw*.26,dx:-ux*fw*.014*slim,dy:-uy*fw*.014*slim});
    }
    if(eyeBig>0)for(const [o,i] of [[33,133],[263,362]]){
      const c=mid(F[o],F[i]),ew=dist(F[o],F[i]);
      ops.push({t:'b',x:c.x,y:c.y,r:ew*1.35,s:.11*eyeBig});
    }
    if(nose>0){
      const m=mid(F[129],F[358]),nw=dist(F[129],F[358]);
      for(const k of [129,358]){
        const p=F[k];let dx=m.x-p.x,dy=m.y-p.y;const d=Math.hypot(dx,dy)||1;dx/=d;dy/=d;
        ops.push({t:'p',x:p.x,y:p.y,r:nw*.85,dx:dx*nw*.08*nose,dy:dy*nw*.08*nose});
      }
    }
    if(lip>0){
      const c={x:(F[0].x+F[17].x+F[61].x+F[291].x)/4,y:(F[0].y+F[17].y+F[61].y+F[291].y)/4},lw=dist(F[61],F[291]);
      ops.push({t:'v',x:c.x,y:c.y,r:lw*.8,s:.22*lip,ux,uy});ops.push({t:'b',x:c.x,y:c.y,r:lw*.85,s:.05*lip});
    }
    return ops;
  }
  bodyOps(P){
    const ps=this.det.pose;if(!ps)return [];
    const waist=P.waist/100,hips=P.hips/100,legs=P.legs/100;
    if(waist+hips+legs<=0)return [];
    const {W,H}=this,M=this.masks(),pm=M.person;if(!pm)return [];
    const pt=i=>({x:ps[i].x*W,y:ps[i].y*H,v:ps[i].visibility==null?1:ps[i].visibility});
    const hL=pt(23),hR=pt(24),sL=pt(11),sR=pt(12);
    if(hL.v<.5||hR.v<.5||sL.v<.4||sR.v<.4)return [];
    if(hL.y>H*1.02||hR.y>H*1.02)return [];
    const sh=mid(sL,sR),hp=mid(hL,hR);
    let ux=hp.x-sh.x,uy=hp.y-sh.y;const ul=Math.hypot(ux,uy)||1;ux/=ul;uy/=ul;
    const hipW=dist(hL,hR),maxD=Math.max(hipW*3,ul*.8);
    const scan=(p,dx,dy)=>{let last=0;for(let d=0;d<=maxD;d+=2){const x=p.x+dx*d,y=p.y+dy*d;if(x<0||y<0||x>=W||y>=H)break;if(pm[(y|0)*W+(x|0)]>128)last=d;else if(d-last>12)break;}return last;};
    const ops=[];
    const push=(p,ax,ay,amt,both,K)=>{ // (ax,ay) unit cross direction; both sides or just +a side
      const dp=scan(p,ax,ay),dm=both?scan(p,-ax,-ay):0,w=dp+dm;
      if(w<hipW*.6||amt<=0)return;
      const s=w*K*amt;
      ops.push({t:'p',x:p.x+ax*(dp-w*.1),y:p.y+ay*(dp-w*.1),r:w*.55,dx:-ax*s,dy:-ay*s});
      if(both)ops.push({t:'p',x:p.x-ax*(dm-w*.1),y:p.y-ay*(dm-w*.1),r:w*.55,dx:ax*s,dy:ay*s});
    };
    const nx=-uy,ny=ux;
    if(waist>0)push({x:sh.x+(hp.x-sh.x)*.66,y:sh.y+(hp.y-sh.y)*.66},nx,ny,waist,true,.15);
    if(hips>0)push({x:hp.x+ux*ul*.06,y:hp.y+uy*ul*.06},nx,ny,hips*.9,true,.13);
    for(const [h,ki,ai] of [[hL,25,27],[hR,26,28]]){
      const k=pt(ki),a=pt(ai);if(k.v<.4)continue;
      let vx=k.x-h.x,vy=k.y-h.y;const vl=Math.hypot(vx,vy)||1;vx/=vl;vy/=vl;
      let cx=-vy,cy=vx;
      const sideOf=(p)=>((p.x-hp.x)*cx+(p.y-hp.y)*cy)>=0?1:-1;
      for(const t of [.25,.5]){
        if(hips<=0)break;
        const p={x:h.x+(k.x-h.x)*t,y:h.y+(k.y-h.y)*t},s=sideOf(p);
        if(p.y<H)push(p,cx*s,cy*s,hips*.8,false,.13);
      }
      if(legs>0){
        const p1={x:h.x+(k.x-h.x)*.8,y:h.y+(k.y-h.y)*.8},s1=sideOf(p1);
        if(p1.y<H)push(p1,cx*s1,cy*s1,legs*.7,false,.12);
        if(a.v>=.4&&a.y<H*1.03){
          const p={x:k.x+(a.x-k.x)*.35,y:k.y+(a.y-k.y)*.35};
          let wx=a.x-k.x,wy=a.y-k.y;const wl=Math.hypot(wx,wy)||1;wx/=wl;wy/=wl;
          let c2x=-wy,c2y=wx;const s2=((p.x-hp.x)*c2x+(p.y-hp.y)*c2y)>=0?1:-1;
          push(p,c2x*s2,c2y*s2,legs*.6,false,.12);
        }
      }
    }
    return ops;
  }

  /* ===== stage 2: warp ===== */
  stage2(inp,P){
    const ops=[...this.faceOps(P),...this.bodyOps(P)];
    if(!ops.length)return inp;
    const {W,H,N}=this,fld=new Float32Array(N*2);
    let x0=W,y0=H,x1=0,y1=0;
    for(const op of ops){
      const R=op.r,R2=R*R;
      const bx0=Math.max(0,Math.floor(op.x-R)),bx1=Math.min(W-1,Math.ceil(op.x+R)),by0=Math.max(0,Math.floor(op.y-R)),by1=Math.min(H-1,Math.ceil(op.y+R));
      if(bx0<x0)x0=bx0;if(by0<y0)y0=by0;if(bx1>x1)x1=bx1;if(by1>y1)y1=by1;
      for(let y=by0;y<=by1;y++)for(let x=bx0;x<=bx1;x++){
        const ddx=x-op.x,ddy=y-op.y,d2=ddx*ddx+ddy*ddy;if(d2>=R2)continue;
        const q=1-d2/R2,f=q*q,k=(y*W+x)*2;
        if(op.t==='p'){fld[k]+=op.dx*f;fld[k+1]+=op.dy*f;}
        else if(op.t==='v'){const dd=ddx*op.ux+ddy*op.uy;fld[k]+=op.ux*dd*op.s*f;fld[k+1]+=op.uy*dd*op.s*f;}
        else{fld[k]+=ddx*op.s*f;fld[k+1]+=ddy*op.s*f;}
      }
    }
    const out=new Uint8ClampedArray(inp);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const k=(y*W+x)*2,ox=fld[k],oy=fld[k+1];
      if(ox*ox+oy*oy<1e-4)continue;
      let sx=x-ox,sy=y-oy;sx=sx<0?0:sx>W-1.001?W-1.001:sx;sy=sy<0?0:sy>H-1.001?H-1.001:sy;
      const ix=sx|0,iy=sy|0,fx=sx-ix,fy=sy-iy,a=(iy*W+ix)*4,b=a+4,c=a+W*4,d=c+4,o=(y*W+x)*4;
      const w1=(1-fx)*(1-fy),w2=fx*(1-fy),w3=(1-fx)*fy,w4=fx*fy;
      out[o]=inp[a]*w1+inp[b]*w2+inp[c]*w3+inp[d]*w4;
      out[o+1]=inp[a+1]*w1+inp[b+1]*w2+inp[c+1]*w3+inp[d+1]*w4;
      out[o+2]=inp[a+2]*w1+inp[b+2]*w2+inp[c+2]*w3+inp[d+2]*w4;
    }
    return out;
  }

  /* ===== stage 3: global adjust + filter ===== */
  stage3(inp,P){
    const A=makeAdjust(P);
    if(!A)return inp;
    return adjustPass(inp,this.W,this.H,A);
  }
}

/* ---------- filters / adjust ---------- */
export const FILTERS={
  none:{},
  soft:{con:-.08,sat:-.05,fade:.25,warm:.08,ex:.08},
  vivid:{con:.2,sat:.38,ex:.02},
  warm:{warm:.5,sat:.08,tint:.05},
  cool:{warm:-.45,sat:.02,tint:-.04},
  film:{con:.12,sat:-.12,fade:.4,warm:.2,vig:.3,grain:.3},
  mono:{sat:-1,con:.12},
  noir:{sat:-1,con:.5,ex:-.12,vig:.4},
  rose:{tint:.38,warm:.12,sat:.1,fade:.15,ex:.04},
  golden:{warm:.7,sat:.15,ex:.05,fade:.1},
  matte:{con:-.15,fade:.55,sat:-.1},
  cream:{warm:.3,fade:.2,sat:-.12,ex:.1,con:-.05},
  dreamy:{con:-.1,fade:.2,ex:.15,sat:.05,warm:.1,tint:.12},
  moody:{con:.25,sat:-.2,ex:-.2,warm:-.12,vig:.35},
};
export function makeAdjust(P){
  const f=FILTERS[P.filter]||{},fa=P.filterAmt/100;
  const g=k=>(f[k]||0)*fa;
  const A={
    ex:P.exposure/100*1.2+g('ex')*1.2,
    con:P.contrast/100*.7+g('con')*.7,
    hi:P.highlights/100,sh:P.shadows/100,
    sat:P.saturation/100+g('sat'),
    warm:P.warmth/100+g('warm'),tint:P.tint/100+g('tint'),
    fade:P.fade/100+g('fade'),
    sharp:P.sharpen/100,
    vig:P.vignette/100+g('vig'),grain:P.grain/100+g('grain'),
  };
  const any=Object.values(A).some(v=>Math.abs(v)>1e-3);
  return any?A:null;
}
export function adjustPass(inp,W,H,A){
  const N=W*H,out=new Uint8ClampedArray(inp.length);
  const ex=Math.pow(2,A.ex),con=1+A.con,sat=1+A.sat;
  let bl=null;
  if(A.sharp>0)bl=blur(inp,W,H,Math.max(1,Math.max(W,H)/900),4,3,1);
  const cx=W/2,cy=H/2,md=Math.hypot(cx,cy);
  for(let i=0,j=0;i<N;i++,j+=4){
    let r=inp[j]*ex,g=inp[j+1]*ex,b=inp[j+2]*ex;
    if(A.warm){r+=A.warm*20;b-=A.warm*20;}
    if(A.tint){g-=A.tint*14;r+=A.tint*5;b+=A.tint*5;}
    if(A.con){r=(r-128)*con+128;g=(g-128)*con+128;b=(b-128)*con+128;}
    let L=.299*r+.587*g+.114*b;
    if(A.hi||A.sh){
      const t=clamp(L/255,0,1),add=A.sh*50*(1-t)*(1-t)-A.hi*50*t*t;
      r+=add;g+=add;b+=add;L+=add;
    }
    if(A.sat){r=L+(r-L)*sat;g=L+(g-L)*sat;b=L+(b-L)*sat;}
    if(A.fade>0){const f=A.fade;r=r*(1-f*.18)+f*34;g=g*(1-f*.18)+f*32;b=b*(1-f*.18)+f*38;}
    if(bl){const k=A.sharp*1.3;r+=(r-bl[j])*k;g+=(g-bl[j+1])*k;b+=(b-bl[j+2])*k;}
    if(A.vig>0){
      const x=i%W,y=(i/W)|0,d=Math.hypot(x-cx,y-cy)/md,v=1-A.vig*.75*sstep(.35,1,d);
      r*=v;g*=v;b*=v;
    }
    if(A.grain>0){
      let h=(i*374761393+668265263)|0;h=(h^(h>>>13))*1274126177|0;h=h^(h>>>16);
      const n=((h>>>0)/4294967296-.5)*A.grain*46;r+=n;g+=n;b+=n;
    }
    out[j]=r;out[j+1]=g;out[j+2]=b;out[j+3]=255;
  }
  return out;
}
