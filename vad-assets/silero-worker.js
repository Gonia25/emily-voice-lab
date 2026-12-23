// Silero VAD (MIT) from an immutable upstream revision; inference is fully local.
// The only network requests are public model/runtime assets, never microphone PCM.
const ORT='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/';
const MODEL='https://raw.githubusercontent.com/snakers4/silero-vad/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/src/silero_vad/data/silero_vad.onnx';
const MODEL_HASH='f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31';
let ort,session,state,context,sequence=Promise.resolve(),generation=0;
function reset(){state=new Float32Array(2*128);context=new Float32Array(64)}
async function weights(){
 let cache,hit;try{cache=await caches.open('emily-silero-vad-v1');hit=await cache.match(MODEL)}catch{}
 const verify=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('')===MODEL_HASH;
 if(hit){const b=await hit.arrayBuffer();if(await verify(b))return b;try{await cache.delete(MODEL)}catch{}}
 const response=await fetch(MODEL,{credentials:'omit',referrerPolicy:'no-referrer',signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(25000):undefined});
 if(!response.ok)throw Error('Speech activity model download '+response.status);
 const b=await response.arrayBuffer();if(!await verify(b))throw Error('Speech activity weights failed verification');
 if(cache)try{await cache.put(MODEL,new Response(b))}catch{}
 return b;
}
async function infer(samples){
 const input=new Float32Array(576);input.set(context);input.set(samples,64);
 const a=await session.run({input:new ort.Tensor('float32',input,[1,576]),state:new ort.Tensor('float32',state,[2,1,128]),sr:new ort.Tensor('int64',BigInt64Array.of(16000n),[])});
 state=Float32Array.from(a.stateN.data);context=input.slice(-64);const probability=Number(a.output.data[0]);
 for(const tensor of Object.values(a))tensor.dispose?.();return probability;
}
async function initialize(){
 ort=await import(ORT+'ort.wasm.min.mjs');ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths=ORT;
 const bytes=await weights();session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
 reset();await infer(new Float32Array(512));reset();postMessage({type:'ready'});
}
self.onmessage=({data:m})=>{
 sequence=sequence.then(async()=>{
  if(m.type==='load'){await initialize();return}
  if(m.type==='reset'){generation=m.generation;reset();return}
  if(m.type==='frame'&&session&&m.generation===generation){const t=performance.now(),p=await infer(m.samples);postMessage({type:'score',generation,seq:m.seq,p,ms:performance.now()-t})}
 }).catch(e=>{postMessage({type:'error',message:String(e.message||e)});session=null});
};
