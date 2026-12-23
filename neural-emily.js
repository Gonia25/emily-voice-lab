import { takes } from './takes.js';
import { bounded } from './turn-book.js';
const root=new URL('./neural-assets/',import.meta.url), limit=6*1024*1024;
export const cacheKey=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/gu,' ').trim();
const exact=t=>String(t).normalize('NFC').trim().replace(/\s+/g,' ');
const byText=new Map(), memory=new Map(), reads=new Map();
let bytes=0, warm, worker, next=0, ready=false, generation=null;
const pending=new Map();
for(const item of takes){
  if(!/^[A-Za-z0-9_-]+\.wav$/.test(item.file)||!/^[0-9a-f]{64}$/.test(item.sha256)||item.style!=='emily-60-26-14-r7')continue;
  const key=cacheKey(item.text);
  if(!byText.has(key))byText.set(key,[]);
  byText.get(key).push(item);
}
export function takeFor(text,{node,alternate=false}={}){
  const pool=(byText.get(cacheKey(text))||[]).filter(t=>exact(t.text)===exact(text)&&(!node||t.node==='*'||t.node.trim()===node.trim()));
  return pool.find(x=>!!x.alternate===alternate)||pool[0];
}
export function decodeCachedWav(array){
  const view=new DataView(array),word=(i,n)=>String.fromCharCode(...new Uint8Array(array,i,n));
  if(array.byteLength>2500000||word(0,4)!=='RIFF'||word(8,4)!=='WAVE'||view.getUint32(4,true)+8!==array.byteLength)throw Error('Invalid voice file');
  let valid=false,start=0,size=0;
  for(let i=12;i+8<=array.byteLength;){
    const n=view.getUint32(i+4,true),chunk=word(i,4);
    if(n>view.byteLength-i-8)throw Error('Truncated voice');
    if(chunk==='fmt '){
      if(n<16||view.getUint16(i+8,true)!==1||view.getUint16(i+10,true)!==1||view.getUint32(i+12,true)!==24000||view.getUint16(i+22,true)!==16)throw Error('Voice format');
      valid=true;
    }
    if(chunk==='data'){start=i+8;size=n;break}
    i+=8+n+(n&1);
  }
  if(!valid||!size||size%2)throw Error('Voice PCM');
  const samples=new Float32Array(size/2);
  for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(start+2*i,true)/32768;
  return {samples,sampleRate:24000,cached:true};
}
export async function verifyTake(item,data){
  if(data.byteLength!==item.bytes)throw Error('Stale voice size');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==item.sha256)throw Error('Stale voice content');
  const p=decodeCachedWav(data);
  if(p.samples.length!==item.count||item.begin<0||item.end>item.count||item.end<=item.begin)throw Error('Invalid voice duration');
  p.samples=p.samples.slice(item.begin,item.end);
  return p;
}
function recency(key,pcm){
  if(memory.has(key)){bytes-=memory.get(key).samples.byteLength;memory.delete(key)}
  memory.set(key,pcm);bytes+=pcm.samples.byteLength;
  while(bytes>limit&&memory.size){const old=memory.keys().next().value;bytes-=memory.get(old).samples.byteLength;memory.delete(old)}
  return pcm;
}
export function voiceResources(){return {bytes,reads:reads.size,workers:Number(!!worker),busy:!!generation,ready}}
export function clearVoiceCache(){
  for(const r of reads.values())r.ctl.abort();
  reads.clear();memory.clear();bytes=0;
}
export async function cachedNeuralSpeech(text,{deadline=performance.now()+850,signal,node,alternate=false}={}){
  const t=takeFor(text,{node,alternate}),key=t?.file;
  if(!t||signal?.aborted||deadline<=performance.now())return null;
  if(memory.has(key))return recency(key,memory.get(key));
  let r=reads.get(key);
  if(!r){
    const ctl=new AbortController();r={ctl,clients:0};reads.set(key,r);
    r.promise=(async()=>{
      const response=await fetch(new URL(key,root),{signal:ctl.signal,credentials:'same-origin'});
      if(!response.ok)throw Error('Voice asset unavailable');
      const pcm=await verifyTake(t,await response.arrayBuffer());
      return ctl.signal.aborted?null:recency(key,pcm);
    })().finally(()=>{if(reads.get(key)===r)reads.delete(key)});
  }
  r.clients++;
  try{return await bounded(r.promise,deadline-performance.now(),signal)}
  catch{return null}
  finally{if(--r.clients===0&&reads.get(key)===r){reads.delete(key);r.ctl.abort()}}
}

export function isNeuralVoiceReady(){return ready}
export function releaseVoice(reason='Voice worker stopped'){
  const previous=worker;worker=null;ready=false;generation=null;warm=null;
  for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error(reason))}
  pending.clear();previous?.terminate();
}
function request(kind,args,progress,budget){
  if(!worker){
    const w=worker=new Worker(new URL('./neural-emily-worker.js',import.meta.url),{type:'module'});
    w.onmessage=({data})=>{
      if(w!==worker)return;
      const p=pending.get(data?.id);if(!p)return;
      if(data.progress){p.progress?.(data.progress);return}
      clearTimeout(p.timer);pending.delete(data.id);
      if(data.error){p.reject(Error(data.error));releaseVoice();return}
      if(p.kind==='prepare')ready=true;
      p.resolve(data.result);
    };
    w.onerror=w.onmessageerror=e=>{e.preventDefault?.();if(w===worker)releaseVoice('Neural voice failed')};
  }
  const id=++next;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{if(pending.has(id))releaseVoice('Voice worker deadline')},budget);
    pending.set(id,{resolve,reject,timer,kind,progress});
    try{worker.postMessage({id,kind,...args})}catch{releaseVoice('Voice worker rejected job')}
  });
}
export async function prepareNeuralVoice(progress,{allowDownload=true}={}){
  if(ready)return true;
  if(!warm){
    const task=request('prepare',{allowDownload},progress,90000).finally(()=>{if(warm===task)warm=null});warm=task;
  }
  return warm;
}
export const pronounce=text=>String(text).replace(/\b10[–-]15 minutes\b/gi,'ten to fifteen minutes').replace(/\b15-minute appointment\b/gi,'fifteen minute appointment');
export async function neuralSpeech(text,_voice='emily',progress=()=>{},opts={}){
  if(!opts.skipCache){const cached=await cachedNeuralSpeech(text,opts);if(cached)return cached}
  if(!ready)throw Error('Voice not prepared');
  if(generation)throw Error('Neural voice is still generating');
  if(text.length>550)throw Error('Reply too long for live synthesis');
  const task=request('generate',{text:pronounce(text)},progress,12000);generation=task;
  try{return await task}finally{if(generation===task)generation=null}
}
