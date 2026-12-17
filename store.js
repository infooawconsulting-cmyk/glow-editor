/* Tiny IndexedDB helper shared by all tools. Everything stays on the phone. */
const DB='glow-studio',VER=1,STORES=['items','outfits','plans','diary','grid','kv'];
let dbp=null;
function open(){
  return dbp||(dbp=new Promise((res,rej)=>{
    const r=indexedDB.open(DB,VER);
    r.onupgradeneeded=()=>{for(const s of STORES)if(!r.result.objectStoreNames.contains(s))r.result.createObjectStore(s,{keyPath:'id'});};
    r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
  }));
}
async function tx(store,mode,fn){
  const db=await open();
  return new Promise((res,rej)=>{
    const t=db.transaction(store,mode),s=t.objectStore(store),r=fn(s);
    t.oncomplete=()=>res(r&&r.result);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error);
  });
}
export const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
export const put=(s,o)=>tx(s,'readwrite',st=>st.put(o)).then(()=>o);
export const get=(s,id)=>tx(s,'readonly',st=>st.get(id));
export const all=(s)=>tx(s,'readonly',st=>st.getAll());
export const del=(s,id)=>tx(s,'readwrite',st=>st.delete(id));
export const clear=(s)=>tx(s,'readwrite',st=>st.clear());
let asked=false;
/** ask the browser not to evict our data (best effort) */
export async function keepSafe(){if(asked)return;asked=true;try{if(navigator.storage&&navigator.storage.persist)await navigator.storage.persist();}catch(e){}}

/* ---- backup / restore: one JSON file with everything (images as data URLs) ---- */
const b2d=b=>new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b);});
const d2b=d=>fetch(d).then(r=>r.blob());
async function enc(v){
  if(v instanceof Blob)return {__blob:await b2d(v)};
  if(Array.isArray(v))return Promise.all(v.map(enc));
  if(v&&typeof v==='object'){const o={};for(const k in v)o[k]=await enc(v[k]);return o;}
  return v;
}
async function dec(v){
  if(v&&v.__blob)return d2b(v.__blob);
  if(Array.isArray(v))return Promise.all(v.map(dec));
  if(v&&typeof v==='object'){const o={};for(const k in v)o[k]=await dec(v[k]);return o;}
  return v;
}
export async function exportAll(){
  const out={app:'glow-studio',version:1,date:new Date().toISOString(),data:{}};
  for(const s of STORES)out.data[s]=await enc(await all(s));
  return new Blob([JSON.stringify(out)],{type:'application/json'});
}
export async function importAll(file){
  const j=JSON.parse(await file.text());
  if(j.app!=='glow-studio')throw new Error('Not a Glow backup file');
  for(const s of STORES){for(const o of (j.data[s]||[]))await put(s,await dec(o));}
}
