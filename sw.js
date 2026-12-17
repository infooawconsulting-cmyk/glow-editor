const V='glow-v1';
const CORE=['./','index.html','style.css','app.js','engine.js','manifest.json','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','lib/vision_bundle.mjs'];
const BIG=['lib/vision_wasm_internal.js','lib/vision_wasm_internal.wasm','lib/vision_wasm_module_internal.js','lib/vision_wasm_module_internal.wasm','models/face_landmarker.task','models/selfie_multiclass.tflite','models/pose_landmarker_lite.task'];
self.addEventListener('install',e=>{
  e.waitUntil((async()=>{
    const c=await caches.open(V);
    await c.addAll(CORE);
    // big files: best effort, don't fail install if one is missing
    await Promise.all(BIG.map(u=>c.add(u).catch(()=>{})));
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
  const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
  e.respondWith((async()=>{
    const c=await caches.open(V);
    const hit=await c.match(r,{ignoreSearch:true});
    if(hit)return hit;
    try{
      const res=await fetch(r);
      if(res.ok&&res.status===200)c.put(r,res.clone());
      return res;
    }catch(err){
      if(r.mode==='navigate')return (await c.match('index.html'))||Response.error();
      return Response.error();
    }
  })());
});
