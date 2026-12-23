// Only fixed public assets may leave this worker. Text is passed only to the local renderer.
const weights={
  "tokenizer_config.json": "be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20",
  "tokenizer.json": "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
  "config.json": "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f",
  "onnx/model_quantized.onnx": "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478"
};
const VOICES=new Set(['af_heart','af_bella','bf_emma','bf_isabella']);
const revision='1939ad2a8e416c0acfeecc08a694d14ef25f2231',direct=globalThis.fetch.bind(globalThis);
let downloads=false;
globalThis.fetch=async (input,init)=>{
 const url=new URL(input?.url||input,location.href);
 if(url.origin===location.origin&&url.pathname.includes('/neural-assets/'))return direct(input,init);
 const file=url.pathname.split('/resolve/main/')[1];
 if(url.hostname!=='huggingface.co')throw Error('Unknown voice resource');
 if(/^voices\/(af_bella|bf_emma|bf_isabella)\.bin$/.test(file||'')){
  const source='https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/'+revision+'/'+file;
  const r=await direct(source,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!r.ok)throw Error('Voice unavailable');
  const a=await r.arrayBuffer();
  if(a.byteLength!==522240)throw Error('Unexpected voice weights');
  return new Response(a);
 }
 if(!Object.hasOwn(weights,file))throw Error('Unknown voice resource');
 const source='https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/'+revision+'/'+file;
 let cache;
 try{cache=await caches.open('emily-kokoro-'+revision)}catch{}
 for(let attempt=0;attempt<2;attempt++){
  const hit=attempt===0?await cache?.match(source):null;
  if(!hit&&!downloads)throw Error('Voice weights not stored');
  const r=hit||await direct(source,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!r.ok)throw Error('Missing voice resource');
  const a=await r.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==weights[file]){await cache?.delete(source);if(hit)continue;throw Error('Voice resource changed')}
  const result=new Response(a,{headers:{'Content-Length':String(a.byteLength),'Content-Type':file.endsWith('.json')?'application/json':'application/octet-stream'}});
  if(!hit&&cache)try{await cache.put(source,result.clone())}catch{}
  return result;
 }
 throw Error('Unable to validate voice');
};
let engine,loadPromise;
async function prepare(progress){
 if(engine)return engine;
 if(!loadPromise)loadPromise=(async()=>{
   progress({status:"stage",text:"Loading neural audio runtime"});
   const {KokoroTTS,rawEnv}=await import("../neural-assets/kokoro-runtime.js");
   rawEnv.allowLocalModels=false;rawEnv.allowRemoteModels=true;rawEnv.useBrowserCache=false;
   rawEnv.backends.onnx.wasm.numThreads=globalThis.crossOriginIsolated?Math.min(2,globalThis.navigator?.hardwareConcurrency||2):1;rawEnv.backends.onnx.wasm.proxy=false;
   rawEnv.backends.onnx.wasm.wasmPaths=new URL("../neural-assets/",import.meta.url).href;
   progress({status:"stage",text:"Downloading/caching free neural voice weights"});
   const tts=await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX",{dtype:"q8",device:"wasm",progress_callback:progress});
   progress({status:"ready",text:"Original Emily neural voice ready"});
   return engine=tts;
 })().catch(e=>{loadPromise=null;throw e});
 return loadPromise;
}
self.onmessage=async e=>{
 const {id,kind,text,voice}=e.data,progress=p=>self.postMessage({id,progress:p});
 try {
  if(kind==='prepare')downloads=e.data.allowDownload===true;
  const tts=await prepare(progress);
  if(kind==="prepare"){self.postMessage({id,result:true});return;}
  progress({status:"stage",text:"Generating natural speech"});
  const raw=await tts.generate(text,{voice:VOICES.has(voice)?voice:"af_heart",speed:.96});
  const pcm=raw.audio??raw.data;
  if(!pcm?.length||!raw.sampling_rate)throw Error("Neural engine produced no audio");
  const samples=new Float32Array(pcm);
  self.postMessage({id,result:{samples,sampleRate:raw.sampling_rate}},[samples.buffer]);
 }catch(e){self.postMessage({id,error:String(e?.message||e)})}
};
