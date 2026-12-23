// Device-local WASM generation. No remote inference or provider key.
import { decodingRequest, visibleAnswer, ModelAnswerError, notify } from "./model-contract.js"
const MODEL="onnx-community/Qwen2.5-0.5B-Instruct"
import {cpuRevision as REVISION,cpu3Revision,mobileRevision} from "./model-pins.js"
const CPU3_MODEL="onnx-community/Qwen3-0.6B-ONNX"
const MOBILE_MODEL="HuggingFaceTB/SmolLM2-135M-Instruct"
const ROOT_MOBILE="https://huggingface.co/"+MOBILE_MODEL+"/resolve/"+mobileRevision+"/"
const ROOT3="https://huggingface.co/"+CPU3_MODEL+"/resolve/"+cpu3Revision+"/"
const ROOT="https://huggingface.co/"+MODEL+"/resolve/"+REVISION+"/"
const RUNTIME="https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/"
const abortError=()=>new DOMException("CPU operation cancelled","AbortError")

export function extractCPUContent(result){
 const generated=Array.isArray(result)?result.flat(2)[0]?.generated_text:result?.generated_text
 const content=Array.isArray(generated)?generated.findLast(x=>x?.role==="assistant")?.content:generated
 if(typeof content!=="string"||!content.trim())throw Error("The CPU model returned no assistant text")
 return content.trim()
}
// Prefer a saved q4 artifact, but choose the smaller q8 file on new installs.
export function chooseCPUDtype(keys=[]){
 const names=new Set(keys.map(k=>String(k?.url||k)))
 const complete=["config.json","tokenizer.json","tokenizer_config.json","generation_config.json"]
   .every(name=>names.has(ROOT+name))
 for(const [dtype,file,bytes] of [["q8","model_quantized.onnx",512000000],["q4","model_q4.onnx",786000000]]){
   if(names.has(ROOT+"onnx/"+file))return {dtype,cached:complete,bytes}
 }
 // Old URL shapes are only a type hint. Legacy caches cannot establish a
 // pinned hit. Never start the larger q4 transfer for an untrusted key.
 const legacy="https://huggingface.co/"+MODEL+"/resolve/main/onnx/"
 if(names.has(legacy+"model_q4.onnx"))return {dtype:"q4",cached:false,legacy:true,bytes:786000000}
 return {dtype:"q8",cached:false,bytes:512000000}
}
export async function getCPUCache(modelId="cpu"){
 try{
  if(globalThis.caches&&await caches.has("transformers-cache")){
   const c=await caches.open("transformers-cache")
   const keys=await c.keys();
   if(modelId==="mobile"){const names=new Set(keys.map(k=>String(k.url||k)));return {dtype:"q8",bytes:137147981,cached:["config.json","tokenizer.json","tokenizer_config.json","generation_config.json","onnx/model_quantized.onnx"].every(n=>names.has(ROOT_MOBILE+n))}}
   if(modelId==="cpu3"){const names=new Set(keys.map(k=>String(k.url||k)));return {dtype:"q8",bytes:617687575,cached:["config.json","tokenizer.json","tokenizer_config.json","generation_config.json","onnx/model_quantized.onnx"].every(n=>names.has(ROOT3+n))}}
   return chooseCPUDtype(keys)
  }
 }catch{}
 return modelId==="mobile"?{dtype:"q8",bytes:137147981,cached:false}:modelId==="cpu3"?{dtype:"q8",bytes:617687575,cached:false}:chooseCPUDtype()
}

export async function decodeCPU(pipe,request,onFirstToken){
 const {messages,max_tokens,temperature,top_p,choiceCodes,creative}=decodingRequest(request)
 const prompt=pipe.tokenizer.apply_chat_template(messages,{tokenize:false,add_generation_prompt:true,enable_thinking:false})
 const inputs=pipe.tokenizer(prompt,{add_special_tokens:false,truncation:false})
 const promptTokens=inputs.input_ids.dims.at(-1)
 if(promptTokens+max_tokens>4096)throw new ModelAnswerError("Prompt exceeds local context")
 let skipPrompt=true,reported=false
 // Token callbacks stop at the worker boundary. No text is released before
 // validation, including a partial classification or hidden model output.
 const streamer={
  put(tokens){
   if(skipPrompt){skipPrompt=false;return}
   if(!reported&&tokens?.[0]?.length){reported=true;notify(onFirstToken)}
  },
  end(){}
 }
 const args={...inputs,max_new_tokens:max_tokens,do_sample:temperature>0,streamer}
 if(temperature>0)Object.assign(args,{temperature,top_p})
 // Slice by token index. String slicing can drop the beginning of a reply
 // when the decoded input differs from its original formatting.
 const output=await pipe.model.generate(args)
 try{
  const suffix=Array.from(output.data.subarray(promptTokens),Number)
  const eos=pipe.model.generation_config?.eos_token_id??pipe.model.config?.eos_token_id
  const ended=[].concat(eos??[]).map(Number).includes(suffix.at(-1))
  let finish_reason=suffix.length>=max_tokens&&!ended?"length":"stop"
  let decoded=pipe.tokenizer.decode(suffix,{skip_special_tokens:true})
  if(creative&&finish_reason==="length"){
    const end=Math.max(decoded.lastIndexOf("?"),decoded.lastIndexOf("."),decoded.lastIndexOf("!"))
    if(end>6){decoded=decoded.slice(0,end+1);finish_reason="stop"}
  }
  const content=visibleAnswer(decoded,finish_reason,choiceCodes)
  return {choices:[{message:{role:"assistant",content},finish_reason}],
    usage:{prompt_tokens:promptTokens,completion_tokens:suffix.length,total_tokens:promptTokens+suffix.length}}
 }finally{output.dispose?.()}
}

