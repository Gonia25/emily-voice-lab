// Piper VITS neural speech. eSpeak is used ONLY to convert text into phoneme
// identifiers; all audible output is produced by the ONNX neural vocoder.
// Local inference, no inference endpoint, telemetry, token or account.
const vendor='https://cdn.jsdelivr.net/gh/piper-tts/piper-tts.github.io@533f940c86e353b5504d34d62ab5107894271d3b/vendor/';
// v31: Kathleen (Piper en_US-kathleen-medium, dataset CC0). Pinned to a revision that ships the medium model.
const modelBase='https://huggingface.co/rhasspy/piper-voices/resolve/97f2183611472245675bc257b5849a85ad0e853e/en/en_US/kathleen/medium/';
const pinned={
 'en_US-kathleen-medium.onnx':'173115e17ff8efb7aa895a4957fb0bccf7c6d9048d82f8c5821902a68f959cc3',
 'en_US-kathleen-medium.onnx.json':'9cb87b28715abfe6d73a70df52283fe29849950ecce74d2c36556db91d93c124'
};
let loading,engine,phonemizer,config;const greetingCache=new Map();
async function pinnedBytes(file){
 const url=modelBase+file;let store;
 try{store=await caches.open('emily-piper-kathleen-v31-hash-verified')}catch{}
 for(let attempt=0;attempt<2;attempt++){
  const hit=attempt===0?await store?.match(url):null;
  const response=hit||await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error('Natural voice resource unavailable: '+response.status);
  const a=await response.arrayBuffer();
  const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hex!==pinned[file]){await store?.delete(url);if(hit)continue;throw Error('Natural voice resource integrity changed')}
  if(!hit&&store)try{await store.put(url,new Response(a,{headers:{'Content-Length':String(a.byteLength)}}))}catch{}
  return a;
 }
 throw Error('Could not verify voice resource');
}
function trim(samples,rate){
 const block=Math.round(rate*.015),gate=.0025;let first=0,last=samples.length;
 const energy=(a,b)=>{let sum=0;for(let i=a;i<b;i++)sum+=samples[i]*samples[i];return Math.sqrt(sum/Math.max(1,b-a))};
 while(first+block<last&&energy(first,first+block)<gate)first+=block;
 while(last-block>first&&energy(last-block,last)<gate)last-=block;
 first=Math.max(0,first-Math.round(rate*.045));last=Math.min(samples.length,last+Math.round(rate*.085));
 return samples.slice(first,last);
}
async function generate(text,speed=1){
 let phonemes=phonemizer(text,config.espeak.voice);const end=config.phoneme_id_map['$'][0];
 // Piper 1.5+ voices (Kathleen) were trained with diphthongs as single tokens
 // (vowel_clusters in the model config); the bundled phonemizer emits them split.
 if(config.vowel_clusters?.length){const ids=config.phoneme_id_map,pairs=new Map();
  for(const [x,y] of config.vowel_clusters){const joined=ids[x+y];if(joined&&ids[x]&&ids[y])pairs.set(ids[x][0]+','+ids[y][0],joined[0])}
  const merged=[];for(let i=0;i<phonemes.length;i++){const k=phonemes[i]+','+phonemes[i+1];if(i+1<phonemes.length&&pairs.has(k)){merged.push(pairs.get(k));i++}else merged.push(phonemes[i])}
  phonemes=merged;}
 const pieces=[];let current=[];
 for(const id of phonemes){current.push(id);if(id===end){pieces.push(current);current=[]}}
 if(current.length)pieces.push(current);
 const audio=[];let length=0;
 for(const ids of pieces){
  const tokens=new BigInt64Array(ids.map(BigInt));
  const scale=config.inference||{};
  const result=await engine.run({input:new ort.Tensor('int64',tokens,[1,tokens.length]),input_lengths:new ort.Tensor('int64',BigInt64Array.of(BigInt(tokens.length)),[1]),scales:new ort.Tensor('float32',Float32Array.of(scale.noise_scale??.667,(scale.length_scale??1)/Math.max(.75,Math.min(1.8,Number(speed)||1)),scale.noise_w??.8),[3])});
  const data=result.output.data;if(!data?.length)throw Error('Neural voice did not generate audio');
  const samples=trim(Float32Array.from(data),config.audio.sample_rate);audio.push(samples);length+=samples.length;
 }
 if(!length)throw Error('Empty neural speech');
 const gap=Math.round(config.audio.sample_rate*.14),joined=new Float32Array(length+gap*Math.max(0,audio.length-1));
 let offset=0;for(const samples of audio){joined.set(samples,offset);offset+=samples.length+gap}
 return {samples:joined,sampleRate:config.audio.sample_rate};
}
async function prepare(progress){
 if(engine&&phonemizer)return true;
 if(!loading)loading=(async()=>{
  progress({text:'Preparing natural speech engine…'});
  self.window=self;
  importScripts(vendor+'ort/ort.wasm.min.js',vendor+'phonemize/piper_phonemize.js');
  ort.env.wasm.wasmPaths=vendor+'ort/';ort.env.wasm.numThreads=1;
  progress({text:'Downloading natural voice and pronunciation files…'});
  const [weights,json]=await Promise.all([pinnedBytes('en_US-kathleen-medium.onnx'),pinnedBytes('en_US-kathleen-medium.onnx.json')]);
  config=JSON.parse(new TextDecoder().decode(json));
  engine=await ort.InferenceSession.create(weights,{executionProviders:['wasm']});
  let lines=[];
  const frontend=await createPiperPhonemize({print:line=>{try{lines.push(JSON.parse(line))}catch{}},printErr:()=>{},locateFile:name=>vendor+'phonemize/'+name});
  phonemizer=(text,lang)=>{lines=[];const code=frontend.callMain(['--espeak_data','/espeak-ng-data','--language',lang,'--input',JSON.stringify([{text}])]);if(code!==0||!lines[0]?.phoneme_ids?.length)throw Error('Unable to prepare pronunciation');return lines[0].phoneme_ids};
  for(const line of ['Hello, this is Emily.','How can I help you?']){const clip=await generate(line);if(!clip.samples.length)throw Error('Voice warmup failed');greetingCache.set(line,clip)}
  return true;
 })().catch(e=>{loading=null;engine=null;phonemizer=null;throw e});
 return loading;
}
self.onmessage=async({data})=>{const {id,kind,text,speed}=data,progress=p=>postMessage({id,progress:p});try{
 await prepare(progress);if(kind==='prepare')return postMessage({id,result:true});
 if(kind!=='generate')throw Error('Unknown voice request');
 const line=String(text).slice(0,1200),cached=(speed===undefined||speed===1)&&greetingCache.get(line);const result=cached?{samples:cached.samples.slice(),sampleRate:cached.sampleRate}:await generate(line,speed);postMessage({id,result},[result.samples.buffer]);
}catch(e){postMessage({id,error:String(e?.message||e)})}};
