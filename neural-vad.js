// 32ms speech probability, asynchronously inferred in a dedicated local worker.
// Fall back to the existing DSP/WebRTC gate if it has no fresh decision.
export class NeuralSpeechGate{
 constructor({onHealth=()=>{},workerFactory=null}={}){Object.assign(this,{onHealth,workerFactory});this.generation=0;this.reset();this.ready=false;this.pending=false;}
 prepare(){
  if(this.ready||this.pending)return Promise.resolve(this.ready);this.pending=true;
  return new Promise(resolve=>{
   let worker;try{worker=this.worker=this.workerFactory?this.workerFactory():new Worker(new URL('./vad-assets/silero-worker.js?v=25',import.meta.url),{type:'module'})}catch(e){this.pending=false;resolve(false);return}
   const timeout=setTimeout(()=>fail('Neural speech activity detector preparation timed out'),35000);
   const fail=reason=>{if(worker!==this.worker)return;clearTimeout(timeout);this.pending=false;this.ready=false;this.last=null;worker.terminate();this.worker=null;this.onHealth({kind:'vad',backend:'webrtc',reason});resolve(false)};
   worker.onerror=e=>{e.preventDefault?.();fail(e.message||'Neural speech activity detector failed')};
   worker.onmessage=({data:m})=>{
    if(worker!==this.worker)return;
    if(m.type==='ready'){clearTimeout(timeout);this.ready=true;this.pending=false;this.reset();this.onHealth({kind:'vad',backend:'silero'});resolve(true)}
    else if(m.type==='score'&&m.generation===this.generation){this.last={p:m.p,seq:m.seq,at:performance.now(),ms:m.ms};this.ack=m.seq}
    else if(m.type==='error')fail(m.message);
   };worker.postMessage({type:'load'});
  });
 }
 get awaitingInitial(){return this.ready&&!this.last&&this.seq<=3}
 reset(){this.generation++;this.seq=0;this.ack=0;this.last=null;this.tail=new Float32Array(0);if(this.ready)this.worker?.postMessage({type:'reset',generation:this.generation})}
 close(){this.worker?.terminate();this.worker=null;this.ready=this.pending=false;this.reset()}
 push(frame){
  if(!this.ready||!this.worker)return null;
  // Avoid allowing an overloaded worker to hold hundreds of stale frames.
  if(this.seq-this.ack>8){this.reset();return null}
  const pcm=new Float32Array(this.tail.length+frame.length);pcm.set(this.tail);pcm.set(frame,this.tail.length);let i=0;
  for(;i+512<=pcm.length;i+=512){const samples=pcm.slice(i,i+512);this.worker.postMessage({type:'frame',generation:this.generation,seq:++this.seq,samples},[samples.buffer])}
  this.tail=pcm.slice(i);
  if(!this.last||this.seq-this.last.seq>4||performance.now()-this.last.at>180)return null;
  return this.last.p;
 }
}
