/* Grid planner: see how your Instagram profile grid will look and reorder before posting. Plans only, never posts. */
let ctx=null,root=null,store=null,posts=[],cfg={id:'gridCfg',handle:'yourname',crop:'34'},sel=-1,swapMode=false;
const urls=new Map();
const url=p=>{if(!urls.has(p.id))urls.set(p.id,URL.createObjectURL(p.blob));return urls.get(p.id);};
const el=h=>{const d=document.createElement('div');d.innerHTML=h.trim();return d.firstElementChild;};
const esc=s=>(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
const loadImg=src=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});

export async function mount(rootEl,c){
  ctx=c;root=rootEl;store=c.store;sel=-1;swapMode=false;
  const saved=await store.get('kv','gridCfg');if(saved)cfg=saved;
  await refresh();render();
}
export function unmount(){for(const u of urls.values())URL.revokeObjectURL(u);urls.clear();document.querySelectorAll('.gp-modal').forEach(m=>m.remove());if(root)root.innerHTML='';}
async function refresh(){posts=(await store.all('grid')).sort((a,b)=>a.order-b.order);}
async function saveOrder(){for(let i=0;i<posts.length;i++){posts[i].order=i;await store.put('grid',posts[i]);}}

function render(){
  root.innerHTML='';
  const planned=posts.filter(p=>!p.posted).length,posted=posts.length-planned;
  const head=el(`<div class="gp-head"><div class="gp-ava">${esc((cfg.handle||'g')[0]).toUpperCase()}</div>
    <div><button class="gp-handle" id="hd">@${esc(cfg.handle)}</button><div class="hint" style="margin:2px 0 0">${planned} planned · ${posted} posted</div></div></div>`);
  head.querySelector('#hd').onclick=async()=>{const v=prompt('Your Instagram name',cfg.handle);if(v!==null){cfg.handle=v.replace(/^@/,'').trim()||'yourname';await store.put('kv',cfg);render();}};
  root.appendChild(head);
  const bar=el(`<div class="tool-pad" style="padding-bottom:0"><div class="row" style="gap:8px"><button class="primary" id="add" style="flex:1">＋ Add photos</button><button class="ghost" id="shr">Share preview</button></div>
    <div class="chips" style="margin-top:10px">${[['34','Tile 3:4'],['11','Square'],['full','Full photo']].map(([k,l])=>`<button class="chip ${cfg.crop===k?'on':''}" data-k="${k}">${l}</button>`).join('')}</div></div>`);
  const fi=el('<input type="file" accept="image/*" multiple hidden>');
  bar.querySelector('#add').onclick=()=>fi.click();
  fi.onchange=async()=>{const fl=[...fi.files];fi.value='';await addFiles(fl);};
  bar.querySelector('.chips').onclick=async e=>{const k=e.target.closest('.chip');if(k){cfg.crop=k.dataset.k;await store.put('kv',cfg);render();}};
  bar.querySelector('#shr').onclick=sharePreview;
  bar.appendChild(fi);root.appendChild(bar);
  if(!posts.length){root.appendChild(el('<p class="hint" style="text-align:center;padding:24px 28px">Add the photos you plan to post. Drag them around to see how your profile will look. The top-left is the newest post.</p>'));return;}
  const g=el(`<div class="gp-grid ${cfg.crop}"></div>`);
  posts.forEach((p,i)=>{
    const t=el(`<button class="gp-tile ${i===sel?'sel':''}"><img src="${url(p)}" alt="">${p.posted?'<i class="gp-p">✓</i>':''}${p.caption?'<i class="gp-c">✎</i>':''}</button>`);
    t.onclick=()=>tapTile(i);g.appendChild(t);
  });
  root.appendChild(g);
  if(sel>=0){
    const ab=el(`<div class="gp-actions"><button id="l">◀ Earlier</button><button id="r">Later ▶</button><button id="f">⤒ First</button><button id="s" class="${swapMode?'on':''}">⇄ Swap</button><button id="d">Details</button></div>`);
    ab.querySelector('#l').onclick=()=>move(sel,sel-1);ab.querySelector('#r').onclick=()=>move(sel,sel+1);ab.querySelector('#f').onclick=()=>move(sel,0);
    ab.querySelector('#s').onclick=()=>{swapMode=!swapMode;render();if(swapMode)ctx.toast('Tap another photo to swap');};
    ab.querySelector('#d').onclick=()=>details(posts[sel]);
    root.appendChild(ab);
  }
}
function tapTile(i){
  if(sel>=0&&swapMode&&i!==sel){[posts[sel],posts[i]]=[posts[i],posts[sel]];sel=i;swapMode=false;saveOrder().then(render);return;}
  sel=sel===i?-1:i;swapMode=false;render();
}
function move(from,to){
  if(to<0||to>=posts.length||from===to)return;
  const [p]=posts.splice(from,1);posts.splice(to,0,p);sel=to;saveOrder().then(render);
}
async function addFiles(files){
  if(!files.length)return;ctx.toast('Adding '+files.length+' photo'+(files.length>1?'s':'')+'…');
  await store.keepSafe();
  for(const f of files){
    try{
      const u=URL.createObjectURL(f),im=await loadImg(u),S=Math.min(1,1350/Math.max(im.naturalWidth,im.naturalHeight));
      const c=document.createElement('canvas');c.width=Math.round(im.naturalWidth*S);c.height=Math.round(im.naturalHeight*S);c.getContext('2d').drawImage(im,0,0,c.width,c.height);
      URL.revokeObjectURL(u);
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));
      await store.put('grid',{id:store.uid(),blob,caption:'',date:'',posted:false,order:-posts.length-1+Math.random()*0.001,created:Date.now()});
      posts=(await store.all('grid')).sort((a,b)=>a.order-b.order);
    }catch(e){console.warn(e);}
  }
  // new photos go to the front (newest first)
  posts=(await store.all('grid')).sort((a,b)=>a.order-b.order);await saveOrder();render();
}
function details(p){
  const m=el(`<div class="wd-modal gp-modal"><div class="card"><img class="gp-big" src="${url(p)}" alt="">
    <textarea id="cap" placeholder="Caption / notes for this post" rows="3">${esc(p.caption)}</textarea>
    <label class="chip-row">Planned date <input type="date" id="dt" value="${esc(p.date)}"></label>
    <label class="chip-row"><input type="checkbox" id="po" ${p.posted?'checked':''}> Already posted</label>
    <button class="primary xl" id="s">Save</button><button class="ghost xl" id="e">Edit in Glow</button><button class="ghost xl" id="sh">Save / Share photo</button>
    <button class="link" id="rm">Remove from planner</button><button class="link" id="x">Close</button></div></div>`);
  document.body.appendChild(m);
  m.querySelector('#x').onclick=()=>m.remove();
  m.querySelector('#s').onclick=async()=>{p.caption=m.querySelector('#cap').value;p.date=m.querySelector('#dt').value;p.posted=m.querySelector('#po').checked;await store.put('grid',p);m.remove();render();};
  m.querySelector('#e').onclick=async()=>{const im=await loadImg(url(p));m.remove();ctx.openEditor(im);};
  m.querySelector('#sh').onclick=()=>shareBlob(p.blob,'post.jpg');
  m.querySelector('#rm').onclick=async()=>{if(!confirm('Remove this photo from the planner?'))return;await store.del('grid',p.id);m.remove();sel=-1;await refresh();render();};
}
async function shareBlob(blob,name){
  const f=new File([blob],name,{type:blob.type||'image/jpeg'});
  try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}}catch(e){if(e.name==='AbortError')return;}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();
}
async function sharePreview(){
  if(!posts.length){ctx.toast('Add photos first');return;}
  const W=1080,gap=4,tw=(W-gap*2)/3,th=cfg.crop==='11'?tw:tw*4/3,rows=Math.ceil(posts.length/3),H=Math.round(rows*(th+gap)+gap);
  const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,W,H);
  for(let i=0;i<posts.length;i++){
    const im=await loadImg(url(posts[i])),cx=(i%3)*(tw+gap),cy=Math.floor(i/3)*(th+gap);
    const s=Math.max(tw/im.width,th/im.height),w=im.width*s,h=im.height*s;
    x.save();x.beginPath();x.rect(cx,cy,tw,th);x.clip();x.drawImage(im,cx+(tw-w)/2,cy+(th-h)/2,w,h);x.restore();
  }
  shareBlob(await new Promise(r=>c.toBlob(r,'image/jpeg',.9)),'grid-preview.jpg');
}
