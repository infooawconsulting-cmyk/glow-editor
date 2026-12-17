/* Wardrobe helpers: pure logic, no AI. Colour detection, outfit suggestions, packing lists, stats, auto-placement on a photo. */
export const CATS=['Tops','Bottoms','Dresses','Outerwear','Shoes','Bags','Accessories','Other'];
export const OCCASIONS=['Casual','Work','Evening','Party','Sport','Beach'];
export const SEASONS=['All year','Spring / Summer','Autumn / Winter'];
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
export const today=()=>new Date().toISOString().slice(0,10);
export const daysAgo=d=>Math.round((Date.now()-new Date(d+'T12:00:00').getTime())/864e5);

/* ---------- colour ---------- */
export function rgb2hsl(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2;let h=0,s=0;
  if(mx!==mn){const d=mx-mn;s=l>.5?d/(2-mx-mn):d/(mx+mn);h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h*=60;}return {h,s,l};}
export const hexRGB=h=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
export const toHex=(r,g,b)=>'#'+[r,g,b].map(v=>Math.round(clamp(v,0,255)).toString(16).padStart(2,'0')).join('');
/** dominant colour of a cut-out canvas: average of the central opaque pixels, ignoring extreme shadows/highlights */
export function dominantColour(canvas){
  const S=Math.min(1,96/Math.max(canvas.width,canvas.height)),w=Math.max(4,Math.round(canvas.width*S)),h=Math.max(4,Math.round(canvas.height*S));
  const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(canvas,0,0,w,h);
  const d=x.getImageData(0,0,w,h).data,px=[];
  for(let i=0;i<d.length;i+=4)if(d[i+3]>200)px.push([d[i],d[i+1],d[i+2]]);
  if(!px.length)return '#808080';
  px.sort((a,b)=>(a[0]*.3+a[1]*.59+a[2]*.11)-(b[0]*.3+b[1]*.59+b[2]*.11));
  const s=px.slice(Math.floor(px.length*.1),Math.ceil(px.length*.9));let r=0,g=0,b=0;for(const p of s){r+=p[0];g+=p[1];b+=p[2];}
  const n=s.length||1;return toHex(r/n,g/n,b/n);
}
export function colourName(hex){
  const [r,g,b]=hexRGB(hex),{h,s,l}=rgb2hsl(r,g,b);
  if(l<.14)return 'Black';if(l>.9&&s<.3)return 'White';
  if(s<.12)return l<.4?'Charcoal':l>.75?'Light grey':'Grey';
  if(s<.28&&h>=20&&h<65)return l>.62?'Beige':'Taupe';
  if(h<15||h>=345)return l<.3?'Burgundy':l>.7?'Pink':'Red';
  if(h<40)return l<.38?'Brown':l>.7?'Peach':'Orange';
  if(h<65)return l>.7?'Cream':'Yellow';
  if(h<170)return l<.3?'Dark green':'Green';
  if(h<200)return 'Teal';
  if(h<255)return l<.3?'Navy':'Blue';
  if(h<290)return 'Purple';
  return l>.7?'Pink':'Magenta';
}
const NEUTRALS=new Set(['Black','White','Charcoal','Light grey','Grey','Beige','Taupe','Cream','Brown','Navy']);
export const isNeutral=hex=>NEUTRALS.has(colourName(hex));
function hueOf(hex){const [r,g,b]=hexRGB(hex);return rgb2hsl(r,g,b).h;}
const hdiff=(a,b)=>{let d=Math.abs(a-b)%360;return d>180?360-d:d;};
/** how well two item colours go together, 0..1 */
export function pairScore(a,b){
  const na=isNeutral(a),nb=isNeutral(b);
  if(na&&nb)return .85;
  if(na||nb)return .95;
  const d=hdiff(hueOf(a),hueOf(b));
  return d<25?.9:d<55?.78:(d>150&&d<210)?.72:d>100&&d<140?.5:.35;
}

/* ---------- palette fit (from the Colour guide) ---------- */
const lin=c=>{c/=255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);};
function lab(r,g,b){const R=lin(r),G=lin(g),B=lin(b);let x=(R*.4124+G*.3576+B*.1805)/.95047,y=R*.2126+G*.7152+B*.0722,z=(R*.0193+G*.1192+B*.9505)/1.08883;const f=t=>t>.008856?Math.cbrt(t):7.787*t+16/116;x=f(x);y=f(y);z=f(z);return {L:116*y-16,a:500*(x-y),b:200*(y-z)};}
const dE=(p,q)=>Math.hypot(p.L-q.L,p.a-q.a,p.b-q.b);
export function fitsPalette(hex,palette){const L=lab(...hexRGB(hex));return Math.min(...palette.map(h=>dE(L,lab(...hexRGB(h)))))<22;}

