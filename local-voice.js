const BASE="https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
let whisper=null,whisperInit=null;
async function warmWhisper(progress){if(!whisper){whisperInit ||= (async()=>{const {pipeline,env}=await import(BASE+"transformers.min.js");env.allowLocalModels=false;env.useBrowserCache=true;env.backends.onnx.wasm.numThreads=1;env.backends.onnx.wasm.wasmPaths=BASE;return pipeline("automatic-speech-recognition","Xenova/whisper-tiny.en",{dtype:"q8",device:"wasm",progress_callback:progress})})();try{whisper=await whisperInit}catch(e){whisperInit=null;throw e}}return whisper}
async function localTranscribe(samples,progress=()=>{}){
 await warmWhisper(progress);
 const r=await whisper(samples,{return_timestamps:false,chunk_length_s:20,stride_length_s:2});return String(r.text||"").trim();
}
if(typeof WorkerGlobalScope!=="undefined"&&self instanceof WorkerGlobalScope){
 self.onmessage=async({data})=>{
  const progress=p=>self.postMessage({id:data.id,progress:p});
  try{const result=data.warm?!!await warmWhisper(progress):await localTranscribe(data.samples,progress);self.postMessage({id:data.id,result})}
  catch{self.postMessage({id:data.id,error:"Local backup failed"})}
 }
}
let worker,ready=false,warming=null,next=0;
const jobs=new Map();
export function backupState(){return {ready,loading:!!warming,workers:Number(!!worker)}}
export function resetBackup(reason='Speech worker stopped'){
 const old=worker;worker=null;ready=false;warming=null;
 for(const p of jobs.values()){clearTimeout(p.timer);p.reject(Error(reason))}
 jobs.clear();old?.terminate();
}
function request(payload,progress,timeout){
 if(!worker){
  const w=worker=new Worker(new URL('./local-voice.js',import.meta.url),{type:'module'});
  w.onmessage=({data})=>{
   if(w!==worker)return;
   const p=jobs.get(data.id);if(!p)return;
   if(data.progress){p.progress?.(data.progress);return}
   jobs.delete(data.id);clearTimeout(p.timer);
   if(data.error){p.reject(Error('Local recognition interrupted'));return}
   ready=true;p.resolve(data.result);
  };
  w.onerror=w.onmessageerror=e=>{e.preventDefault?.();if(worker===w)resetBackup()};
 }
 const id=++next;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{if(jobs.has(id))resetBackup('Speech worker deadline')},timeout);
  jobs.set(id,{timer,resolve,reject,progress});
  try{worker.postMessage({kind:'asr',id,...payload})}catch{resetBackup()}
 });
}
export async function prepareTranscription(progress){
 if(ready)return true;
 if(!warming){
  const task=request({warm:true},progress,90000).finally(()=>{if(warming===task)warming=null});
  warming=task;
 }
 return warming;
}
export async function transcribe(samples,progress,timeout=1650){
 if(!ready)throw Error('Backup not ready');
 if(jobs.size)throw Error('Backup busy');
 return request({samples},progress,timeout);
}