export async function createLocalCPU(progress,modelId="cpu"){
 const {pipeline,env}=await import(RUNTIME+"transformers.min.js")
 env.allowLocalModels=false
 env.useBrowserCache=true
 env.backends.onnx.wasm.numThreads=modelId==="mobile"?1:globalThis.crossOriginIsolated?Math.min(4,Math.max(1,Math.floor((globalThis.navigator?.hardwareConcurrency||2)/2))):1
 env.backends.onnx.wasm.wasmPaths=RUNTIME
 const stored=await getCPUCache(modelId)
 const selection=stored.legacy?chooseCPUDtype():stored
 progress?.({status:"cache-selection",...selection})
 const pipe=await pipeline("text-generation",modelId==="mobile"?MOBILE_MODEL:modelId==="cpu3"?CPU3_MODEL:MODEL,{revision:modelId==="mobile"?mobileRevision:modelId==="cpu3"?cpu3Revision:REVISION,dtype:selection.dtype,device:"wasm",progress_callback:progress})
 return {unload:()=>pipe.dispose(),chat:{completions:{create:(request,onFirstToken)=>decodeCPU(pipe,request,onFirstToken)}}}
}

if(typeof WorkerGlobalScope!=="undefined"&&self instanceof WorkerGlobalScope){
 let cpu
 self.onmessage=async({data})=>{
  try{
   if(data.kind==="init"){
    cpu=await createLocalCPU(progress=>self.postMessage({kind:"progress",progress}),data.modelId)
    self.postMessage({kind:"ready"})
   }else if(data.kind==="generate"){
    const value=await cpu.chat.completions.create(data.request,()=>self.postMessage({kind:"first",id:data.id}))
    self.postMessage({kind:"result",id:data.id,value})
   }
  }catch(e){self.postMessage({kind:"error",id:data.id,answer:e instanceof ModelAnswerError,error:String(e?.message||e)})}
 }
 self.onmessageerror=()=>self.postMessage({kind:"error",error:"Invalid CPU worker message"})
}
export async function makeCPU(progress,{signal,stallMs=90000,totalMs=900000,allowDownload=true,modelId="cpu"}={}){
 if(signal?.aborted)throw abortError()
 // Even a weight cache hit would import the CDN JavaScript and WASM.
 if(!allowDownload)throw Error("CPU runtime requires download permission")
 if(typeof Worker==="undefined")throw Error("Background model workers unavailable")
 const worker=new Worker(new URL("./cpu.js",import.meta.url),{type:"module"})
 let closed=false,nextId=0,timer,hard,initReject,pending
 const abort=()=>stop(abortError())
 function stop(reason=abortError()){
  if(closed)return
  closed=true
  clearTimeout(timer)
  clearTimeout(hard)
  signal?.removeEventListener("abort",abort)
  worker.onmessage=worker.onerror=worker.onmessageerror=null
  worker.terminate()
  initReject?.(reason)
  pending?.reject(reason)
  pending=null
 }
 function touch(){
  clearTimeout(timer)
  timer=setTimeout(()=>stop(Error("CPU initialization stopped reporting progress")),stallMs)
 }
 await new Promise((resolve,reject)=>{
  initReject=reject
  signal?.addEventListener("abort",abort,{once:true})
  if(signal?.aborted){abort();return}
  hard=setTimeout(()=>stop(Error("CPU model load timed out")),totalMs)
  touch()
  worker.onerror=e=>{e.preventDefault?.();stop(Error(e.message||"CPU model failed"))}
  worker.onmessageerror=()=>stop(Error("Could not read CPU model response"))
  worker.onmessage=({data})=>{
   if(closed)return
   if(data?.kind==="progress"){if(initReject){touch();notify(progress,data.progress)}return}
   if(data?.kind==="ready"){clearTimeout(timer);clearTimeout(hard);initReject=null;resolve();return}
   if(data?.kind==="error"&&data.id==null){stop(Error(data.error));return}
   if(!pending||data?.id!==pending.id)return
   if(data.kind==="first"){notify(pending.onFirstToken,performance.now()-pending.start);return}
   const job=pending
   pending=null
   if(data.kind==="result")job.resolve(data.value)
   else job.reject(data.answer?new ModelAnswerError(data.error):Error(data.error||"CPU model failed"))
  }
  try{worker.postMessage({kind:"init",modelId})}catch(e){stop(e)}
 })
 function create(request={}){
  if(closed)return Promise.reject(abortError())
  if(pending)return Promise.reject(Error("CPU model busy"))
  return new Promise((resolve,reject)=>{
   const safe=decodingRequest(request)
   pending={id:++nextId,resolve,reject,start:performance.now(),onFirstToken:request.onFirstToken}
   try{worker.postMessage({kind:"generate",id:pending.id,request:safe})}catch(e){stop(e)}
  })
 }
 return {
  get ready(){return !closed},
  unload:async()=>stop(),interruptGenerate:()=>{if(pending)stop()},
  chat:{completions:{create}}
 }
}