/* ---------- usage ---------- */
export const wornDates=it=>it.worn||[];
export const lastWorn=it=>{const w=wornDates(it);return w.length?w.slice().sort().pop():null;};
export const notWornDays=it=>{const l=lastWorn(it);return l?daysAgo(l):9999;};

/* ---------- outfit suggestions ---------- */
function pick(arr){return arr[Math.floor(Math.random()*arr.length)];}
function matches(it,f){
  if(it.wish)return false;
  if(f.season&&f.season!=='All year'&&it.season&&it.season!=='All year'&&it.season!==f.season)return false;
  if(f.occasion&&it.tags&&it.tags.length&&!it.tags.includes(f.occasion))return false;
  return true;
}
/** returns up to n distinct outfits: arrays of item ids */
export function suggest(items,f={},n=3){
  const pool=items.filter(i=>matches(i,f));
  const by=c=>pool.filter(i=>i.cat===c);
  const tops=by('Tops'),bots=by('Bottoms'),dr=by('Dresses'),out=by('Outerwear'),sh=by('Shoes'),bg=by('Bags');
  if(!((tops.length&&bots.length)||dr.length))return [];
  const wRecent=it=>Math.min(1,notWornDays(it)/30); // prefer things not worn lately
  const results=[],seen=new Set();
  for(let t=0;t<400;t++){
    const set=[];
    if(dr.length&&(!tops.length||!bots.length||Math.random()<.3))set.push(pick(dr));
    else{if(!tops.length||!bots.length)continue;set.push(pick(tops),pick(bots));}
    if(out.length&&Math.random()<.5)set.push(pick(out));
    if(sh.length)set.push(pick(sh));
    if(bg.length&&Math.random()<.6)set.push(pick(bg));
    const key=set.map(i=>i.id).sort().join();if(seen.has(key))continue;seen.add(key);
    let s=0,c=0;for(let i=0;i<set.length;i++)for(let j=i+1;j<set.length;j++){s+=pairScore(set[i].color||'#808080',set[j].color||'#808080');c++;}
    const harmony=c?s/c:1,fresh=set.reduce((a,i)=>a+wRecent(i),0)/set.length;
    const accent=set.filter(i=>!isNeutral(i.color||'#808080')).length;
    results.push({ids:set.map(i=>i.id),score:harmony*.65+fresh*.25+(accent<=2?.1:0)+Math.random()*.05});
  }
  results.sort((a,b)=>b.score-a.score);
  // keep varied picks: no two share the same main piece
  const out2=[],used=new Set();
  for(const r of results){const main=r.ids[0];if(used.has(main)&&out2.length<results.length)continue;used.add(main);out2.push(r.ids);if(out2.length>=n)break;}
  return out2;
}

/* ---------- packing ---------- */
export function packList(items,{days,occasions=[],season='All year'}){
  const f={season,occasion:null};
  let pool=items.filter(i=>matches(i,f));
  if(occasions.length)pool=pool.filter(i=>!i.tags||!i.tags.length||occasions.some(o=>i.tags.includes(o)));
  const want={Tops:Math.min(8,Math.max(2,Math.ceil(days*.7))),Bottoms:Math.min(5,Math.max(1,Math.ceil(days/2.5))),Dresses:occasions.some(o=>['Evening','Party','Beach'].includes(o))?Math.min(3,Math.ceil(days/3)):0,Outerwear:days>2?2:1,Shoes:Math.min(3,Math.max(1,Math.ceil(days/4)+1)),Bags:1,Accessories:2};
  // build a small palette: favour neutrals that mix with everything + the two most common accent hues
  const neutrals=pool.filter(i=>isNeutral(i.color||'#808080'));
  const chosen=[];
  for(const [cat,n] of Object.entries(want)){
    let c=pool.filter(i=>i.cat===cat);
    c.sort((a,b)=>(isNeutral(b.color||'#808080')?1:0)-(isNeutral(a.color||'#808080')?1:0)||notWornDays(b)-notWornDays(a));
    // greedy: keep colours compatible with what is already chosen
    const take=[];
    for(const it of c){if(take.length>=n)break;const ok=chosen.concat(take).every(o=>pairScore(o.color||'#808080',it.color||'#808080')>=.7);if(ok||take.length<Math.ceil(n/2))take.push(it);}
    chosen.push(...take);
  }
  void neutrals;
  return chosen;
}

