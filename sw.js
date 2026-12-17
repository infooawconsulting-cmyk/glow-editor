const V='glow-v2';
const CORE=['./','index.html','style.css','app.js','engine.js','manifest.json','tools.css','shell.js','store.js','tools/bestshot.js','tools/wardrobe.js','tools/grid.js','tools/pose.js','tools/diary.js','tools/colours.js','tools/wardrobe-extra.js','tools/wardrobe-ui.js','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','lib/vision_bundle.mjs'];
const BIG=['lib/vision_wasm_internal.js','lib/vision_wasm_internal.wasm','lib/vision_wasm_module_internal.js','lib/vision_wasm_module_internal.wasm','models/face_landmarker.task','models/selfie_multiclass.tflite','models/pose_landmarker_lite.task','models/interactive_segmentation.task'];
self.addEventListener('install',e=>{
  e.waitUntil((async()=>{
    const c=await caches.open(V);
    await c.addAll(CORE);
    await Promise.all(BIG.map(async u=>{try{if(!(await c.match(u)))await c.add(u);}catch(e){}})); // only fetch big files we don't already have
    self.skipWaiting();
  })());
});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    for(const k of await caches.keys())if(k!==V)await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin)return;
  const heavy=/\/(models|lib)\//.test(u.pathname);
  e.respondWith((async()=>{
    const c=await caches.open(V);
    if(heavy){ // big files never change: cache first
      const hit=await c.match(r,{ignoreSearch:true});if(hit)return hit;
      const res=await fetch(r);if(res.ok)c.put(r,res.clone());return res;
    }
    // app files: network first so updates arrive automatically, cache when offline
    try{
      const res=await fetch(r,{cache:'no-cache'});
      if(res.ok){c.put(r,res.clone());return res;}
      const old=await c.match(r,{ignoreSearch:true})||(r.mode==='navigate'&&await c.match('index.html'));
      return old||res; // link gone / server error: keep using the saved copy
    }catch(err){
      const hit=await c.match(r,{ignoreSearch:true})||(r.mode==='navigate'&&await c.match('index.html'));
      return hit||Response.error();
    }
  })());
});
