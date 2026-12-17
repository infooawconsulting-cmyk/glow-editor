/* Home screen + tool launcher. The photo editor (app.js) is untouched and just shown/hidden. */
import * as store from './store.js';
const $=s=>document.querySelector(s);
const TOOLS=[
  {id:'edit',icon:'✨',name:'Photo editor',desc:'Retouch, makeup, filters, backgrounds',kind:'editor'},
  {id:'bestshot',icon:'📸',name:'Best shot',desc:'Pick your best photo from many',load:()=>import('./tools/bestshot.js')},
  {id:'wardrobe',icon:'👗',name:'Wardrobe',desc:'Cut out clothes, build & plan outfits',load:()=>import('./tools/wardrobe.js')},
  {id:'grid',icon:'🧩',name:'Grid planner',desc:'Preview your Instagram grid',load:()=>import('./tools/grid.js')},
  {id:'pose',icon:'🕺',name:'Pose copy',desc:'Match a pose with a live overlay',load:()=>import('./tools/pose.js')},
  {id:'diary',icon:'🌿',name:'Skin diary',desc:'Daily selfies & products log',load:()=>import('./tools/diary.js')},
  {id:'colours',icon:'🎨',name:'Colour guide',desc:'Colours that suit you',load:()=>import('./tools/colours.js')},
];
const home=$('#home'),appEl=$('#app'),tv=$('#toolview'),tb=$('#toolBody'),tt=$('#toolTitle');
let cur=null;

function toast(m,ms=2600){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),ms);}
function showHome(){
  if(cur&&cur.mod&&cur.mod.unmount){try{cur.mod.unmount();}catch(e){}}
  cur=null;tb.innerHTML='';tv.hidden=true;appEl.hidden=true;home.hidden=false;window.scrollTo(0,0);
}
function showEditor(){home.hidden=true;tv.hidden=true;appEl.hidden=false;}
const ctx={
  toast,store,
  /** send an Image/canvas into the photo editor */
  async openEditor(imgOrCanvas){
    showEditor();
    if(window.GlowAPI)await window.GlowAPI.openImage(imgOrCanvas);
  },
  home:showHome,
};
async function openTool(t){
  if(t.kind==='editor'){showEditor();return;}
  if(t.soon){toast(t.name+' is coming soon ✨');return;}
  home.hidden=true;appEl.hidden=true;tv.hidden=false;tt.textContent=t.name;tb.innerHTML='<div class="tspin"><div class="spin"></div></div>';
  try{
    const mod=await t.load();cur={t,mod};tb.innerHTML='';
    await mod.mount(tb,ctx);
  }catch(e){console.error(e);tb.innerHTML='<p class="hint" style="padding:20px">Could not open this tool. Go back and try again.</p>';}
}
function renderHome(){
  const g=$('#homeGrid');g.innerHTML='';
  for(const t of TOOLS){
    const b=document.createElement('button');b.className='tile'+(t.soon?' soon':'')+(t.kind==='editor'?' hero':'');
    b.innerHTML=`<i>${t.icon}</i><b>${t.name}</b><span>${t.desc}</span>${t.soon?'<em>Soon</em>':''}`;
    b.onclick=()=>openTool(t);g.appendChild(b);
  }
}
$('#toolBack').onclick=showHome;
$('#btnHome').onclick=showHome;
/* backup / restore */
$('#homeBackup').onclick=async()=>{
  try{const b=await store.exportAll();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='glow-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();toast('Backup saved');}catch(e){toast('Backup failed');}
};
$('#homeRestore').onclick=()=>$('#restoreFile').click();
$('#restoreFile').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{await store.importAll(f);toast('Backup restored ✓');}catch(err){toast('That file is not a Glow backup');}};
renderHome();
window.__shell={showHome,showEditor,ctx};
