// Caller transfers a COPY, never the sole cache buffer. One job in flight per worker.
// Parent owns deadlines and aborts using worker.terminate() plus generation invalidation.
import {renderPCM}from './prosody.mjs'
self.onmessage=({data:d})=>{
 const {turn,generation,attempt}=d
 if(![turn,generation,attempt].every(Number.isSafeInteger))return
 try{
  const started=performance.now()
  const out=renderPCM(d.samples,d.sampleRate,d.controls)
  self.postMessage({turn,generation,attempt,...out,renderMs:performance.now()-started},[out.samples.buffer])
 }catch{
  self.postMessage({turn,generation,attempt,error:'invalid-pcm'})
 }
}
