// A separate llama.cpp WASM path. No inference service is contacted.
import {decodingRequest, visibleAnswer, notify} from './model-contract.js';
const models={
 gguf350:{url:'https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF/resolve/657e078c94084481950a2d555a941481f715536b/LFM2.5-350M-QAD-Q4_0.gguf',bytes:219312832,label:'Liquid LFM2.5 350M'},
 gguf1200:{url:'https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/resolve/8ed288026e23958ad9dfa92d53ed773a8eee7125/LFM2.5-1.2B-Instruct-QAD-Q4_0.gguf',bytes:695755488,label:'Liquid LFM2.5 1.2B'}
};
export const ggufModels=models;
const url=p=>new URL('./gguf-assets/'+p,import.meta.url).href;
const cancel=()=>new DOMException('Local model cancelled','AbortError');
export async function makeGGUF(progress,{signal,modelId='gguf350',allowDownload=true}={}){
 if(signal?.aborted)throw cancel();
 const m=models[modelId];if(!m)throw Error('Unknown GGUF model');
 const {Wllama}=await import('./gguf-assets/wllama.js');
 const w=new Wllama({default:url('default.wasm')},{allowOffline:true});
 w.setCompat({wasm:url('compat.wasm')});
 // Safari selects Asyncify automatically. Use a single-thread CPU context and tiny bounded batch.
 // Do not load WebGPU weights, multimodal encoders, or another LLM concurrently.
 let closed=false,job;const loading=new AbortController();let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{loading.abort();reject(Error('Compact model preparation timed out. Retry on Wi-Fi.'))},modelId==='gguf350'?180000:300000)});
 const unload=async()=>{if(closed)return;closed=true;clearTimeout(timer);loading.abort();signal?.removeEventListener('abort',abort);job?.abort();try{await Promise.race([w.exit(),new Promise(r=>setTimeout(r,2000))])}catch{}};
 const abort=()=>void unload();signal?.addEventListener('abort',abort,{once:true});
 try{
  const config={n_threads:1,n_gpu_layers:0,n_ctx:768,n_batch:64,n_ubatch:32,n_parallel:1,rpc_workers:0,log_level:'error'};
  const load=async()=>{
   let cached;try{cached=(await w.modelManager.getModels()).find(x=>x.url===m.url&&x.size===m.bytes)}catch{}
   if(cached){notify(progress,{progress:.9,text:'Restoring saved compact model…'});await w.loadModel(cached,config);return}
   if(!allowDownload)throw Error('This compact AI model has not been saved. Allow its one-time download.');
   let estimate;try{estimate=await navigator.storage?.estimate?.()}catch{}
   const transient=async()=>{
    notify(progress,{progress:0,text:'Downloading without saving (browser storage is full)…'});
    const response=await fetch(m.url,{signal:loading.signal,cache:'no-store'});if(!response.ok)throw Error('Model download HTTP '+response.status);
    const blob=await response.blob();if(!blob.size||blob.size!==m.bytes)throw Error('Incomplete model file');
    if(loading.signal.aborted)throw cancel();
    notify(progress,{progress:.95,text:'Starting uncached compact model…'});await w.loadModel([blob],config);
   };
   if(estimate&&Number.isFinite(estimate.quota-estimate.usage)&&estimate.quota-estimate.usage<m.bytes+4000000){await transient();return}
   try{await w.loadModelFromUrl(m.url,{...config,connections:1,retries:1,signal:loading.signal,progressCallback:({loaded,total})=>notify(progress,{progress:total?loaded/total:0,text:'Downloading compact model…'})})}
   catch(e){if(e?.name!=='QuotaExceededError')throw e;await transient()}
  };
  await Promise.race([load(),deadline]);clearTimeout(timer);
  if(closed||signal?.aborted)throw cancel();
 }catch(e){await unload();throw e}
 return {get ready(){return !closed},unload,interruptGenerate:()=>job?.abort(),chat:{completions:{create:async request=>{
  if(closed||job)throw Error('Model unavailable or busy');
  const {messages,max_tokens,temperature,top_p,choiceCodes,creative}=decodingRequest(request);
  job=new AbortController();let text='',reason=null,usage=null;
  try{
   const stream=await w.createChatCompletion({messages,max_tokens,temperature,top_p:top_p??.9,top_k:40,stream:true,abortSignal:job.signal,cache_prompt:false});
   for await(const chunk of stream){
    const c=chunk.choices?.[0]; const delta=c?.delta?.content;
    if(delta){if(!text)notify(request.onFirstToken);text+=delta}
    if(c?.finish_reason)reason=c.finish_reason;if(chunk.usage)usage=chunk.usage;
   }
   if(job.signal.aborted)throw cancel();
   if(creative&&reason==='length'){const end=Math.max(text.lastIndexOf('?'),text.lastIndexOf('.'),text.lastIndexOf('!'));if(end>6){text=text.slice(0,end+1);reason='stop'}}
   const content=visibleAnswer(text,reason,choiceCodes);
   return {choices:[{message:{role:'assistant',content},finish_reason:reason||'stop'}],usage};
  }finally{job=null}
 }}}}
}
