import {compile}from'./score.mjs'
import {styles,styleKey,withTone}from'./tone.mjs'
import {optionsFor,deviceHints}from'./plan.mjs'
import {inspectFile,firstSpan}from'./import.mjs'
import {timing}from'./timing.mjs'
export {withTone}
const controls=['original','persuasive','energetic','empathetic','soft','confident']
let overlay=new Map(),revision=0
export function snapshot($){
 return {preset:styleKey($('delivery-style')?.value),interpret:$('delivery-cues')?.checked===true,overlay}
}
export function clear(){revision++;overlay=new Map()}
// Author punctuation and spaces may change without changing the reviewed words.
// Translate cue offsets onto the verified recording's text. Never accept new words,
// aliases, digits, or changed pronunciation into the live policy from an overlay.
export function rebaseCues(plan,base){
 if(!plan?.ok||plan.text!==plan.speech||typeof base!=='string')return null;
 if(plan.text===base)return plan;
 const words=s=>Array.from(s.matchAll(/[\p{L}\p{M}\p{N}]+(?:[’'][\p{L}\p{M}\p{N}]+)*/gu),x=>({text:x[0],start:x.index,end:x.index+x[0].length}));
 const x=words(plan.text),y=words(base);
 if(!x.length||x.length!==y.length||x.some((w,i)=>w.text!==y[i].text))return null;
 function pos(p,edge){
  if(p<=0)return 0;if(p>=plan.text.length)return base.length;
  for(let i=0;i<x.length;i++){
   if(p>=x[i].start&&p<=x[i].end)return y[i].start+p-x[i].start;
   if(p<x[i].start)return edge==='end'?y[i].start:i?y[i-1].end:0;
  }
  return base.length;
 }
 const cues=plan.cues.map(q=>{const a=pos(q.a,'start'),b=pos(q.b,'end');return {...q,a,b:Math.max(a,b)}});
 return {...plan,text:base,speech:base,cues};
}
export async function loadVariant(file,graph,vars,literal,isIdle){
 const seq=++revision
 const reference=new Map(graph.nodes.map(n=>[n.id,{type:n.type,name:n.name,literal:!!literal(n,vars),text:literal(n,vars)}]))
 const draft=await inspectFile(file,{reference,vars,spaceTiming:true})
 const next=new Map()
 for(const r of draft.rows){
  const base=reference.get(r.id)
  if(!base?.literal||r.name!==base.name||r.type!==base.type)continue;
  const rebased=rebaseCues(r.plan,base.text);if(rebased)next.set(r.id,rebased)
 }
 if(!isIdle()||seq!==revision)throw Error('changed')
 if(!next.size)throw Error('no matches')
 overlay=next
 return {n:next.size,all:draft.rows.length}
}
export function toneFor(j,messages,options){
 return options?.creative?withTone(messages,j.preset,{creative:!!j.creativity,protectedTurn:j.neutral,distress:j.distress}):messages
}
export function planFor(j,node,vars,literal,take=null){
 const intent=j.interpret===true&&!j.distress
 const key=styleKey(j.preset)
 if(!intent&&key==='original'||j.neutral||j.close||j.repeat||j.replayPCM)return null
 let score
 if(intent&&literal(node,vars)===j.line){
  const candidate=j.overlay?.get(node.id)??compile(firstSpan(node.prompt),{vars,spaceTiming:true})
  score=rebaseCues(candidate,j.line)
 }
 if(!score)score=compile(j.line,{origin:'generated'})
 if(!score.ok)return null
 const plan=optionsFor(score,{preset:key,interpret:intent,take,timing:take&&timing[take.file],distress:j.distress})
 return plan.play?plan:null
}
export function nativeHints(u,plan){
 if(!plan)return
 const hints=deviceHints(plan)
 u.rate=Math.max(.65,Math.min(1.25,u.rate*hints.rate));u.pitch=hints.pitch;u.volume=hints.volume
}
export function processPCM(p,plan,j,until,isCurrent,workerFactory,now=()=>performance.now()){
 if(!plan||!p||!isCurrent())return Promise.resolve({p,why:'original'})
 const started=now(),budget=Math.min(260,until-started-350)
 if(budget<60||p.samples.length>12*p.sampleRate)return Promise.resolve({p,why:'budget'})
 return new Promise(resolve=>{
  let w,done=false,id,timer
  const abort=()=>finish(p,'cancel')
  const finish=(p,why,meta=null)=>{
   if(done)return;done=true;clearTimeout(timer)
   j.abort.signal.removeEventListener('abort',abort)
   try{w?.terminate()}catch{}
   resolve({p,why,meta})
  }
  try{
   if(j.abort.signal.aborted)return abort()
   j.abort.signal.addEventListener('abort',abort,{once:true})
   timer=setTimeout(()=>finish(p,'deadline'),budget)
   w=workerFactory?workerFactory():new Worker(new URL('../acoustic/render-worker.mjs',import.meta.url),{type:'module'})
   const query={turn:j.id,generation:j.session,attempt:1}
   w.onmessage=({data:d})=>{
    if(done||!d||d.turn!==query.turn||d.generation!==query.generation||d.attempt!==query.attempt)return
    if(!isCurrent()||j.abort.signal.aborted)return abort()
    if(now()>started+budget||now()>until-300)return finish(p,'deadline')
    if(d.error||d.sampleRate!==p.sampleRate||!(d.samples instanceof Float32Array)||!d.samples.length||
       d.samples.length>16*p.sampleRate||!d.meta||!Number.isFinite(d.meta.peak)||d.meta.peak>1)return finish(p,'invalid')
    for(let i=0;i<d.samples.length;i++)if(!(Math.abs(d.samples[i])<=1))return finish(p,'invalid')
    finish({...p,samples:d.samples},d.meta.bypass?'unchanged':'shaped',d.meta)
   }
   w.onerror=()=>finish(p,'worker')
   const samples=p.samples.slice()
   w.postMessage({...query,samples,sampleRate:p.sampleRate,controls:plan.ops},[samples.buffer])
  }catch{finish(p,'unsupported')}
 })
}
export function status(plan,render){
 if(!plan)return ''
 const k=styleKey(plan.ops.preset)
 const unmet=plan.why.length||render.meta?.skippedPauses
 if(render.why==='shaped')return ' · '+styles[k].label+(unmet?' · partial cues':' · shaped')
 return ' · unchanged ('+render.why+')'
}

export const isPlain=line=>compile(line,{origin:'generated'}).ok
