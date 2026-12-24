// v31: one selectable Kokoro voice style (Apache-2.0), chosen by ?style=. Same pinned runtime and checks as Studio.
// A private, locally rendered voice assembled from Apache-2.0 Kokoro voice styles.
// Fetch only pinned public model/voice files; conversation text never leaves this worker.
const revision='1939ad2a8e416c0acfeecc08a694d14ef25f2231';
const base='https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/'+revision+'/';
const hashes={
 'tokenizer_config.json':'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
 'tokenizer.json':'77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
 'config.json':'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
 'onnx/model_quantized.onnx':'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
 'voices/af_heart.bin':'d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
 'voices/af_sarah.bin':'4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a',
 'voices/af_nicole.bin':'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a',
 'voices/af_bella.bin':'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
 'voices/af_nova.bin':'18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f'
};
const STYLES=new Set(['af_heart','af_bella','af_nova']);
const requested=new URL(self.location.href).searchParams.get('style');
const style=STYLES.has(requested)?requested:'af_heart';
const direct=globalThis.fetch.bind(globalThis),openCache=globalThis.caches?.open.bind(globalThis.caches);
// The bundled runtime caches a legacy voice under this key. Keep the new blend isolated.
if(openCache)globalThis.caches.open=name=>openCache(name==='kokoro-voices'?'emily-choice-v31-'+style:name);
async function verified(file){
 if(!Object.hasOwn(hashes,file))throw Error('Unknown voice resource');
 const url=base+file;let store;try{store=await openCache?.('emily-kokoro-'+revision)}catch{}
 for(let attempt=0;attempt<2;attempt++){
  const hit=attempt===0?await store?.match(url):null,r=hit||await direct(url,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!r.ok)throw Error('Voice asset unavailable '+r.status);
  const bytes=await r.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(digest!==hashes[file]){await store?.delete(url);if(hit)continue;throw Error('Voice asset integrity check failed')}
  if(!hit&&store)try{await store.put(url,new Response(bytes,{headers:{'Content-Length':String(bytes.byteLength)}}))}catch{}
  return bytes;
 }
 throw Error('Voice asset could not be verified');
}
let mixed;
function blend(){return mixed??=(async()=>{
 const bytes=await verified('voices/'+style+'.bin');
 if(bytes.byteLength!==510*256*4)throw Error('Invalid voice embedding');
 return bytes;
})()}
globalThis.fetch=async(input,init)=>{
 const url=new URL(input?.url||input,location.href);
 if(url.origin===location.origin&&url.pathname.endsWith('/neural-assets/emily.bin'))return new Response(await blend());
 if(url.origin===location.origin&&url.pathname.includes('/neural-assets/'))return direct(input,init);
 const file=url.pathname.split('/resolve/main/')[1];
 if(url.hostname!=='huggingface.co'||!Object.hasOwn(hashes,file))throw Error('Unknown neural asset');
 const bytes=await verified(file);return new Response(bytes,{headers:{'Content-Length':String(bytes.byteLength),'Content-Type':file.endsWith('.json')?'application/json':'application/octet-stream'}});
};
let engine,loading;const greetingCache=new Map();
const runtime=async progress=>{
 if(engine)return engine;
 if(!loading)loading=(async()=>{
  progress({text:'Loading expressive neural voice…'});
  const {KokoroTTS,rawEnv}=await import('../neural-assets/kokoro-runtime.js');
  rawEnv.allowLocalModels=false;rawEnv.allowRemoteModels=true;rawEnv.useBrowserCache=false;
  rawEnv.backends.onnx.wasm.numThreads=1;rawEnv.backends.onnx.wasm.proxy=false;
  rawEnv.backends.onnx.wasm.wasmPaths=new URL('../neural-assets/',import.meta.url).href;
  const tts=await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX',{dtype:'q8',device:'wasm',progress_callback:progress});
  await blend();return engine=tts;
 })().catch(e=>{loading=null;throw e});return loading;
};
async function generate(text,speed,progress){
 const tts=await runtime(progress);const raw=await tts.generate(text,{voice:'af_heart',speed:Math.max(.75,Math.min(1.8,Number(speed)||1))});
 const samples=new Float32Array(raw.audio??raw.data),sampleRate=raw.sampling_rate;
 if(!samples.length||!sampleRate)throw Error('No speech generated');return {samples,sampleRate};
}
let queue=Promise.resolve();
self.onmessage=({data})=>{queue=queue.catch(()=>{}).then(async()=>{
 const {id,kind,text,speed}=data,progress=p=>postMessage({id,progress:p});try{
  if(kind==='prepare'){
   await runtime(progress);
   // Warm the actual inference and voice embedding before enabling a call.
   const line='Hello, this is Emily.';let clip=greetingCache.get(line);if(!clip){clip=await generate(line,1,progress);greetingCache.set(line,clip)}
   return postMessage({id,result:true});
  }
  if(kind!=='generate')throw Error('Unknown request');
  const line=String(text);if(!line||line.length>1200)throw Error('Speech chunk out of bounds');
  const cached=speed===1&&greetingCache.get(line);
  const result=cached?{samples:cached.samples.slice(),sampleRate:cached.sampleRate}:await generate(line,speed,progress);
  postMessage({id,result},[result.samples.buffer]);
 }catch(e){postMessage({id,error:String(e?.message||e)})}
})};
