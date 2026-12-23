export function rms(frame){if(!frame?.length)return 0;let e=0;for(let i=0;i<frame.length;i++)e+=frame[i]*frame[i];return Math.sqrt(e/frame.length)}
export function resample16k(samples,rate){if(rate===16000)return samples;if(!rate||rate<16000)throw Error('Unsupported microphone sample rate: '+rate);const scale=rate/16000,out=new Float32Array(Math.floor(samples.length/scale));for(let i=0;i<out.length;i++){const a=i*scale,b=Math.min(samples.length,(i+1)*scale);let sum=0,w=0;for(let j=Math.floor(a);j<Math.ceil(b);j++){const overlap=Math.max(0,Math.min(b,j+1)-Math.max(a,j));sum+=(samples[j]||0)*overlap;w+=overlap}out[i]=w?sum/w:0}return out}
export function spectrumBands(freq,count=32){const out=new Float32Array(count);if(!freq?.length)return out;for(let i=0;i<count;i++){const lo=Math.floor(Math.pow(i/count,1.8)*freq.length),hi=Math.max(lo+1,Math.floor(Math.pow((i+1)/count,1.8)*freq.length));let val=0;for(let j=lo;j<Math.min(hi,freq.length);j++)val=Math.max(val,freq[j]);out[i]=val/255}return out}
export class SilenceGate{
 constructor(){this.heard=false;this.speechMs=0;this.quietMs=0;this.totalMs=0;this.floor=.003;this.noiseMs=0}
 push(level,ms){this.totalMs+=ms; if(!this.heard&&this.noiseMs<250){this.floor=Math.min(.012,this.floor*.85+Math.min(level,.012)*.15);this.noiseMs+=ms}
 const threshold=Math.max(.008,Math.min(.035,this.floor*2.7));if(level>=threshold){this.speechMs+=ms;this.quietMs=0;if(this.speechMs>=160)this.heard=true}else{this.quietMs+=ms;if(!this.heard)this.speechMs=Math.max(0,this.speechMs-ms)}
 return this.heard&&this.quietMs>=1050||this.totalMs>=20000;}}
// Continuous resampling. Mono Float32 PCM in. Maintains one timebase at 16 kHz.
// Delay = 48 native samples. Feed until capture stops. Do not flush per segment.
export class Rate16 {
 constructor(rate){
  if(![44100,48000].includes(rate))throw Error('Rate16 supports 44.1/48');
  this.rate=rate; this.delay=48; this.out=0; this.total=0; this.hist=new Float32Array(98);this.bank=[];
  const phaseCount=rate===48000?1:160;
  for(let phase=0;phase<phaseCount;phase++){
   const h=new Float64Array(97);let sum=0;
   for(let j=0;j<h.length;j++){
    let d=j-48-phase/phaseCount,x=Math.PI*d*2*6600/rate;
    let w=.42-.5*Math.cos(Math.PI*j/48)+.08*Math.cos(2*Math.PI*j/48);
    sum+=h[j]=(x===0?1:Math.sin(x)/x)*w
   }
   this.bank.push(h.map(y=>y/sum));
  }
 }
 push(a){
  const n=Math.floor((this.total+a.length)*16000/this.rate)-this.out,b=new Float32Array(n);
  let p=0;
  for(let v of a){
   this.hist[this.total%98]=v;this.total++;
   if((this.out+1)*this.rate>this.total*16000)continue;
   let t=(++this.out)*this.rate, right=Math.floor(t/16000)-1;
   let h=this.bank[(t%16000)*this.bank.length/16000],s=0;
   for(let j=0;j<h.length;j++)s+=this.hist[(right-96+j+98)%98]*h[j];
   b[p++]=s
  }
  return b
 }
}

