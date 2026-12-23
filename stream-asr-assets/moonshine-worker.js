var h={NONE:0,UNKNOWN:-1,INVALID_HANDLE:-2,INVALID_ARGUMENT:-3,BUSY:-4};class p extends Error{code;constructor(e,t=h.UNKNOWN){super(e);this.name="MoonshineError",this.code=t,Object.setPrototypeOf(this,new.target.prototype)}}class U extends p{constructor(e="Unknown Moonshine error"){super(e,h.UNKNOWN);this.name="MoonshineUnknownError"}}class C extends p{constructor(e="Invalid Moonshine handle"){super(e,h.INVALID_HANDLE);this.name="MoonshineInvalidHandleError"}}class E extends p{constructor(e="Invalid argument"){super(e,h.INVALID_ARGUMENT);this.name="MoonshineInvalidArgumentError"}}class k extends p{constructor(e="A streaming reply is in progress. Let it finish with endInput(), or drop it with cancelStream()."){super(e,h.BUSY);this.name="MoonshineBusyError"}}class M extends p{constructor(e){super(e,h.UNKNOWN);this.name="MoonshineDownloadError"}}var I;function O(e){let t=e;if(t&&typeof t.getExceptionMessage==="function")I=t}function y(e){if(e instanceof p)return e;if(typeof e==="number"&&I?.getExceptionMessage)try{let r=I.getExceptionMessage(e);return y(Array.isArray(r)?r[1]:r)}catch{return new U(`native exception at ${e}`)}let t=typeof e==="string"?e:e instanceof Error?e.message:String(e),n=/^moonshine:(-?\d+):(.*)$/s.exec(t);if(n){let r=Number(n[1]),o=n[2];switch(r){case h.INVALID_HANDLE:return new C(o);case h.INVALID_ARGUMENT:return new E(o);case h.BUSY:return new k;default:return new p(o,r)}}return new U(t)}function c(e){try{return e()}catch(t){throw y(t)}}var A,q=/Unknown CPU vendor\. cpuinfo_vendor value:/;function Y(...e){if(typeof e[0]==="string"&&q.test(e[0]))return;console.error(...e)}function Z(){return new URL("./moonshine.mjs",import.meta.url).href}function J(e){if(typeof location>"u")return!1;try{return new URL(e,location.href).origin!==location.origin}catch{return!1}}async function X(e){if(e.factory)return e.factory;let t=await import("./moonshine.mjs");return t.default??t}async function Q(e){let t={printErr:Y},n=Z();if(e.locateFile)t.locateFile=e.locateFile;if(J(n)){let r=await fetch(n);if(!r.ok)throw Error(`Failed to fetch ${n} for pthread workers (${r.status}).`);if(t.mainScriptUrlOrBlob=await r.blob(),!e.locateFile)t.locateFile=(o)=>new URL(o,n).href}return t}function S(e={}){if(!A)A=(async()=>{try{let n=await(await X(e))(await Q(e));return O(n),n}catch(t){throw A=void 0,y(t)}})();return A}var i;(function(e){e[e.Tiny=0]="Tiny",e[e.Base=1]="Base",e[e.TinyStreaming=2]="TinyStreaming",e[e.BaseStreaming=3]="BaseStreaming",e[e.SmallStreaming=4]="SmallStreaming",e[e.MediumStreaming=5]="MediumStreaming"})(i||(i={}));var ee={[i.Tiny]:"tiny",[i.Base]:"base",[i.TinyStreaming]:"tiny_streaming",[i.BaseStreaming]:"base_streaming",[i.SmallStreaming]:"small_streaming",[i.MediumStreaming]:"medium_streaming"};function D(e){return ee[e]??`unknown(${e})`}var R;(function(e){e[e.Gemma300M=0]="Gemma300M"})(R||(R={}));var d;(function(e){e[e.None=0]="None",e[e.ForceUpdate=1]="ForceUpdate",e[e.SpellingMode=2]="SpellingMode"})(d||(d={}));var te="moonshine-models-v1";class g{cacheName;onProgress;baseUrl;session;constructor(e={}){this.cacheName=e.cacheName??te,this.onProgress=e.onProgress,this.baseUrl=e.baseUrl}async downloadManifest(e){let t;try{t=JSON.parse(e)}catch(r){throw new M(`Failed to parse model manifest: ${r.message}`)}let n=t.groups??[];return this.inSession(re(n),async()=>{let r=new Map;for(let o of n)for(let s of o.files){let a=this.baseUrl?B(this.baseUrl,s.name):s.url??B(o.base_url,s.name),m=await this.fetchFile(a);if(typeof s.size==="number"&&s.size>=0&&m.byteLength!==s.size)throw new M(`Size mismatch for ${s.name}: expected ${s.size} bytes, got ${m.byteLength} (from ${a})`);r.set(s.name,m)}return r})}async downloadFiles(e){return this.inSession(void 0,async()=>{let t=new Map;for(let n of e)t.set(_(n),await this.fetchFile(n));return t})}async downloadNamedFiles(e){let t=e instanceof Map?[...e.entries()]:Object.entries(e);return this.inSession(void 0,async()=>{let n=new Map;for(let[r,o]of t)n.set(r,await this.fetchFile(o));return n})}async fetchFile(e){let t=await this.openCache();if(t){let o=await t.match(e);if(o){let s=await o.arrayBuffer();return this.reportProgress(s.byteLength,s.byteLength,_(e)),this.finishFile(s.byteLength),new Uint8Array(s)}}let n=await fetch(e);if(!n.ok)throw new M(`Failed to download ${e}: ${n.status} ${n.statusText}`);if(t)try{await t.put(e,n.clone())}catch{};let r=await this.readWithProgress(n,_(e));return this.finishFile(r.byteLength),new Uint8Array(r)}async inSession(e,t){let n=this.session;this.session={totalBytes:e,completedBytes:0};try{return await t()}finally{this.session=n}}finishFile(e){if(this.session)this.session.completedBytes+=e}reportProgress(e,t,n){if(!this.onProgress)return;if(!this.session){this.onProgress(e,t,n);return}this.onProgress(this.session.completedBytes+e,this.session.totalBytes,n)}async readWithProgress(e,t){let n=Number(e.headers.get("content-length"))||void 0;if(!e.body||!this.onProgress){let u=await e.arrayBuffer();return this.reportProgress(u.byteLength,n,t),u}let r=e.body.getReader(),o=[],s=0;for(;;){let{done:u,value:w}=await r.read();if(u)break;if(w)o.push(w),s+=w.byteLength,this.reportProgress(s,n,t)}let a=new Uint8Array(s),m=0;for(let u of o)a.set(u,m),m+=u.byteLength;return a.buffer}async openCache(){try{if(typeof caches<"u")return await caches.open(this.cacheName)}catch{}return}}function re(e){let t=0;for(let n of e)for(let r of n.files??[]){if(typeof r.size!=="number"||!(r.size>=0))return;t+=r.size}return t}function B(e,t){return`${e.replace(/\/+$/,"")}/${t.replace(/^\/+/,"")}`}function _(e){let t=e.split(/[?#]/)[0],n=t.lastIndexOf("/");return n>=0?t.slice(n+1):t}function z(){return{seenText:new Map,started:new Set,completed:new Set}}function V(e,t,n){for(let r of e.lines){let o=r.id;if(!t.started.has(o))t.started.add(o),t.seenText.set(o,r.text),x(n,(s)=>s.onLineStarted?.({line:r}));else{if(t.seenText.get(o)!==r.text)t.seenText.set(o,r.text),x(n,(a)=>a.onLineTextChanged?.({line:r}));if(r.isUpdated)x(n,(a)=>a.onLineUpdated?.({line:r}))}if(r.haveSpeakersChanged)x(n,(s)=>s.onLineSpeakersChanged?.({line:r}));if(r.isComplete&&!t.completed.has(o))t.completed.add(o),x(n,(s)=>s.onLineCompleted?.({line:r}))}}function j(e,t,n){x(e,(r)=>r.onError?.({error:t,line:n}))}function x(e,t){for(let n of e)try{t(n)}catch{}}function F(e){if(e==null)return[];if(Array.isArray(e))return e;let t=e;if(typeof t.size==="function"&&typeof t.get==="function"){let n=[],r=t.size();for(let o=0;o<r;o++)n.push(t.get(o));return e.delete?.(),n}return[]}function L(e){return{lines:F(e?.lines).map((r)=>({text:r.text??"",startTime:r.startTime??0,duration:r.duration??0,id:r.id===void 0||r.id===null?"0":String(r.id),isComplete:!!r.isComplete,isUpdated:!!r.isUpdated,isNew:!!r.isNew,hasTextChanged:!!r.hasTextChanged,haveSpeakersChanged:!!r.haveSpeakersChanged,lastTranscriptionLatencyMs:r.lastTranscriptionLatencyMs??0,words:F(r.words).map((o)=>({text:o.text??"",start:o.start??0,end:o.end??0,confidence:o.confidence??0})),speakerSpans:F(r.speakerSpans).map((o)=>({startTime:o.startTime??0,duration:o.duration??0,speakerId:o.speakerId===void 0||o.speakerId===null?"0":String(o.speakerId),speakerIndex:o.speakerIndex??0,startChar:o.startChar??0,endChar:o.endChar??0}))}))}}var ne=0.5,oe=10;class P{raw;listeners=[];diff=z();updateInterval;pending=0;lastPass=0;latest={lines:[]};closed=!1;constructor(e,t=ne){this.raw=e,this.updateInterval=Math.max(0,t)}addListener(e){this.listeners.push(e)}removeListener(e){let t=this.listeners.indexOf(e);if(t>=0)this.listeners.splice(t,1)}removeAllListeners(){this.listeners.length=0}start(){c(()=>this.raw.start()),this.latest={lines:[]},this.pending=0,this.lastPass=0}stop(){c(()=>this.raw.stop()),this.transcribe(d.ForceUpdate)}addAudio(e,t,n=d.None){if(c(()=>this.raw.addAudio(e,t,n)),t>0)this.pending+=e.length/t}transcribe(e=d.None){let t=(e&d.ForceUpdate)!==0,n=Math.min(Math.max(this.updateInterval,this.lastPass),this.updateInterval*oe);if(!t&&this.pending<n)return this.latest;this.pending=0;let r,o=performance.now();try{r=L(this.raw.transcribe(e))}catch(s){let a=y(s);throw j(this.listeners,a),a}finally{this.lastPass=(performance.now()-o)/1000}return this.latest=r,V(r,this.diff,this.listeners),r}close(){if(!this.closed)this.closed=!0,c(()=>this.raw.close())}[Symbol.dispose](){this.close()}}var se="encoder_model.ort",ae="decoder_model_merged.ort",ie="tokenizer.bin",ce="spelling_cnn.ort",de=["segmentation.ort","embedding.ort"];function le(e){let t=e?.identify_speakers?.trim().toLowerCase();return t==="true"||t==="1"}async function T(e,t,n){if(!le(n.options))return t;if(de.every((s)=>t.has(s)))return t;let o=await(n.downloader??new g({onProgress:n.onProgress})).downloadManifest(e.diarizationDependencies());for(let[s,a]of o)if(!t.has(s))t.set(s,a);return t}function ue(e){return"encoder"in e&&"decoder"in e&&"tokenizer"in e}function he(e){return"files"in e}function fe(e){return e instanceof Map?e:new Map(Object.entries(e))}class f{raw;module;defaultStream;closed=!1;constructor(e,t){this.raw=e,this.module=t}static async load(e){let t=e.module??await S(e.moduleOptions);if(ue(e)){let a=new Map([[se,e.encoder],[ae,e.decoder],[ie,e.tokenizer]]);if(e.spelling)a.set(ce,e.spelling);return f.construct(t,await T(t,a,e),e.modelArch??i.Base,e.options)}if(he(e))return f.construct(t,await T(t,fe(e.files),e),e.modelArch??i.Base,e.options);let n=e.modelArch??i.Base,r=e.downloader??new g({onProgress:e.onProgress}),o=t.sttDependencies(e.language,String(n),e.includeSpelling??!1),s=await r.downloadManifest(o);return f.construct(t,await T(t,s,e),n,e.options)}static async loadFromUrls(e,t={}){let n=t.module??await S(t.moduleOptions),o=await(t.downloader??new g({onProgress:t.onProgress})).downloadNamedFiles(e);return f.construct(n,await T(n,o,t),t.modelArch??i.Base,t.options)}static construct(e,t,n,r){let o=[...t.keys()],s=o.map((w)=>t.get(w)),a=r?Object.keys(r):[],m=a.map((w)=>r[w]),u=c(()=>new e.Transcriber(o,s,n,a,m));return new f(u,e)}transcribe(e,t={}){let n=t.sampleRate??16000,r=t.flags??d.None;return c(()=>L(this.raw.transcribe(e,n,r)))}setKeyterms(e){for(let t of e)if(t.includes(","))throw new E(`Key terms cannot contain commas, which separate them: ${t}`);c(()=>this.raw.setKeyterms(e.join(",")))}setContext(e,t=0){c(()=>this.raw.setContext(e,t))}createStream(e={}){let t=e.flags??d.None,n=c(()=>new this.module.Stream(this.raw,t));return new P(n,e.updateInterval)}ensureDefaultStream(){if(!this.defaultStream)this.defaultStream=this.createStream();return this.defaultStream}addListener(e){this.ensureDefaultStream().addListener(e)}removeAllListeners(){this.defaultStream?.removeAllListeners()}start(){this.ensureDefaultStream().start()}addAudio(e,t,n=d.None){let r=this.ensureDefaultStream();r.addAudio(e,t,n),r.transcribe(n)}stop(){this.defaultStream?.stop()}archName(e){return D(e)}close(){if(this.closed)return;this.closed=!0,this.defaultStream?.close(),c(()=>this.raw.close())}[Symbol.dispose](){this.close()}}
// Emily's pinned TinyStreaming model loader and bounded stream protocol.
// The MIT-licensed Helix/Moonshine library above remains unchanged.
;(()=>{
 const scope=globalThis,legacyAssets=[
 [
  "adapter.ort",
  1319664,
  "22ecc949e146c49667fda28d102d4e30749a107dc88a396292aa8f277ef1347c"
 ],
 [
  "cross_kv.ort",
  1287544,
  "143a36667b8d05fd9d04e8c337b7ee121f37ef299aea6b3d82bdb3d3401950b4"
 ],
 [
  "decoder_kv.ort",
  32583720,
  "8852553f312adb6c9aa4d17418015049b30f412209ee569d336548c0044627de"
 ],
 [
  "encoder.ort",
  7675440,
  "a8414e1a5dedf9f2093d7680601dd8a9b0433e7020260eafe0e370ead91134ca"
 ],
 [
  "frontend.ort",
  8324920,
  "271a563251f11e6311949530f8025ed4d345c5d69d4ac1efa74093779927d636"
 ],
 [
  "streaming_config.json",
  509,
  "74fe5ddebd63b17caf59e8a3b18c17547ff7bce1642050edbb1c3962674f8950"
 ],
 [
  "tokenizer.bin",
  249974,
  "6884b35fd6377d4c4d32336a0bc152f36b64d1e45b6503683cdc238250a8472d"
 ]
];
 const legacyBase='https://download.moonshine.ai/model/tiny-streaming-en/quantized_26_07_30/';
 // November per-channel quantization, downloaded from the official immutable release.
 // All eight files SHA-256 pinned; this split frontend works in the bundled August WASM.
 const tinyBase='https://download.moonshine.ai/model/tiny-streaming-en/quantized_26_11_02/';
 const tinyAssets=[['adapter.ort',1319616,'c5f9f7cc98c27a965d8e200816f7e5c07b892712bb30cf07444bbde4ffd38199'],
  ['cross_kv.ort',1287504,'5f68900da4ea20f40fbe67bbec36399f0d47faedbd7198b29abd9dc5f472ef9f'],
  ['decoder_kv.ort',32748720,'6564f2c9a19de44195a53e336e07d05108f14babab57105d623bb68b79572d75'],
  ['encoder.ort',7675392,'617e403b2aae48f2474e0b148bf835deb9510bc8692efeabfe27203959a3256e'],
  ['frontend.model.ort',23392,'5662679f0e5758646d8eade3bc4b5d9ebda875feb6e696c0cc5f1a08fea2219e'],
  ['frontend.weights.ort',2093416,'55c91d7efab9f7506d7d753131cba72145ff016be3447319fe414a31e13f25b4'],
  ['streaming_config.json',509,'74fe5ddebd63b17caf59e8a3b18c17547ff7bce1642050edbb1c3962674f8950'],
  ['tokenizer.bin',249974,'6884b35fd6377d4c4d32336a0bc152f36b64d1e45b6503683cdc238250a8472d']];
 // Exact size and CRC32C manifest embedded in the bundled August WASM SDK.
 const smallBase='https://download.moonshine.ai/model/small-streaming-en/quantized_26_08_21/';
 const smallAssets=[
  ['adapter.ort',2870368,'XlWjTg=='],['cross_kv.ort',5356536,'5ySK8g=='],
  ['decoder_kv.ort',81878600,'Rn/VUA=='],['encoder.ort',44148576,'41D2jQ=='],
  ['frontend.model.ort',26944,'WW2/2g=='],['frontend.weights.ort',7769464,'9pROuQ=='],
  ['streaming_config.json',512,'dPbFiw=='],['tokenizer.bin',249974,'B7s10Q==']
 ];
 const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0x82f63b78:0);return c>>>0});
 function crc32c(bytes){let c=0xffffffff;for(let k=0;k<bytes.length;k++)c=crcTable[(c^bytes[k])&255]^(c>>>8);return (c^0xffffffff)>>>0}
 function crcExpected(value){const x=atob(value);return ((x.charCodeAt(0)<<24)|(x.charCodeAt(1)<<16)|(x.charCodeAt(2)<<8)|x.charCodeAt(3))>>>0}
 const models={'tiny-legacy':{assets:legacyAssets,base:legacyBase,arch:i.TinyStreaming},tiny:{assets:tinyAssets,base:tinyBase,arch:i.TinyStreaming},small:{assets:smallAssets,base:smallBase,arch:i.SmallStreaming,crc:true}};
 const streams=new Map(),interval=.35;
 let network=null,runtime=null,sequence=Promise.resolve();
 async function valid(bytes,length,digest,useCRC){
  if(bytes.byteLength!==length)return false;
  if(useCRC)return crc32c(bytes)===crcExpected(digest);
  const sum=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(sum,x=>x.toString(16).padStart(2,'0')).join('')===digest;
 }
 async function loadWeights(download,model){
  const {assets,base,crc}=models[model];
  const total=assets.reduce((n,x)=>n+x[1],0);
  const files=new Map();let completed=0,cache;
  try{cache=await scope.caches?.open('moonshine-models-v1')}catch{}
  for(const [name,length,digest] of assets){
   const url=base+name;
   let bytes,last=0;
   function progress(count,phase){
    if(count!==length&&count>0&&count-last<262144)return;
    last=count;
    scope.postMessage({type:'progress',phase,name,model,fraction:(completed+count)/total});
   }
   try{
    const hit=await cache?.match(url);
    if(hit){
     const candidate=new Uint8Array(await hit.arrayBuffer());
     if(await valid(candidate,length,digest,crc))bytes=candidate;
     else await cache?.delete(url);
    }
   }catch{}
   if(bytes)progress(length,'cache');
   else{
    if(!download)throw Error('Missing local speech model file. Enable downloads to prepare speech.');
    const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(90000):undefined});
    if(!response.ok)throw Error('Speech file '+name+' returned '+response.status);
    const reader=response.body?.getReader();
    if(reader){
     bytes=new Uint8Array(length);let off=0;
     for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(off+value.byteLength>length){await reader.cancel();throw Error('Invalid size for '+name)}
      bytes.set(value,off);off+=value.length;progress(off,'download');
     }
     if(off!==length)throw Error('Incomplete file '+name);
    }else bytes=new Uint8Array(await response.arrayBuffer());
    if(!await valid(bytes,length,digest,crc))throw Error('Invalid speech model '+name);
    progress(length,'verified');
    if(cache)try{
     // Cache only verified assets. Never a microphone buffer.
     await Promise.race([cache.put(url,new Response(bytes)),new Promise(r=>setTimeout(r,1500))]);
    }catch{}
   }
   files.set(name,bytes);
   completed+=length;
  }
  return files;
 }
 async function initialize(msg){
  runtime=scope.crossOriginIsolated&&!msg.single?'threaded':'single-thread';
  try{
   const loader=await import('./'+runtime+'/moonshine.mjs');
   const url=new URL('./'+runtime+'/moonshine.wasm',import.meta.url).href;
   await S({factory:loader.default,locateFile:()=>url});
   const requested=msg.model==='small'?'small':'tiny';
   let model=requested,fallbackReason=null;
   // Only one model owns the runtime; never retain concurrent heavy model instances.
   for(const serial of [...streams.keys()])release(serial);
   try{network?.close()}catch{}network=null;
   async function loadModel(choice){
    const files=await loadWeights(msg.allowDownload!==false,choice).catch(e=>{e.asset=true;throw e});
    scope.postMessage({type:'progress',phase:'initializing',fraction:1,model:choice});
    return f.load({files,modelArch:models[choice].arch,
      options:{return_audio_data:'false',transcription_interval:String(interval)}});
   }
   const choices=requested==='small'?['small','tiny','tiny-legacy']:['tiny','tiny-legacy'];
   for(const choice of choices){
    model=choice;
    try{network=await loadModel(choice);break}
    catch(e){
     if(choice===choices[choices.length-1])throw e;
     fallbackReason=(fallbackReason?fallbackReason+'; ':'')+choice+': '+String(e.message||e);
     scope.postMessage({type:'progress',phase:'fallback',fraction:0,model:choices[choices.indexOf(choice)+1],reason:fallbackReason});
    }
   }
   // Compile the actual streaming inference path before indicating ready,
   // so the first live sentence doesn't shoulder model cold-start cost.
   try{
    scope.postMessage({type:'progress',phase:'warm',fraction:1});
    const wav=await fetch(new URL('../voice-test.wav',import.meta.url));
    if(wav.ok){
     const bytes=await wav.arrayBuffer(),dv=new DataView(bytes);
     let pos=12;while(pos+8<dv.byteLength&&dv.getUint32(pos,false)!==0x64617461)pos+=8+dv.getUint32(pos+4,true)+(dv.getUint32(pos+4,true)%2);
     if(pos+8<dv.byteLength){
      const size=Math.min(19200,Math.floor(dv.getUint32(pos+4,true)/2)),pcm=new Float32Array(size);
      for(let k=0;k<size;k++)pcm[k]=dv.getInt16(pos+8+2*k,true)/32768;
      const warm=network.createStream({updateInterval:interval});
      try{warm.start();warm.addAudio(pcm,16000);warm.transcribe();warm.stop()}finally{warm.close()}
     }
    }
   }catch{}
   scope.postMessage({type:'loaded',runtime,receipts:true,model,requestedModel:requested,fallbackReason,supportedModels:['tiny','small']});
  }catch(e){scope.postMessage({type:'failed',message:String(e.message||e),retry:runtime==='threaded'&&!e.asset})}
 }
 function release(serial){
  const entry=streams.get(serial);streams.delete(serial);
  try{entry?.stream.close()}catch{}
 }
 async function processMessage(msg){
  const {type,id,serial=id}=msg;
  const post=(type,extra={})=>scope.postMessage({id,serial,type,...extra});
  try{
   if(type==='load'){await initialize(msg);return}
   if(type==='cancel'){release(serial);return}
   if(type==='batch'){
    if(!network||!msg.samples?.length){post('batch-error',{message:'Speech model unavailable'});return}
    try{const result=network.transcribe(msg.samples,{sampleRate:16000});
      const lines=result?.lines||[],scores=lines.flatMap(line=>(line.words||[]).map(w=>Number(w.confidence))).filter(x=>Number.isFinite(x)&&x>0&&x<=1);
      post('batch-final',{text:lines.map(line=>line.text).join(' ').trim(),confidence:scores.length?scores.reduce((a,b)=>a+b,0)/scores.length:null});
    }catch(e){post('batch-error',{message:String(e.message||e)})}
    return;
   }
   if(type==='start'){
    if(!network)throw Error('Speech model unavailable');
    release(serial);
    const stream=network.createStream({updateInterval:interval});
    streams.set(serial,{stream,accepted:0,decoded:0});
    const lineEvent=kind=>({line})=>post(kind,{text:line.text,line});
    stream.addListener({onLineStarted:lineEvent('partial'),onLineTextChanged:lineEvent('partial'),onLineCompleted:lineEvent('final')});
    stream.start();
    return;
   }
   const state=streams.get(serial);
   if(!state)return;
   if(type==='audio'){
    if(msg.offset!=null&&msg.offset!==state.accepted+msg.samples.length)throw Error('Missing audio samples');
    state.stream.addAudio(msg.samples,16000);
    state.accepted+=msg.samples.length;
    state.stream.transcribe();
    if(state.stream.pending===0)state.decoded=state.accepted;
    post('receipt',{accepted:state.accepted,decoded:state.decoded});
   }else if(type==='stop'){
    state.stream.stop();release(serial);post('stopped');
   }
  }catch(e){release(serial);post('error',{message:String(e.message||e)})}
 }
 scope.onmessage=({data})=>{sequence=sequence.then(()=>processMessage(data))};
})();
