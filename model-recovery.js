import { cleanCompletion, decodingRequest, notify } from "./model-contract.js"
// One common API for GPU and CPU. All inference is local; no keys or paid APIs.
const LIGHT="Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
const isGGUF=id=>id==="gguf350"||id==="gguf1200";
const isCPU=id=>id==="cpu"||id==="cpu3"||id==="mobile"||isGGUF(id);
const cpuLabel=id=>isGGUF(id)?(id==="gguf350"?"Liquid 350M · compact browser AI":"Liquid 1.2B · browser AI"):id==="mobile"?"SmolLM2 135M · Mobile Lite":id==="cpu3"?"Qwen3 0.6B on CPU":"Qwen2.5 0.5B on CPU";
const NEWLIGHT="Qwen3-0.6B-q4f16_1-MLC";
const isAbort=e=>e?.name==="AbortError";
const cancel=()=>new DOMException("Local AI operation cancelled","AbortError");
const detail=e=>String(e?.message||e).replace(/\s+/g," ").slice(0,240);
const clamp=x=>Math.min(1,Math.max(0,Number(x)||0));

const CACHEKEY="emily-model-last-working-v2:";
export function startupCandidates(id,{gpuAvailable=true,preferred=null,preferredCached=false}={}){
 if(isCPU(id))return [id];
 if(!gpuAvailable)return ["cpu"];
 const light=/^SmolLM2-/i.test(id||"") ? id : /^Qwen3-/i.test(id||"") ? NEWLIGHT : LIGHT;
 // A remembered GPU fallback may only be reused if this exact model remains in cache.
 const allowed=[id,light,"cpu"];
 if(preferredCached&&allowed.includes(preferred))return [...new Set([preferred,...(preferred==="cpu"?[]:[light,"cpu"])])];
 return [...new Set(allowed)];
}
export function cpuProgressState(previous,p){
 const next={...previous};
 if(p.status==="cache-selection")return {...next,cached:!!p.cached,dtype:p.dtype,progress:.04,bytes:p.bytes,text:p.cached?"Restoring saved CPU model…":"Downloading CPU model ("+Math.round(p.bytes/1e6)+" MB)…"};
 if(p.file&&/\.onnx(?:$|[?#])/.test(p.file)){
  const portion=Number.isFinite(p.total)&&p.total>0?(p.loaded||0)/p.total:Number(p.progress||0)/100;
  const done=p.status==="done";
  next.progress=Math.max(next.progress||0,.07+.85*clamp(done?1:portion));
  next.text=done?"Compiling CPU model…":"Downloading CPU weights · "+Math.round(clamp(portion)*100)+"%";
 }else{
  next.progress=Math.max(next.progress||0,.04);
  next.text=next.progress>=.92?"Compiling CPU model…":"Preparing CPU runtime and tokenizer…";
 }
 return next;
}

function remembered(id){try{return localStorage.getItem(CACHEKEY+id)}catch{return null}}
function remember(id,actual){try{localStorage.setItem(CACHEKEY+id,actual)}catch{}}

function bounded(start,{signal,ms,interrupt,error}) {
 return new Promise((resolve,reject)=>{
  let settled=false,timer
  const finish=(fn,value)=>{
   if(settled)return
   settled=true
   clearTimeout(timer)
   signal?.removeEventListener("abort",abort)
   fn(value)
  }
  const fail=reason=>{
   if(settled)return
   finish(reject,reason)
   notify(interrupt)
  }
  const abort=()=>fail(cancel())
  if(signal?.aborted)return abort()
  signal?.addEventListener("abort",abort,{once:true})
  timer=setTimeout(()=>fail(Error(error)),ms)
  try{Promise.resolve(start()).then(value=>finish(resolve,value),e=>finish(reject,e))}
  catch(e){finish(reject,e)}
 })
}

export async function inspectModelCache(id) {
 try{
  if(isGGUF(id))return false;
  if(!isCPU(id)&&(!globalThis.caches||!await caches.has("webllm/model")))return false
  return isCPU(id) ? (await (await import("./cpu.js")).getCPUCache(id)).cached :
    await (await import("./model.js")).isGPUModelCached(id)
 }catch{return false}
}

// Serialize initialization even across an engine replacement. An expired
// caller cannot make two memory-heavy compilers share the same page.
let previousLoad=Promise.resolve()
async function serializeLoad(run,signal) {
 const attempt=previousLoad.then(()=>{
  if(signal.aborted)throw cancel()
  return run()
 })
 previousLoad=attempt.catch(()=>{})
 return attempt
}

const smokePrompt={choiceCodes:["0","1","2"],messages:[{role:"user",content:"Reply with the single digit 1 and nothing else."}],max_tokens:8,temperature:0}
const mobileSmoke={messages:[{role:"user",content:"Return one short greeting: Hello!"}],max_tokens:18,temperature:0,creative:true};
async function smoke(engine,signal,ms,modelId) {
 const result=await bounded(()=>engine.chat.completions.create((modelId==="mobile"||isGGUF(modelId))?mobileSmoke:smokePrompt),{
  signal,ms,interrupt:()=>engine.interruptGenerate?.(),error:"Local AI readiness test timed out"
 })
 const value=cleanCompletion(result).choices[0].message.content
 if((modelId==="mobile"||isGGUF(modelId))?!/\bhello\b/i.test(value):!/^1[.!]?$/.test(value))throw new Error("Local AI readiness test failed")
}

export async function loadWithRecovery(id,{
 onProgress=()=>{},onStatus=()=>{},signal:ownerSignal,generationTimeoutMs=18000,
 stallMs,totalMs,loadGPU,loadCPU,fallbackOnInference="background",gpuAvailable,
 preferCached=true,rememberedModel,checkCached=inspectModelCache,allowDownload=true,
 allowFallbackDownload=!!(loadCPU||loadGPU),verify=!(loadCPU||loadGPU),
 verifyTimeoutMs=20000,persist=false
}={}) {
 let current=null,currentID=null,backend=null,closed=false,recovery=null,active=null,lastStats=null
 let recoveryCount=0,attempt=0
 const errors=[]
 const controller=new AbortController(),signal=controller.signal
 const externalAbort=()=>{void unload()}
 const injected=!!(loadCPU||loadGPU)
 if(ownerSignal?.aborted)throw cancel()
 ownerSignal?.addEventListener("abort",externalAbort,{once:true})
 function check(){if(closed||signal.aborted)throw cancel()}
 function status(t,d){if(!closed)notify(onStatus,t,d)}
 function emit(p){if(!closed)notify(onProgress,{...p,progress:clamp(p.progress)})}
 async function cached(modelID){
  try{
   return !!await bounded(()=>checkCached(modelID),{signal,ms:2600,error:"Model cache probe timed out"})
  }catch{check();return false}
 }
 async function dispose(engine){
  if(!engine)return
  notify(()=>engine.interruptGenerate?.())
  try{await bounded(()=>engine.unload?.(),{ms:2000,error:"Model unload timed out"})}catch{}
 }
 function release(){
  const old=current
  current=null
  return dispose(old)
 }
 async function unload(){
  if(closed)return
  closed=true
  ownerSignal?.removeEventListener("abort",externalAbort)
  controller.abort()
  active?.abort()
  await release()
 }
 function rememberError(modelID,e){
  errors.push(modelID+": "+detail(e))
  if(errors.length>6)errors.shift()
 }
 async function tryModel(modelID,{recovering=false}={}){
  check()
  const cpu=isCPU(modelID)
  // Recovery during a spoken turn can use a saved GPU group. Never initiate
  // a replacement weight or CDN runtime download just because a turn expired.
  // The opt-in authorizes an extra CPU download only. A smaller GPU build
  // must already have been prepared independently.
  const network=allowDownload && (!recovering||injected) && (modelID===id||(allowFallbackDownload&&(cpu||injected)))
  if(cpu&&!network&&!injected&&!isGGUF(modelID))return false
  const saved=!injected&&await cached(modelID)
  if(!network&&!saved&&!injected&&!isGGUF(modelID))return false
  check()
  backend=isGGUF(modelID)?"gguf":cpu?"cpu":"gpu"
  currentID=modelID
  const number=++attempt
  const progress=p=>{
   if(number===attempt&&!closed)emit({...p,progress:Math.min(.94,clamp(p.progress)),backend})
  }
  status(saved?"Checking saved model…":"Preparing local AI…",cpu?cpuLabel(modelID):modelID)
  progress({progress:0,text:"Preparing model…"})
  let candidate
  const load=async()=>{
   try{
    if(isGGUF(modelID)&&!loadCPU){
     candidate=await (await import('./gguf-engine.js')).makeGGUF(p=>{progress(p);status(p.text||'Preparing compact AI…',cpuLabel(modelID))},{signal,allowDownload:network,modelId:modelID});
    }else if(cpu){
     let state={progress:0,cached:false}
     const make=loadCPU||(await bounded(()=>import("./cpu.js"),{signal,ms:12000,error:"CPU runtime unavailable"})).makeCPU
     check()
     candidate=await make(p=>{state=cpuProgressState(state,p);progress(state)},
      {signal,stallMs,totalMs,allowDownload:network,modelId:modelID})
    }else{
     const make=loadGPU||(await bounded(()=>import("./model.js"),{signal,ms:12000,error:"GPU runtime unavailable"})).makeEngine
     check()
     candidate=await make(modelID,p=>progress({...p,cached:saved}),
      {signal,stallMs,totalMs,allowDownload:network,totalInferenceMs:Math.max(verifyTimeoutMs,generationTimeoutMs)})
    }
    check()
    if(verify){
     emit({progress:.96,text:"Checking a local answer…",backend})
     await smoke(candidate,signal,verifyTimeoutMs,modelID)
    }
    check()
    if(!candidate||candidate.ready===false)throw Error("Model unavailable after startup")
    current=candidate
    candidate=null
    if(!injected&&verify)remember(id,modelID)
    emit({progress:1,text:"Ready",backend})
    status("Local model ready",cpu?cpuLabel(modelID):modelID)
    check()
    return true
   }finally{
    if(candidate)await dispose(candidate)
   }
  }
  try{
   return await (injected?load():serializeLoad(load,signal))
  }catch(e){
   check()
   rememberError(modelID,e)
   return false
  }
 }
 function recover(){
  if(recovery||closed||signal.aborted)return recovery
  const failed=currentID
  const released=release()
  if(fallbackOnInference===false||recoveryCount++>=2)return null
  const plan=startupCandidates(failed,{gpuAvailable:backend==="gpu"})
  // Real backends try restoring their verified group once. Test/legacy
  // adapters retain the explicit fallback order they were constructed with.
  if(injected&&backend==="gpu")plan.shift()
  recovery=(async()=>{
   await released
   check()
   for(const candidate of plan){
    if(await tryModel(candidate,{recovering:true}))return true
   }
   status("Local AI unavailable","Retry preparation between calls.")
   return false
  })().catch(()=>false).finally(()=>{recovery=null})
  return recovery
 }
 function interruptGenerate(){
  if(!active)return
  active.abort()
  void release()
 }
 async function create(request={}){
  check()
  if(request.signal?.aborted)throw cancel()
  if(active)throw Error("Local AI is busy")
  if(recovery||!current||current.ready===false)throw Error("Local AI is unavailable")
  const opts=decodingRequest(request)
  const engine=current,start=performance.now(),job=new AbortController()
  const budget=Number.isFinite(request.timeoutMs)?request.timeoutMs:generationTimeoutMs
  if(budget<=0)throw Error("Local AI response timed out")
  const timeout=Math.min(generationTimeoutMs,budget)
  const stats={modelId:currentID,backend,firstTokenMs:null,elapsedMs:null,finishReason:null,usage:null}
  const abort=()=>{if(active===job)interruptGenerate()}
  active=job
  request.signal?.addEventListener("abort",abort,{once:true})
  const first=()=>{
   if(active===job&&!job.signal.aborted&&stats.firstTokenMs===null){
    stats.firstTokenMs=Math.round(performance.now()-start)
    notify(request.onFirstToken,stats.firstTokenMs)
   }
  }
  try{
   const result=await bounded(()=>engine.chat.completions.create({...opts,onFirstToken:first}),
    {signal:job.signal,ms:timeout,interrupt:()=>engine.interruptGenerate?.(),error:"Local AI response timed out"})
   if(job.signal.aborted||current!==engine)throw cancel()
   check()
   stats.finishReason=result?.choices?.[0]?.finish_reason??null
   if(result?.usage){
    const {prompt_tokens,completion_tokens,total_tokens}=result.usage
    stats.usage={prompt_tokens,completion_tokens,total_tokens}
   }
   const final=cleanCompletion(result,opts.choiceCodes)
   stats.outcome="ok"
   return final
  }catch(e){
   if(job.signal.aborted||closed||signal.aborted){stats.outcome="cancelled";throw cancel()}
   if(e?.name==="ModelAnswerError"){stats.outcome="invalid";throw e}
   stats.outcome="failed"
   rememberError(backend,e)
   // Cancellation inside a retired worker must never leave the old instance
   // advertised as reusable. Explicit aborts above never launch replacement work.
   if(isAbort(e)){void release();throw cancel()}
   void recover()
   throw Error("Local AI could not respond to this turn. "+detail(e))
  }finally{
   request.signal?.removeEventListener("abort",abort)
   stats.elapsedMs=Math.round(performance.now()-start)
   lastStats=stats
   if(active===job)active=null
  }
 }
 try{
  if(persist&&allowDownload) {
   try{void globalThis.navigator?.storage?.persist?.().catch(()=>{})}catch{}
  }
  if(gpuAvailable==null)gpuAvailable=!isCPU(id)&&!!globalThis.navigator?.gpu
  const preferred=preferCached?(rememberedModel??remembered(id)):null
  const allowed=startupCandidates(id,{gpuAvailable})
  const preferredCached=!!preferred&&preferred!==id&&allowed.includes(preferred)
   &&(preferred!=="cpu"||allowFallbackDownload)&&await cached(preferred)
  const plan=startupCandidates(id,{gpuAvailable,preferred,preferredCached})
  if(preferredCached&&!plan.includes(id)&&allowed.includes(id))plan.push(id)
  let loaded=false
  for(const candidate of plan){
   if(await tryModel(candidate)){loaded=true;break}
  }
  if(!loaded)throw Error("Local AI could not load. "+(errors.join(" | ")||
   "Prepare a compatible model or choose the CPU download explicitly."))
  check()
  return {
   get backend(){return backend},
   get modelId(){return currentID},
   get ready(){return !!current&&current.ready!==false&&!recovery&&!closed&&!active},
   get retired(){return closed||(!recovery&&(!current||current.ready===false))},
   get busy(){return !!active},
   get recovering(){return !!recovery},
   get lastStats(){return lastStats},
   warm:async()=>{if(!current||recovery||active)return false;try{await create(smokePrompt);return true}catch{return false}},
   unload,interruptGenerate,chat:{completions:{create}}
  }
 }catch(e){
  await unload()
  throw e
 }
}