/* ---------- statistics ---------- */
export function stats(items){
  const own=items.filter(i=>!i.wish);
  const byCat=CATS.map(c=>[c,own.filter(i=>i.cat===c).length]).filter(x=>x[1]);
  const byColour={};own.forEach(i=>{const n=colourName(i.color||'#808080');(byColour[n]=byColour[n]||{n:0,hex:i.color||'#808080'}).n++;});
  const mostWorn=own.filter(i=>wornDates(i).length).sort((a,b)=>wornDates(b).length-wornDates(a).length).slice(0,5);
  const never=own.filter(i=>!wornDates(i).length);
  const stale=own.filter(i=>wornDates(i).length&&notWornDays(i)>=90).sort((a,b)=>notWornDays(b)-notWornDays(a));
  return {total:own.length,byCat,byColour:Object.entries(byColour).sort((a,b)=>b[1].n-a[1].n),mostWorn,never,stale};
}

/* ---------- auto-place on a photo of her (uses body landmarks) ---------- */
const RANK={Bottoms:0,Dresses:1,Tops:2,Outerwear:3,Shoes:4,Bags:5,Accessories:6,Other:7};
/** lm: 33 pose landmarks in canvas pixels; items: [{id,cat,w,h (native)}]; returns layout entries (x,y in 0..1, s scale vs 0.42*CW, r deg) */
export function autoPlace(items,lm,CW,CH){
  const v=(i)=>lm[i],mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  const sh=mid(v(11),v(12)),shW=Math.hypot(v(11).x-v(12).x,v(11).y-v(12).y);
  const hipsOk=(v(23).visibility??1)>.35&&(v(24).visibility??1)>.35;
  const hp=hipsOk?mid(v(23),v(24)):{x:sh.x,y:sh.y+shW*1.7};
  const hpW=hipsOk?Math.hypot(v(23).x-v(24).x,v(23).y-v(24).y):shW*.9;
  const torso=Math.max(shW*.9,Math.hypot(hp.x-sh.x,hp.y-sh.y));
  const ankOk=(v(27).visibility??1)>.35&&(v(28).visibility??1)>.35;
  const kn=mid(v(25),v(26)),an=ankOk?mid(v(27),v(28)):{x:hp.x,y:hp.y+torso*2.2};
  const cx=(sh.x+hp.x)/2,body=Math.max(shW,hpW);
  const out=[];
  for(const it of items.slice().sort((a,b)=>RANK[a.cat]-RANK[b.cat])){
    const ar=it.h/it.w;let boxW,boxH,x=cx,top=null,cy=null;
    switch(it.cat){
      case 'Tops': boxW=body*2.0;boxH=torso*1.25;top=sh.y-torso*.08;break;
      case 'Outerwear': boxW=body*2.4;boxH=torso*1.55;top=sh.y-torso*.1;break;
      case 'Bottoms': boxW=Math.max(hpW*2.3,shW*1.4);boxH=Math.max(torso*1.3,an.y-hp.y);top=hp.y-torso*.1;x=hp.x;break;
      case 'Dresses': boxW=shW*2.0;boxH=Math.max(torso*1.8,kn.y-sh.y);top=sh.y-torso*.08;break;
      case 'Shoes': boxW=Math.max(hpW*1.3,Math.abs(v(27).x-v(28).x)*1.4);boxH=torso*.35;cy=Math.min(CH*.95,an.y);x=an.x;break;
      case 'Bags': {const wr=(v(15).visibility??1)>(v(16).visibility??1)?v(15):v(16);boxW=shW*.9;boxH=torso*.8;x=wr.x;cy=wr.y;break;}
      default: boxW=shW*.6;boxH=torso*.4;x=sh.x;cy=sh.y-torso*.35;
    }
    const w=Math.min(boxW,boxH/ar),h=w*ar,y=cy!=null?cy:top+h/2;
    out.push({id:it.id,x:clamp(x/CW,0,1),y:clamp(y/CH,0,1),s:clamp(w/(CW*.42),.08,2.2),r:0});
  }
  return out;
}
