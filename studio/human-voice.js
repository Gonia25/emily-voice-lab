import {speakableText} from './speech-text.js?v=29';

const VOICES=new Set(["af_heart","af_bella","bf_emma","bf_isabella"]);
let selectedVoice='live';
// v31: selectable voices. pace = calibrated synthesis speed so each voice speaks ~4.4 words/s.
// Piper values are the audition speeds scaled by 1.45/1.555 so Kristin keeps its current 1.45 pace.
export const VOICE_CHOICES={
 live:{label:'Kristin',engine:'piper',pace:1.45},
 heart:{label:'Heart',engine:'kokoro',style:'af_heart',pace:1.33},
 bella:{label:'Bella',engine:'kokoro',style:'af_bella',pace:1.33},
 kathleen:{label:'Kathleen',engine:'piper',pace:1.331},
 nova:{label:'Nova',engine:'kokoro',style:'af_nova',pace:1.30},
 studio:{label:'Studio blend',engine:'studio',pace:1.33}
};
export function voicePace(fallback){return VOICE_CHOICES[selectedVoice]?.pace??fallback}
export function voiceLabel(){return VOICE_CHOICES[selectedVoice]?.label||'Kristin'}
let worker=null,ready=false,warming=null,busy=false,nextId=0,retryAt=0,lastError='',generationJob=null;
const pending=new Map(),WARM_MS=180000,MAX_CACHE_BYTES=4*1024*1024;
const memory=new Map();let cacheBytes=0;
const now=()=>Date.now();
function cache(key,clip){
  if(memory.has(key)){cacheBytes-=memory.get(key).samples.byteLength;memory.delete(key)}
  cacheBytes+=clip.samples.byteLength;memory.set(key,clip);
  while(cacheBytes>MAX_CACHE_BYTES&&memory.size){const k=memory.keys().next().value;cacheBytes-=memory.get(k).samples.byteLength;memory.delete(k)}
  return clip;
}
export function normalizeSpeech(text,maxChars=500,terminal=true){
 let line=speakableText(text);
 if(line.length>maxChars){const cut=line.lastIndexOf(' ',maxChars);line=line.slice(0,cut>maxChars*0.6?cut:maxChars).trim();}
 if(terminal&&line&&!/[.!?…]$/.test(line))line+=".";
 return line;
}
export function sentencesOf(text){
 const line=normalizeSpeech(text);
 const parts=line.split(/(?<=[.!?])\s+/).map(part=>part.trim()).filter(part=>part.length>1);
 if(line==='Hello, this is Emily. How can I help you?')return parts; // same-model cached greeting
 const grouped=[];
 for(let i=0;i<parts.length;i++){
   let phrase=parts[i];
   // A tiny interjection plays out before the next sentence can render.
   // Group it with its answer to prevent a false mid-reply pause.
   if(phrase.length<32&&i+1<parts.length&&phrase.length+parts[i+1].length<145)phrase+=' '+parts[++i];
   grouped.push(phrase);
 }
 return grouped.length?grouped:[line].filter(Boolean);
}
// Free conversation may contain a story, song or a deliberately long answer.
// Split before any per-clip cap. Every word reaches the same neural engine.
export function freeSpeechChunks(text){
 const full=normalizeSpeech(text,Infinity);
 if(full==='Hello, this is Emily. How can I help you?')return sentencesOf(full);
 const words=full.split(/\s+/).filter(Boolean);const chunks=[];let chunk='';
 for(const word of words){
   if(chunk&&(chunk.length+word.length>165||(/[.!?]$/.test(chunk)&&chunk.length>=62))){chunks.push(chunk);chunk=''}
   // Extremely long tokens are rare (URLs) but cannot silently disappear.
   if(word.length>400){if(chunk){chunks.push(chunk);chunk=''};for(let i=0;i<word.length;i+=160)chunks.push(word.slice(i,i+160));continue}
   chunk+=(chunk?' ':'')+word;
 }
 if(chunk)chunks.push(chunk);return chunks;
}
export function humanVoiceState(){return {ready,busy,warming:!!warming,retryAt,lastError,voice:selectedVoice}}
function normalizePCM(clip){
 const samples=clip?.samples instanceof Float32Array?clip.samples:Float32Array.from(clip?.samples||[]);
 const sampleRate=Number(clip?.sampleRate);
 if(!samples.length||!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>96000)throw Error("Empty or invalid neural voice");
 let peak=0,sum=0;
 for(let i=0;i<samples.length;i++){if(!Number.isFinite(samples[i]))samples[i]=0;peak=Math.max(peak,Math.abs(samples[i]));sum+=samples[i]*samples[i]}
 if(peak<.0005||Math.sqrt(sum/samples.length)<.0001)throw Error("Silent neural voice");
 if(peak<.45){const gain=Math.min(4,.7/peak);for(let i=0;i<samples.length;i++)samples[i]=Math.max(-1,Math.min(1,samples[i]*gain))}
 return {samples,sampleRate,source:"neural"};
}
function dispose(reason="Voice worker stopped",cooldown=10000){
 lastError=String(reason||'');const old=worker;worker=null;ready=false;warming=null;busy=false;generationJob=null;retryAt=now()+cooldown;
 for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error(reason))}
 pending.clear();old?.terminate();
}
export function releaseHumanVoice(){dispose("Voice released",0)}
export function selectHumanVoice(kind){const value=Object.hasOwn(VOICE_CHOICES,kind)?kind:'live';if(value!==selectedVoice){dispose("Voice changed",0);memory.clear();cacheBytes=0;selectedVoice=value;}return selectedVoice;}
function boot(){
 if(worker)return worker;
 if(typeof Worker==="undefined")throw Error("Neural worker unavailable");
 const choice=VOICE_CHOICES[selectedVoice]||VOICE_CHOICES.live;
 const w=choice.engine==='studio'?new Worker(new URL("./expressive-voice-worker.js?v=29",import.meta.url),{type:"module"})
  :choice.engine==='kokoro'?new Worker(new URL("./kokoro-choice-worker.js?v=31&style="+choice.style,import.meta.url),{type:"module"})
  :selectedVoice==='kathleen'?new Worker(new URL("./piper-kathleen-worker.js?v=31",import.meta.url))
  :new Worker(new URL("./natural-voice-worker.js?v=29",import.meta.url));
 worker=w;
 w.onmessage=({data})=>{
   if(worker!==w)return;
   const p=pending.get(data?.id);if(!p)return;
   if(data.progress){p.progress?.(data.progress);return}
   pending.delete(data.id);clearTimeout(p.timer);
   if(data.error){p.reject(Error(data.error));if(p.kind==="prepare")dispose(String(data.error));return}
   if(p.kind==="prepare"){ready=true;lastError="";}
   p.resolve(data.result);
 };
 w.onerror=w.onmessageerror=e=>{e.preventDefault?.();if(worker===w)dispose("Voice worker failed")};
 return w;
}
function request(kind,args,timeout,progress){
 const w=boot(),id=++nextId;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{if(pending.has(id))dispose(kind==="prepare"?"Voice setup took too long":"Voice synthesis deadline",kind==="prepare"?30000:60000)},timeout);
  pending.set(id,{kind,resolve,reject,progress,timer});
  try{w.postMessage({id,kind,...args})}catch{dispose("Voice worker rejected job")}
 });
}
export function warmHumanVoice(onStatus){
 if(ready){onStatus?.("Human voice ready.");return Promise.resolve(true)}
 if(warming)return warming;
 if(now()<retryAt)return Promise.resolve(false);
 onStatus?.("Human voice loading in background. ");
 let task;
 try{task=request("prepare",{allowDownload:true},WARM_MS,p=>onStatus?.(p.text||"Loading voice…")).then(()=>{onStatus?.("Human voice ready.");return true}).catch(()=>{onStatus?.("Human voice not ready. Retry preparation if needed.");return false}).finally(()=>{if(warming===task)warming=null});warming=task}
 catch{retryAt=now()+30000;return Promise.resolve(false)}
 return task;
}
function abortable(task,signal){
 if(!signal)return task;
 if(signal.aborted)return Promise.reject(new DOMException("Cancelled","AbortError"));
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal.removeEventListener("abort",abort);reject(new DOMException("Cancelled","AbortError"))};
  signal.addEventListener("abort",abort,{once:true});
  task.then(x=>{signal.removeEventListener("abort",abort);resolve(x)},e=>{signal.removeEventListener("abort",abort);reject(e)})
 });
}
export async function speakHuman(text,voiceId,{signal,timeoutMs=30000,onStatus,allowWarm=true,speed=1}={}){
 const voice=VOICES.has(voiceId)?voiceId:"af_heart",line=normalizeSpeech(text,1200,false);
 if(!line)throw Error("Nothing to say");
 if(signal?.aborted)throw new DOMException("Cancelled","AbortError");
 const pace=Math.max(.75,Math.min(1.8,Number(speed)||1));
 const key=selectedVoice+"|"+voice+"|"+pace.toFixed(3)+"|"+line;
 if(memory.has(key))return memory.get(key);
 
 if(!ready){if(allowWarm)await abortable(warmHumanVoice(onStatus),signal);if(!ready)throw Error("Natural voice is not ready")}
 if(generationJob){await abortable(generationJob.catch(()=>null),signal);if(signal?.aborted)throw new DOMException("Cancelled","AbortError");if(!ready)throw Error("Natural voice not ready after interruption")}
 busy=true;
 const job=request("generate",{text:line,voice,speed:pace},Math.max(300,Math.min(45000,timeoutMs))).then(normalizePCM).then(clip=>cache(key,clip)).finally(()=>{if(generationJob===job){generationJob=null;busy=false}});generationJob=job;
 return abortable(job,signal);
}
