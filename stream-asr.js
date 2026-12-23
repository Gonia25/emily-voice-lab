function resample(data,rate){if(rate===RATE)return data;const ratio=rate/RATE,n=Math.floor(data.length/ratio),result=new Float32Array(n);for(let i=0;i<n;i++){let a=i*ratio,b=(i+1)*ratio,v=0,w=0;for(let j=Math.floor(a);j<Math.ceil(b)&&j<data.length;j++){let q=Math.max(0,Math.min(j+1,b)-Math.max(j,a));v+=q*data[j];w+=q}result[i]=w?v/w:0}return result}
// One local recognizer. Worker generation and segment serial prevent stale commits.
const ASSETS=new URL('./stream-asr-assets/',import.meta.url),RATE=16000;
const noop=()=>{};
function failure(message,name='Error'){return Object.assign(Error(message),{name})}
export class IncrementalASR{
 constructor({onPartial=noop,onFinal=noop,onSpeechStart=noop,onError=noop,onHealth=noop,
  workerFactory=null,model='tiny',preferSingleThread=false,allowDownload=true}={}){
  Object.assign(this,{onPartial,onFinal,onSpeechStart,onError,onHealth,workerFactory,model,preferSingleThread,allowDownload});
  this.worker=null;this.ready=false;this.preparePromise=null;this.runtime=null;
  this.segments=new Map;this.batches=new Map;this.evidence=new Map;this.latestId=null;this.counter=0;this.serial=0;this.generation=0;
 }
 get backend(){return this.ready?'moonshine-'+(this.loadedModel||'tiny')+'-streaming':'pending'}
 _health(kind,reason,fields={}){this.onHealth({kind,reason,generation:this.generation,...fields})}
 _dispose(){
  ++this.generation;
  try{this.worker?.terminate()}catch{}
  this.worker=null;this.ready=false;this.runtime=null;this.loadedModel=null;this.fallbackReason=null;
  for(const p of this.batches.values()){clearTimeout(p.timer);p.reject(Error('Speech worker was replaced'))}this.batches.clear();
 }
 _spawn(single){
  this._dispose();
  const generation=this.generation;
  this.single=single;
  try{
   const w=this.worker=this.workerFactory?this.workerFactory():new Worker(new URL('moonshine-worker.js?v=24',ASSETS),{type:'module'});
   w.onmessage=e=>{if(generation===this.generation)this._message(e.data)};
   w.onerror=e=>{
    e.preventDefault?.();
    if(generation===this.generation)this._fail(Error(e.message||'Streaming recognition worker failed'));
   };
   w.onmessageerror=()=>{if(generation===this.generation)this._fail(Error('Recognition message failed'))};
   w.postMessage({type:'load',model:this.model,single,allowDownload:this.allowDownload});
  }catch(e){this._fail(e)}
 }
 prepare(progress=noop){
  if(this.ready)return Promise.resolve(true);
  if(this.preparePromise)return this.preparePromise;
  const p=new Promise((resolve,reject)=>{this.resolveLoad=resolve;this.rejectLoad=reject});
  this.preparePromise=p;
  this.progress=progress;
  this.loadTimer=setTimeout(()=>this._fail(Error('Speech download deadline elapsed'),false),this.model==='small'?220000:120000);
  this._spawn(this.preferSingleThread);
  return p;
 }
 _settleLoad(error){
  clearTimeout(this.loadTimer);
  const fn=error?this.rejectLoad:this.resolveLoad;
  this.resolveLoad=this.rejectLoad=this.preparePromise=this.progress=null;
  fn?.(error||true);
 }
 _fail(error,retry=true){
  if(retry&&this.preparePromise&&!this.single&&globalThis.crossOriginIsolated){
   this._health('retry','single-thread');
   this._spawn(true);
   return;
  }
  this._dispose();
  this._settleLoad(error);
  for(const s of this.segments.values())this._settle(s,error);
  this._health('failed',error.message);
  this.onError(error);
 }
 _send(s,type,fields={},transfer=[]){
  try{this.worker.postMessage({type,id:s.id,serial:s.serial,...fields},transfer)}
  catch(e){this._fail(e,false)}
 }
 _message(m){
  if(m.type==='batch-final'||m.type==='batch-error'){
   const p=this.batches.get(m.id);if(!p)return;
   this.batches.delete(m.id);clearTimeout(p.timer);
   if(m.type==='batch-error')p.reject(Error(m.message||'Whole speech decode failed'));
   else{this.finalTimeouts=0;const text=String(m.text||'').trim();p.resolve(p.detailed?{text,confidence:m.confidence??null}:text)}
   return;
  }
  if(m.type==='progress'){
   this.progress?.({...m,status:'progress',progress:100*m.fraction,backend:'moonshine'});
   return;
  }
  if(m.type==='loaded'){
   this.ready=true;this.loadedModel=m.model||'tiny';this.fallbackReason=m.fallbackReason||null;
   this.runtime=m.runtime||'unknown';this.receipts=!!m.receipts;
   this._settleLoad();this._health('ready',this.runtime,{runtime:this.runtime});
   for(const s of this.segments.values())this._activate(s);
   return;
  }
  if(m.type==='failed'){this._fail(Error(m.message||'Recognition failed to start'),m.retry!==false);return}
  const s=this.segments.get(m.id);
  if(!s||(m.serial!=null&&s.serial!==m.serial))return;
  if(m.type==='error'){
   const error=Error(m.message||'Speech recognition error');
   this._settle(s,error);this.onError(error);return;
  }
  if(m.type==='receipt'){
   s.accepted=Math.min(s.sent,Math.max(s.accepted,m.accepted||0));
   s.decoded=Math.min(s.accepted,Math.max(s.decoded,m.decoded||0));
   if(s.samples-s.accepted<3200)s.pressure=false;
   this._pump(s);return;
  }
  if(m.type==='final'||m.type==='partial'){
   const key=m.line?.id??'active';
   const scores=(m.line?.words||[]).map(w=>Number(w.confidence)).filter(n=>Number.isFinite(n)&&n>0&&n<=1);
   if(scores.length)s.confidenceByLine.set(key,scores);
   const text=String(m.text||'').trim();
   if(s.complete.has(key)&&m.type==='partial')return;
   if(m.type==='final'){
    if(text)s.complete.set(key,text);
    if(key===s.partialKey)s.partial='';
   }else{s.partialKey=key;s.partial=text}
   const value=[...s.complete.values(),s.partial].filter(Boolean).join(' ').trim();
   if(!value||s.last===value)return;
   if(!s.last)this.onSpeechStart({id:s.id,line:m.line});
   s.last=value;
   this.onPartial(value,{id:s.id,line:m.line,backend:'moonshine',audioMs:s.samples/16,...this.stats(s.id)});
  }else if(m.type==='stopped'){
   if(s.partial){this._settle(s,failure('Speech ended before final confirmation','UnconfirmedTextError'));return}
   const text=[...s.complete.values()].join(' ').trim();
   this.finalTimeouts=0;
   const scores=[...s.confidenceByLine.values()].flat();
   if(scores.length){this.evidence.set(s.id,{confidence:scores.reduce((a,b)=>a+b,0)/scores.length,min:Math.min(...scores)});while(this.evidence.size>16)this.evidence.delete(this.evidence.keys().next().value)}
   this._settle(s,null,text);
   this.onFinal(text,{id:s.id,backend:'moonshine'});
  }
 }
 start(id=++this.counter){
  if(this.segments.has(id))return id;
  while(this.segments.size>=4)this.cancel(this.segments.keys().next().value);
  const s={id,serial:++this.serial,complete:new Map(),confidenceByLine:new Map(),partial:'',last:'',started:false,
   queued:[],sent:0,accepted:0,decoded:0,samples:0,pressure:false};
  this.segments.set(id,s);
  this.latestId=id;
  if(this.ready)this._activate(s);
  return id;
 }
 _activate(s){
  if(s.started||!this.ready)return;
  s.started=true;
  this._send(s,'start');
  this._pump(s);
 }
 _pump(s){
  if(!s.started||this.segments.get(s.id)!==s)return;
  // Limit in-flight messages to roughly 400ms. Keep pending frames on
  // this side until ingest is acknowledged, so cancellation is cheap.
  while(s.queued.length&&(!this.receipts||s.sent-s.accepted<6400)){
   const samples=s.queued.shift();
   s.sent+=samples.length;
   this._send(s,'audio',{samples,offset:s.sent},[samples.buffer]);
   if(this.segments.get(s.id)!==s)return;
  }
  if(s.finished&&!s.queued.length&&!s.stopSent){s.stopSent=true;this._send(s,'stop')}
 }
 stats(id=this.latestId){
  const s=this.segments.get(id);
  return {postedSamples:s?.sent||0,acceptedSamples:s?.accepted||0,decodedThrough:s?.decoded||0,
   backlogMs:s?(s.samples-s.accepted)/16:0,decodeLagMs:s?(s.accepted-s.decoded)/16:0};
 }
 push(data,rate=RATE,id=this.latestId){
  const s=this.segments.get(id);
  if(!s||s.finished||!data?.length)return false;
  const pcm=resample(data,rate);
  s.samples+=pcm.length;
  if(s.samples-s.accepted>RATE*(s.started?12:8)){
   this._health('overflow','Speech buffer full',{id});
   this.cancel(id,failure('Speech exceeded queued audio limit','OverflowError'));return false;
  }
  if(!s.pressure&&s.samples-s.accepted>RATE*.5){
   s.pressure=true;this._health('pressure','Recognition is catching up',{id,...this.stats(id)});
  }
  s.queued.push(pcm.slice());this._pump(s);return true;
 }
 finish(id=this.latestId,{timeoutMs=2800}={}){
  const s=this.segments.get(id);
  if(!s)return Promise.reject(Error('Speech segment is no longer available'));
  if(s.promise)return s.promise;
  if(!this.ready&&!this.preparePromise){
   this.cancel(id);return Promise.reject(failure('Recognition is unavailable','NotReadyError'));
  }
  s.finished=true;
  s.promise=new Promise((resolve,reject)=>{s.resolve=resolve;s.reject=reject});
  s.timer=setTimeout(()=>{
   if(this.segments.get(id)!==s)return;
   const err=failure('Streaming speech endpoint timed out','TimeoutError');
   // Ingest receipts do not certify that the final decoder returned. Fail
   // the loaded generation even if every sample was accepted. A queued
   // utterance expiring during initial load must not kill that preparation.
   if(s.started&&this.worker&&this.ready){
    // A slow end-of-utterance decode is a failed segment, not a dead
    // recognizer. Cancel this segment while preserving the loaded model.
    // The second consecutive true timeout still repairs the worker.
    this.finalTimeouts=(this.finalTimeouts||0)+1;
    if(this.finalTimeouts>=2){this.finalTimeouts=0;this._fail(err,false)}
    else {this._health('segment-timeout','Speech finalization timed out',{id});this.cancel(id,err)}
   }else this.cancel(id,err);
  },Math.max(1,timeoutMs));
  this._pump(s);
  return s.promise;
 }
 _settle(s,error,text=''){
  if(this.segments.get(s.id)!==s)return;
  this.segments.delete(s.id);
  if(this.latestId===s.id)this.latestId=null;
  clearTimeout(s.timer);s.queued.length=0;
  if(error)s.reject?.(error);else s.resolve?.(text);
 }
 cancel(id=this.latestId,reason=failure('Speech segment cancelled','AbortError')){
  const s=this.segments.get(id);if(!s)return;
  this._settle(s,reason);
  if(s.started&&this.worker)this._send(s,'cancel');
 }
 evidenceFor(id){return this.evidence.get(id)||null}
 transcribeWhole(data,{timeoutMs=3500,detailed=false}={}){
  if(!this.ready||!this.worker||!data?.length)return Promise.reject(Error('Speech model unavailable'));
  const samples=Float32Array.from(data),id='batch-'+(++this.serial);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{this.batches.delete(id);reject(failure('Whole speech decode timed out','TimeoutError'))},timeoutMs);
    this.batches.set(id,{resolve,reject,timer,detailed});
    try{this.worker.postMessage({type:'batch',id,serial:id,samples},[samples.buffer])}catch(e){clearTimeout(timer);this.batches.delete(id);reject(e)}
  });
 }
 cancelAll(){for(const id of this.segments.keys())this.cancel(id)}
 close(){
  this.cancelAll();
  this._dispose();
  this._settleLoad(failure('Recognition closed','AbortError'));
 }
}