const noop=()=>{};
const now=()=>performance.now();
function join(frames){
 const all=new Float32Array(frames.reduce((n,f)=>n+f.length,0));
 let off=0;for(const f of frames){all.set(f,off);off+=f.length}return all;
}
// Compare a short microphone window with the local PCM at actual playback
// speed. Only strong, repeated, aligned matches count as playback leakage.
// No reference exists for native speech. Do not treat unknown as an echo.
export class EchoProbe{
 constructor(samples,sampleRate,rate,start){
  Object.assign(this,{samples,step:sampleRate*rate/16000,start});
  this.count=0;this.lastLag=null;this.lastScore=0;
 }
 check(mic,contextEnd){
  if(!Number.isFinite(contextEnd)||mic.length!==320||rms(mic)<.003)return false;
  const offset=Math.round((contextEnd-this.start)*16000)-mic.length;
  if(offset<320||offset>this.samples.length/this.step+3200)return false;
  let best=0,lag=0;
  const samples=this.samples,step=this.step;
  // Bound the search to one 20ms window on the page, never the worklet.
  const scan=(from,to,stride,sampleStride)=>{
   for(let d=Math.max(160,from);d<=Math.min(to,offset);d+=stride){
    let xx=0,yy=0,xy=0;
    for(let i=0;i<320;i+=sampleStride){
     const x=mic[i],y=samples[Math.floor((offset+i-d)*step)]||0;
     xx+=x*x;yy+=y*y;xy+=x*y;
    }
    const score=Math.abs(xy)/Math.sqrt(xx*yy+1e-14);
    if(score>best){best=score;lag=d}
   }
  };
  if(this.lastLag!==null)scan(this.lastLag-4,this.lastLag+4,1,2);
  if(best<.9){
   scan(160,3200,4,8);
   const center=lag;best=0;
   scan(center-4,center+4,1,1);
  }
  const aligned=this.lastLag!==null&&Math.abs(this.lastLag-lag)<=8;
  this.count=best>.90?(aligned?this.count+1:1):0;
  this.lastLag=best>.78?lag:null;this.lastScore=best;
  return this.count>=2;
 }
}
let nextSegment=0;
export class DuplexGate{
 constructor({rate=16000,onBarge=noop,onRecord=noop,onStart=noop,onAudio=noop,
  onCancel=noop,classify=null,endpoint=null,onHealth=noop,intermittent=true}={}){
  Object.assign(this,{rate,onBarge,onRecord,onStart,onAudio,onCancel,classify,endpoint,onHealth,intermittent});
  this.phase='listen';this.phaseMs=0;this.muted=false;this.floor=.004;this.reset();
 }
 reset(){
  this.frames=[];this.pre=[];this.preMs=0;this.onset=0;this.quiet=0;this.lengthMs=0;
  this.voicedMs=0;this.capturing=false;this.overlap=false;this.id=null;this.averageSpeech=0;
  this.speechCount=0;this.echoMs=0;this.cleanMs=0;this.noiseMs=0;this.onsetAt=null;
  this.votes=[];this.voteAge=0;this.periodicMs=0;
 }
 setPhase(phase){
  if(this.phase===phase)return;
  this.phase=phase;this.phaseMs=0;this.votes=[];this.voteAge=0;
  // Retain up to 420 ms across a playback boundary, growing only with caller time.
  if(!this.capturing&&phase==='speaker'){this.onset=0;this.pre=[];this.preMs=0}
 }
 setMuted(value){
  if(value&&this.capturing)this.onCancel(this.id);
  this.muted=!!value;this.floor=.004;this.reset();
 }
 push(data,outputLevel=0,{at=now(),echo=false}={}){
  if(this.muted||!data?.length)return;
  const ms=data.length/this.rate*1000;this.phaseMs+=ms;
  const level=rms(data),playing=this.phase==='speaker';
  const e=this.classify?.(data,this.rate,this.phase,outputLevel);
  const score=typeof e==='number'?e:e?.speechProbability;
  const classified=Number.isFinite(score);
  const interference=!!(e?.strongTone||e?.broad||e?.echoRisk||echo);
  if(!this.capturing){
   this.pre.push(data.slice());this.preMs+=ms;
   // Some syllables only cross the evidence threshold late. Preserve the
   // initial consonants without carrying a longer slice of Emily's playback.
   const windowMs=playing?420:Math.max(420,Math.min(1240,this.phaseMs));
   while(this.preMs>windowMs&&this.pre.length>1)this.preMs-=this.pre.shift().length/this.rate*1000;
   if(!playing&&level<.016&&(!classified||score<.25))this.floor=Math.min(.012,this.floor*.96+level*.04);
   const threshold=playing?Math.max(.018,this.floor*3.5,Math.min(.055,outputLevel*.25+.007)):Math.max(.006,this.floor*2.4);
   const voiced=!echo&&!(this.phase==='listen'&&interference)&&(classified?(score>=(playing?.66:.52)&&level>threshold*.32):level>=threshold);
   if(voiced&&(!playing||this.phaseMs>=120)){
    if(this.onset===0)this.onsetAt=at-ms;
    this.onset+=ms;
   }else this.onset=Math.max(0,this.onset-ms*1.6);
   // C08. Keep 330 ms of evidence independently from the continuous onset
   // integrator. Only listening can qualify on spaced, non-noise votes.
   let intermittentMs=0;
   if(this.phase==='listen'&&this.intermittent){
    const accept=voiced&&!interference;
    this.votes.push({ms,accept,at:at-ms});this.voteAge+=ms;
    while(this.voteAge>330&&this.votes.length){
     const first=this.votes[0],trim=Math.min(first.ms,this.voteAge-330);
     first.ms-=trim;first.at+=trim;this.voteAge-=trim;
     if(first.ms<=0)this.votes.shift();
    }
    if(accept)for(const v of this.votes)if(v.accept)intermittentMs+=v.ms;
   }
   if(this.onset>=(playing?145:85)||intermittentMs>=85){
    const spaced=this.onset<85;
    if(spaced)this.onsetAt=this.votes.find(v=>v.accept)?.at??this.onsetAt;
    this.onset=Math.max(this.onset,intermittentMs);
    this.capturing=true;this.frames=this.pre;this.lengthMs=this.preMs;this.pre=[];this.preMs=0;
    // With neural speech discrimination, preceding music is not voice.
    // Keep a generous 420ms lead-in before the first admitted speech,
    // rather than passing up to 1.24 seconds of pure music to the ASR.
    if(e?.backend==='silero'&&Number.isFinite(e.neuralProbability)){
     let trim=Math.max(0,this.lengthMs-this.onset-420);
     while(this.frames.length>1&&trim>=this.frames[0].length/this.rate*1000){const d=this.frames.shift().length/this.rate*1000;trim-=d;this.lengthMs-=d}
    }
    // Keep the consonant lead-in but avoid streaming a full second of
    // digital/room silence to the recognizer before each utterance.
    const firstEnergy=this.frames.findIndex(frame=>rms(frame)>Math.max(.003,this.floor*1.35));
    if(firstEnergy>0){
     const pad=Math.ceil(380/ms),trim=Math.max(0,firstEnergy-pad);
     for(const frame of this.frames.splice(0,trim))this.lengthMs-=frame.length/this.rate*1000;
    }
    this.voicedMs=this.onset;this.cleanMs=interference?0:this.onset;
    this.overlap=playing;this.id=++nextSegment;
    this.averageSpeech=classified?score:0;this.speechCount=1;
    this.onStart({id:this.id,overlap:playing,onsetAt:this.onsetAt,intermittent:spaced,
     samples:resample16k(join(this.frames),this.rate)});
    if(playing)this.onBarge({id:this.id,possible:true});
   }
   return;
  }
  this.frames.push(data.slice());this.lengthMs+=ms;
  const voiced=!echo&&(classified?score>=.39:level>=Math.max(.006,this.floor*2.2));
  if(echo)this.echoMs+=ms;
  if(e?.repeats&&e?.strongTone)this.periodicMs+=ms;
  if(voiced&&!interference){this.cleanMs+=ms;this.noiseMs=0}
  else if(interference)this.noiseMs+=ms;
  if(voiced){this.voicedMs+=ms;this.quiet=0}else this.quiet+=ms;
  if(classified){this.averageSpeech+=score;this.speechCount++}
  const info={id:this.id,overlap:this.overlap,voicedMs:this.voicedMs,quietMs:this.quiet,
   elapsedMs:this.lengthMs,echoLikely:this.echoMs>this.cleanMs*2&&this.cleanMs<240,
   independentSpeech:this.cleanMs>=320,onsetAt:this.onsetAt,noiseMs:this.noiseMs};
  this.onAudio({...info,samples:resample16k(data,this.rate),voiced});
  const pause=Math.min(1800,Math.max(400,Number(this.endpoint?.(info))||900));
  // A hard storage boundary is not permission to answer an unfinished thought.
  if(this.lengthMs>=90000){
   const id=this.id;this.reset();this.onCancel(id);
   this.onHealth({kind:'overflow',reason:'Maximum continuous speech length reached. Please repeat in shorter phrases.'});
   return;
  }
  if(this.quiet>=pause||this.noiseMs>=1800){
   let frames=this.frames;
   // Retain a 320ms tail after actual speech. Do not feed long stretches
   // of continuous piano/music to the whole-utterance verification path.
   if(e?.backend==='silero'&&Number.isFinite(e.neuralProbability)&&this.quiet>=pause){
    let trim=this.quiet-320,end=frames.length;
    while(end>1&&trim>=frames[end-1].length/this.rate*1000){trim-=frames[--end].length/this.rate*1000;}
    frames=frames.slice(0,end);
   }
   const record={...info,samples:resample16k(join(frames),this.rate),heard:true,
    weak:this.cleanMs<160||info.echoLikely||(this.cleanMs<360&&this.periodicMs>220),reason:this.quiet>=pause?'pause':'interference',
    speechProbability:this.averageSpeech/Math.max(1,this.speechCount)};
   this.reset();this.onRecord(record);
  }
 }
}
export class AudioLab{
 constructor({onMeter=noop,onRecord=noop,onState=noop,onBarge=noop,onSegmentStart=noop,
  onSegmentAudio=noop,onSegmentCancel=noop,classifySpeech=null,endpoint=null,onFrame=noop,
  onHealth=noop,onFirstOutput=noop}={}){
  Object.assign(this,{onMeter,onRecord,onState,onBarge,onSegmentStart,onSegmentAudio,
   onSegmentCancel,classifySpeech,endpoint,onFrame,onHealth,onFirstOutput});
  this.duplex=null;this.phase='listen';this.micMuted=false;this.outLevel=0;
  this.ctx=null;this.stream=null;this.mic=null;this.speaker=null;
  this.micAnalyser=null;this.outAnalyser=null;this.recording=false;this.testing=false;
  this.frames=[];this.raf=0;this.playing=false;this.permission='not requested';
  this.captureId=0;this.micOpening=null;this.micEpoch=0;this.playEpoch=0;
  this.repairCount=0;this.repairing=null;this.inputEpoch=0;
 }
 _health(kind,reason,fields={}){this.onHealth({kind,reason,generation:this.captureId,...fields})}
 // A connected graph or a currently running AudioContext is insufficient.
 // Reset packet ownership even when the browser reuses a track or node.
 _awaitInput(){
  this.lastPacket=now();this.packetGeneration=null;
  this.healthySince=0;this.inputWarning=false;
 }
 _trackReady(){
  const track=this.stream?.getAudioTracks()[0];
  return this.recording&&!this.micMuted&&this.ctx?.state==='running'&&
   !globalThis.document?.hidden&&track?.readyState==='live'&&!!track.enabled&&!track.muted;
 }
 inputReady(){
  return this._trackReady()&&this.packetGeneration===this.captureId&&now()-this.lastPacket<1000;
 }
 async unlock(){
  if(globalThis.navigator?.audioSession)try{navigator.audioSession.type='play-and-record'}catch{}
  if(!this.ctx||this.ctx.state==='closed'){
   const Context=window.AudioContext||window.webkitAudioContext;
   if(!Context)throw Error('Web Audio is not available');
   const c=this.ctx=new Context();
   this.outAnalyser=c.createAnalyser();
   this.outAnalyser.fftSize=1024;this.outAnalyser.smoothingTimeConstant=.65;
   this.outAnalyser.connect(c.destination);
   c.onstatechange=()=>{
    if(c!==this.ctx||(!this.recording&&!this.playing))return;
    if(c.state==='running'){this._awaitInput();this._health('resumed','context running')}
    else if(c.state==='interrupted'||c.state==='suspended'||c.state==='closed'){
     this._flushInput();this._health('interrupted','Audio context '+c.state);
    }
   };
  }
  if(this.ctx.state!=='running'){
   let timer;
   try{
    await Promise.race([this.ctx.resume(),new Promise((_,reject)=>{
     timer=setTimeout(()=>reject(Error('Audio resume timed out. Resume with a tap.')),2200);
    })]);
   }finally{clearTimeout(timer)}
   if(this.ctx.state!=='running')throw Error('Audio interrupted. Resume with a tap.');
  }
  if(!this.raf)this.loop();
  return this.ctx;
 }
 async openMic(){
  const epoch=this.micEpoch;
  await this.unlock();
  if(epoch!==this.micEpoch)throw Error('Microphone start cancelled');
  if(this.stream?.getAudioTracks().some(t=>t.readyState==='live'))return;
  if(this.micOpening)return this.micOpening;
  const pending=this.openMicInternal(epoch);
  this.micOpening=pending;
  try{return await pending}finally{if(this.micOpening===pending)this.micOpening=null}
 }
 async openMicInternal(epoch){
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Microphone access requires a secure browser context.');
  this.onState('Requesting microphone permission…');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,
   noiseSuppression:true,autoGainControl:true,channelCount:1},video:false});
  if(epoch!==this.micEpoch){for(const t of stream.getTracks())t.stop();throw Error('Microphone start cancelled')}
  this.stream=stream;this.permission='granted';
  for(const t of stream.getAudioTracks()){
   t.enabled=!this.micMuted;
   t.onended=()=>{
    if(this.stream!==stream)return;
    this.permission='ended';
    if(this.recording&&!this.micMuted)void this.recover('track ended');
    else if(this.testing)this._health('failed','Test microphone disconnected');
   };
   t.onmute=()=>{
    if(this.stream!==stream||this.micMuted)return;
    this._flushInput();this._health('interrupted','Microphone source muted');
   };
   t.onunmute=()=>{
    if(this.stream!==stream||this.micMuted)return;
    this._flushInput();this._health('resumed','Microphone source returned');
   };
   const settings=t.getSettings?.()||{};
   this._health('settings','Microphone opened',{settings:Object.fromEntries(
    ['channelCount','sampleRate','echoCancellation','noiseSuppression','autoGainControl','latency']
      .map(k=>[k,settings[k]??null])),contextRate:this.ctx.sampleRate});
  }
  this.mic=this.ctx.createMediaStreamSource(stream);this.micAnalyser=this.ctx.createAnalyser();
  this.micAnalyser.fftSize=1024;this.micAnalyser.smoothingTimeConstant=.55;
  this.mic.connect(this.micAnalyser);
  this.onState('Microphone connected');
 }
 _resetPipeline(){
  this.nextFrame=null;this.carry=new Float32Array();
  this.converter=[48000,44100].includes(this.ctx?.sampleRate)?new Rate16(this.ctx.sampleRate):null;
 }
 _flushInput(){
  this._awaitInput();
  this.duplex?.setMuted(true);this.duplex?.setMuted(this.micMuted);
  this.frames=[];this._resetPipeline();this.inputEpoch++;
  this.processor?.port?.postMessage?.({epoch:this.inputEpoch});
 }
 async start({test=false,record=true,duplex=false,repair=false}={}){
  this.stop(false,true);
  if(!repair)this.repairCount=0;
  this.testing=test;this.frames=[];this.gate=new SilenceGate();
  const id=++this.captureId;
  this.onState('Connecting microphone…');
  try{
   await this.openMic();
   if(id!==this.captureId||test||!record)return;
   this.recording=true;
   if(duplex){
    this.duplex=new DuplexGate({rate:16000,onBarge:this.onBarge,onRecord:this.onRecord,
     onStart:this.onSegmentStart,onAudio:this.onSegmentAudio,onCancel:this.onSegmentCancel,
     classify:this.classifySpeech,endpoint:this.endpoint,onHealth:this.onHealth});
    this.duplex.setPhase(this.phase);this.duplex.setMuted(this.micMuted);
   }
   const c=this.ctx,source=this.mic;
   this._resetPipeline();this.inputEpoch=0;
   try{
    await c.audioWorklet.addModule('./capture-worklet.js');
    if(id!==this.captureId)return;
    const node=this.processor=new AudioWorkletNode(c,'emily-capture',
     {numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
    node.port.onmessage=e=>this.frame(e.data,id);
    node.onprocessorerror=()=>{if(id===this.captureId&&!this.micMuted)void this.recover('processor error')};
    if(this.inputEpoch)node.port.postMessage({epoch:this.inputEpoch});
   }catch{
    if(id!==this.captureId)return;
    this.processor=c.createScriptProcessor(2048,1,1);
    this.processor.onaudioprocess=e=>this.frame(new Float32Array(e.inputBuffer.getChannelData(0)),id);
   }
   this.muted=c.createGain();this.muted.gain.value=0;
   source.connect(this.processor);this.processor.connect(this.muted);this.muted.connect(c.destination);
   this._awaitInput();
   this.watch=setInterval(()=>this._check(id),250);
   this.watch.unref?.();
   this._health('processor',this.processor.port?'worklet':'script-processor');
   this.onState(this.micMuted?'Microphone muted.':'Waiting for microphone audio…');
  }catch(e){
   if(id!==this.captureId)return;
   this.permission=e.name||'error';this.stop(false);throw e;
  }
 }
 _check(id){
  if(id!==this.captureId||!this.recording||this.micMuted||this.repairing||globalThis.document?.hidden)return;
  const t=this.stream?.getAudioTracks()[0];
  if(!t||t.readyState==='ended'){void this.recover('track ended');return}
  if(this.inputReady()||now()-this.lastPacket<1000)return;
  // Source mute may have begun while the user was intentionally muted.
  // Never toggle enabled here. Leave unavailable sources for explicit resume.
  if(!this.inputWarning){
   this.packetGeneration=null;
   this.inputWarning=true;
   const reason=t.muted?'Microphone source muted':!t.enabled?'Microphone disabled':
    this.ctx?.state!=='running'?'Audio context interrupted':'No microphone frames';
   this._health('interrupted',reason);
  }
  if(id===this.captureId&&this._trackReady())void this.recover('No microphone frames');
 }
 async recover(reason='manual'){
  if(this.repairing)return this.repairing;
  if(this.micMuted||!this.recording)return false;
  if(reason!=='manual'&&this.repairCount>=1){
   this.stop(false);this._health('failed',reason);return false;
  }
  this.repairCount++;
  const duplex=!!this.duplex;
  this._health('repairing',reason);
  if(!this.recording||this.micMuted)return false;
  if(reason==='track ended')this.closeMic();
  const p=this.start({record:true,duplex,repair:true});
  const generation=this.captureId;
  this.repairing=p;
  try{
   await p;
   if(generation!==this.captureId||!this.recording)return false;
   this._health('recovered',reason);return true;
  }catch(e){
   if(!this.recording)this._health('failed',e.message);
   return false;
  }finally{if(this.repairing===p)this.repairing=null}
 }
 frame(packet,id){
  const data=packet?.samples||packet;
  if(id!==this.captureId||!this.recording||!data?.length||this.micMuted||
   (packet.epoch!=null&&packet.epoch!==this.inputEpoch))return;
  if(!this._trackReady())return;
  const f=data instanceof Float32Array?data:new Float32Array(data);
  const rate=this.ctx.sampleRate;
  // Ignore audio that was captured before a foreground delivery stall.
  if(Number.isFinite(packet.frame)&&this.ctx.currentTime-(packet.frame+f.length)/rate>=1)return;
  const firstPacket=this.packetGeneration!==id;
  this.packetGeneration=id;this.inputWarning=false;
  const at=this.lastPacket=now();
  if(!this.healthySince)this.healthySince=at;
  if(at-this.healthySince>5000)this.repairCount=0;
  const first=packet.frame;
  if(Number.isFinite(first)&&this.nextFrame!=null&&first!==this.nextFrame){
   // A short worklet scheduling gap is not a new conversation or silence.
   // Preserve the live ASR segment; only reset after a genuine long break.
   const missing=first-this.nextFrame;
   if(missing<0)return;
   if(missing>rate*.5){
    this._health('gap','Microphone audio gap exceeded 500 ms');
    this.duplex?.setMuted(true);this.duplex?.setMuted(false);this._resetPipeline();
   }
  }
  this.nextFrame=Number.isFinite(first)?first+f.length:null;
  this.onFrame({generation:id,samples:f.length,at,frame:first,first:firstPacket});
  if(id!==this.captureId||!this.inputReady())return;
  if(firstPacket)this._health('input-ready','Microphone audio received');
  if(id!==this.captureId||!this.inputReady())return;
  if(!this.duplex){
   this.frames.push(f.slice());
   if(this.gate.push(rms(f),f.length/rate*1000)){
    const captured=this.stop(true,true);
    this.onRecord(captured||{samples:new Float32Array(),heard:false});
   }
   return;
  }
  const pcm=this.converter?this.converter.push(f):resample16k(f,rate);
  const a=this.carry.length?join([this.carry,pcm]):pcm;
  const contextEnd=Number.isFinite(first)?this.nextFrame/rate:this.ctx.currentTime;
  const late=Math.max(0,1000*(this.ctx.currentTime-contextEnd))||0;
  let off=0;
  for(;off+320<=a.length;off+=320){
   const frame=a.subarray(off,off+320),tail=(a.length-off-320)/16000;
   const echo=this.reference?.check(frame,contextEnd-tail)||false;
   this.duplex.push(frame,this.outLevel,{at:at-late-tail*1000,echo});
   if(id!==this.captureId||this.micMuted)return;
  }
  this.carry=a.slice(off);
 }
 setPhase(phase){this.phase=phase;this.duplex?.setPhase(phase)}
 setMicMuted(value){
  this.micMuted=!!value;
  this._flushInput();
  for(const t of this.stream?.getAudioTracks()||[])t.enabled=!value;
 }
 stop(returnAudio=false,keepMic=false){
  this.captureId++;this.repairing=null;clearInterval(this.watch);this.watch=null;
  if(this.duplex?.capturing)this.onSegmentCancel(this.duplex.id);
  this.duplex=null;const was=this.recording;this.recording=false;this.testing=false;
  const processor=this.processor;this.processor=null;
  if(processor){
   processor.onprocessorerror=null;
   if(processor.port){processor.port.onmessage=null;processor.port.close?.()}
   else processor.onaudioprocess=null;
   try{processor.disconnect();this.mic?.disconnect(processor)}catch{}
  }
  if(this.muted){try{this.muted.disconnect()}catch{}this.muted=null}
  let ret=null;
  if(returnAudio&&was&&this.frames.length){
   const all=join(this.frames);
   ret={samples:resample16k(all,this.ctx.sampleRate),heard:this.gate?.heard||rms(all)>.006};
  }
  this.frames=[];this.carry=null;this.converter=null;
  if(!keepMic)this.closeMic();
  return ret;
 }
 closeMic(){
  this.micEpoch++;this.micOpening=null;
  if(this.mic){try{this.mic.disconnect()}catch{}this.mic=null}
  this.micAnalyser=null;
  if(this.stream){
   for(const t of this.stream.getTracks()){t.onended=t.onmute=t.onunmute=null;t.stop()}
   this.stream=null;
  }
  this._idle();
 }
 _idle(){
  if(!this.playing&&!this.stream&&this.raf){
   globalThis.cancelAnimationFrame?.(this.raf);this.raf=0;
   this.onMeter('mic',new Float32Array(32),0);
   this.onMeter('speaker',new Float32Array(32),0);
  }
 }
 loop(){
  this.raf=requestAnimationFrame(()=>this.loop());
  for(const [kind,node] of [['mic',this.micAnalyser],['speaker',this.playing?this.outAnalyser:null]]){
   if(!node){if(kind==='speaker')this.outLevel=0;this.onMeter(kind,new Float32Array(32),0);continue}
   const f=new Uint8Array(node.frequencyBinCount),d=new Float32Array(node.fftSize);
   node.getByteFrequencyData(f);node.getFloatTimeDomainData(d);
   const level=rms(d);
   if(kind==='speaker'){
    this.outLevel=level;
    if(this.firstOutput&&level>.0001){
     const notify=this.firstOutput;this.firstOutput=null;notify({at:now(),level,generation:this.playEpoch});
    }
   }
   this.onMeter(kind,spectrumBands(f),level);
  }
 }
 duck(value=true){
  if(!this.playing||!this.playGain||this.soft===!!value)return;
  this.soft=!!value;
  const gain=this.playGain.gain,t=this.ctx.currentTime;
  if(gain.setTargetAtTime){gain.cancelScheduledValues(t);gain.setTargetAtTime(value?.45:1,t,value?.015:.03)}
  else gain.value=value?.45:1;
 }
 async play(samples,sampleRate,onEnded,rate=1,{onFirstOutput,isCurrent=()=>true}={}){
  if(!isCurrent())return false;
  this.stopSpeaker();
  const generation=this.playEpoch;
  const c=await this.unlock();
  if(generation!==this.playEpoch||!isCurrent()){this._idle();return false}
  const b=c.createBuffer(1,samples.length,sampleRate);
  b.copyToChannel(samples,0);
  const source=this.speaker=c.createBufferSource(),gain=this.playGain=c.createGain();
  try{
   // Reset analyser history so a cancelled utterance cannot register as
   // first output of the next one.
   this.outAnalyser?.disconnect();
   this.outAnalyser=c.createAnalyser();this.outAnalyser.fftSize=1024;
   this.outAnalyser.smoothingTimeConstant=.65;this.outAnalyser.connect(c.destination);
   source.buffer=b;source.playbackRate.value=rate;gain.gain.value=1;
   source.connect(gain);gain.connect(this.outAnalyser);
   this.playing=true;this.soft=false;
   this.firstOutput=info=>{
    if(generation!==this.playEpoch||!isCurrent())return;
    this.onFirstOutput(info);if(onFirstOutput!==this.onFirstOutput)onFirstOutput?.(info);
   };
   source.onended=()=>{
    if(source!==this.speaker||generation!==this.playEpoch)return;
    source.onended=null;
    try{source.disconnect();gain.disconnect()}catch{}
    this.playing=false;this.speaker=null;this.playGain=null;this.outLevel=0;
    this.reference=null;this.firstOutput=null;this._idle();
    if(isCurrent())onEnded?.();
   };
   this.reference=new EchoProbe(samples,sampleRate,rate,c.currentTime);
   source.start();return true;
  }catch(e){this.stopSpeaker();throw e}
 }
 stopSpeaker({fade=false}={}){
  // Invalidate pending unlocks immediately. The retiring source owns its
  // gain and cleanup only, never the next turn or its completion callback.
  ++this.playEpoch;
  this.stopRetiring?.();
  const old=this.speaker,gain=this.playGain;
  this.speaker=null;this.firstOutput=null;this.reference=null;
  this.playGain=null;this.playing=false;this.outLevel=0;
  if(old){
   old.onended=null;
   let timer,detached=false;
   const detach=()=>{
    if(detached)return;
    detached=true;clearTimeout(timer);old.onended=null;
    if(this.stopRetiring===cut)this.stopRetiring=null;
    try{old.disconnect()}catch{}
    try{gain?.disconnect()}catch{}
   };
   const cut=()=>{
    if(detached)return;
    old.onended=null;
    try{old.stop()}catch{}
    detach();
   };
   if(fade&&this.ctx?.state==='running'&&gain?.gain?.linearRampToValueAtTime){
    try{
     const param=gain.gain,t=this.ctx.currentTime,end=t+.028,level=param.value;
     param.cancelScheduledValues(t);
     param.setValueAtTime(level,t);
     param.linearRampToValueAtTime(0,end);
     this.stopRetiring=cut;
     old.onended=detach;
     // A context interruption may prevent delivery of onended.
     timer=setTimeout(cut,100);timer.unref?.();
     old.stop(end);
    }catch{cut()}
   }else cut();
  }
  this._idle();
 }
 async playTest(){
  const rate=24000,n=rate*1.35|0,a=new Float32Array(n);
  for(let i=0;i<n;i++){
   const t=i/rate;
   a[i]=Math.sin(2*Math.PI*(220*t+220*t*t))*Math.min(1,t*20,(n-i)/rate*10)*.15*(.5+.5*Math.sin(2*Math.PI*3*t));
  }
  return this.play(a,rate);
 }
}
