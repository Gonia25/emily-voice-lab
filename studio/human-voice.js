const VOICES=new Set(["af_heart","af_bella","bf_emma","bf_isabella"])
const workerSource=`
import { KokoroTTS } from "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm"
let tts
self.onmessage=async (event)=>{
  const {id,text,voice}=event.data||{}
  try{
    if(!tts){
      tts=await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX",{dtype:"q8",device:"wasm"})
    }
    const clip=await tts.generate(text,{voice,speed:0.94})
    const raw=clip&&clip.audio
    const audio=raw instanceof Float32Array?raw.slice():Float32Array.from(raw||[])
    self.postMessage({id,audio,rate:clip&&clip.sampling_rate||24000},[audio.buffer])
  }catch(error){
    self.postMessage({id,error:String(error&&error.message||error)})
  }
}
`
let worker=null
let workerFailed=false
let local=null
let localLoad=null
let chain=Promise.resolve()
let nextId=1
const pending=new Map()

export function normalizeSpeech(text){
  let line=String(text||"")
    .replace(/<[^>]+>/g," ")
    .replace(/&/g," and ")
    .replace(/\s*\.{3,}\s*/g,", ")
    .replace(/\b(?:Dr|Mr|Mrs|Ms)\./gi, match=>match.replace(".",""))
    .replace(/\b(\d+(?:\.\d+)?)\s*%/g,"$1 percent")
    .replace(/\$(\d+(?:\.\d+)?)/g,"$1 dollars")
    .replace(/\s+/g," ")
    .trim()
  if(line && !/[.!?]$/.test(line)) line+="."
  return line.slice(0,500)
}

export function sentencesOf(text){
  const line=normalizeSpeech(text)
  const parts=line.split(/(?<=[.!?])\s+/).map(part=>part.trim()).filter(part=>part.length>1)
  return parts.length?parts:[line].filter(Boolean)
}

function level(samples){
  const data=samples instanceof Float32Array?samples:Float32Array.from(samples||[])
  let peak=0
  for(let i=0;i<data.length;i++){
    const value=data[i]
    if(!Number.isFinite(value)) data[i]=0
    else peak=Math.max(peak, Math.abs(value))
  }
  if(peak>0 && peak<0.45){
    const gain=0.7/peak
    for(let i=0;i<data.length;i++) data[i]=Math.max(-1, Math.min(1, data[i]*gain))
  }
  return data
}

function bootWorker(){
  if(worker||workerFailed||typeof Worker==="undefined") return worker
  try{
    const url=URL.createObjectURL(new Blob([workerSource],{type:"text/javascript"}))
    worker=new Worker(url,{type:"module"})
    worker.onmessage=(event)=>{
      const job=pending.get(event.data?.id)
      if(!job) return
      pending.delete(event.data.id)
      if(event.data.error) job.reject(Error(event.data.error))
      else job.resolve({samples:level(event.data.audio), sampleRate:event.data.rate||24000})
    }
    worker.onerror=()=>{
      workerFailed=true
      for(const job of pending.values()) job.reject(Error("Voice worker failed"))
      pending.clear()
      worker=null
    }
  }catch{
    workerFailed=true
    worker=null
  }
  return worker
}

async function localGenerate(text, voice){
  if(!local){
    if(!localLoad){
      localLoad=import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm").then(async ({KokoroTTS})=>{
        local=await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX",{dtype:"q8",device:"wasm"})
        return local
      }).catch(error=>{localLoad=null;throw error})
    }
    await localLoad
  }
  const clip=await local.generate(text,{voice,speed:0.94})
  return {samples:level(clip?.audio), sampleRate:clip?.sampling_rate||24000}
}

function generate(text, voice, signal){
  const run=chain.then(async()=>{
    if(signal?.aborted) throw new DOMException("Cancelled","AbortError")
    const active=bootWorker()
    if(!active) return localGenerate(text, voice)
    const id=nextId++
    const done=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error("Voice took too long"))},28000)
      pending.set(id,{resolve:(value)=>{clearTimeout(timer);resolve(value)},reject:(error)=>{clearTimeout(timer);reject(error)}})
    })
    active.postMessage({id,text,voice})
    try{return await done}
    catch(error){
      if(signal?.aborted) throw error
      workerFailed=true
      return localGenerate(text, voice)
    }
  })
  chain=run.then(()=>{},()=>{})
  return run
}

export function warmHumanVoice(onStatus){
  onStatus?.("Loading a human voice. First time only.")
  return generate("Hello.", "af_heart").then(()=>onStatus?.("Human voice ready."))
}

export async function speakHuman(text, voiceId){
  const voice=VOICES.has(voiceId)?voiceId:"af_heart"
  const line=normalizeSpeech(text)
  if(!line) throw Error("Nothing to say")
  const clip=await generate(line, voice)
  if(!clip?.samples?.length) throw Error("Empty voice")
  return clip
}
