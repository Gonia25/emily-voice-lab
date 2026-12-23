const VOICES={
  af_heart:"af_heart",
  af_bella:"af_bella",
  bf_emma:"bf_emma",
  bf_isabella:"bf_isabella"
}
let engine=null
let loading=null

function spoken(text){
  return String(text||"")
    .replace(/<[^>]+>/g," ")
    .replace(/\.{3,}/g,", ")
    .replace(/\s+/g," ")
    .trim()
    .slice(0,500)
}

export function warmHumanVoice(onStatus){
  if(engine||loading) return loading
  loading=(async()=>{
    onStatus?.("Loading a human voice. First time only.")
    const {KokoroTTS}=await import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm")
    engine=await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX",{
      dtype:"q8",
      device:"wasm"
    })
    onStatus?.("Human voice ready.")
    return engine
  })().catch(error=>{
    loading=null
    throw error
  })
  return loading
}

export async function speakHuman(text, voiceId, {signal, onStatus}={}){
  const line=spoken(text)
  if(!line) throw Error("Nothing to say")
  if(signal?.aborted) throw new DOMException("Cancelled","AbortError")
  const model=engine||await warmHumanVoice(onStatus)
  if(signal?.aborted) throw new DOMException("Cancelled","AbortError")
  const voice=VOICES[voiceId]||"af_heart"
  const clip=await model.generate(line,{voice})
  const samples=clip?.audio
  const sampleRate=clip?.sampling_rate||24000
  if(!samples?.length) throw Error("Empty voice")
  return {samples, sampleRate}
}
