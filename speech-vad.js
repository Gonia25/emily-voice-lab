import {NeuralSpeechGate} from './neural-vad.js?v=25';
// WebRTC/libfvad: 15KB local WASM, MIT/BSD license notices in vad-assets.
// Fallback uses voiced-band energy, stationarity and spectral-shape statistics.
const RATE=16000,N=320,clamp=x=>Math.max(0,Math.min(1,x));
function resample(data,rate){
 if(rate===RATE)return data;
 const scale=rate/RATE,len=Math.floor(data.length/scale),out=new Float32Array(len);
 for(let i=0;i<len;i++){let x=i*scale,y=(i+1)*scale,s=0,w=0;for(let j=Math.floor(x);j<Math.ceil(y)&&j<data.length;j++){let v=Math.min(j+1,y)-Math.max(j,x);if(v>0){s+=v*data[j];w+=v}}out[i]=w?s/w:0}return out
}
function rms(data){let e=0;for(let x of data)e+=x*x;return Math.sqrt(e/Math.max(1,data.length))}
const hann=Float32Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(N-1)));
const freq=Array.from({length:32},(_,k)=>k<6?50*(k+1):350+(k-6)*175);
const coefficients=freq.map(hz=>2*Math.cos(2*Math.PI*hz/RATE));
function spectral(frame){
 // 32 Goertzel bins, including mains hum and voice harmonics. Power ratios
 // are robust to overall volume (RMS alone cannot identify speech).
 const bands=new Float32Array(32);let total=0,max=0,lo=0,hi=0,z=0;
 for(let i=1;i<frame.length;i++)if((frame[i]>=0)!==(frame[i-1]>=0))z++;
 for(let k=0;k<32;k++){
  const hz=freq[k];
  const c=coefficients[k];let p=0,q=0;
  for(let i=0;i<frame.length;i++){let y=frame[i]*hann[i]+c*p-q;q=p;p=y}
  const en=Math.max(0,p*p+q*q-c*p*q);bands[k]=en;total+=en;max=Math.max(max,en);if(hz<=250)lo+=en;if(hz>=500&&hz<=3800)hi+=en;
 }
 const safe=Math.max(total,1e-12);for(let i=0;i<bands.length;i++)bands[i]/=safe;
 return {bands,peak:max/safe,low:lo/safe,voiceBand:hi/safe,zcr:z/(frame.length-1)}
}
let sharedWasm;
async function getWasm(){
 if(!sharedWasm){
  sharedWasm=(async()=>{const r=await fetch(new URL("./vad-assets/libfvad.wasm",import.meta.url));if(!r.ok)throw Error("VAD runtime "+r.status);return(await WebAssembly.instantiate(await r.arrayBuffer())).instance.exports})().catch(e=>{sharedWasm=null;throw e})
 }
 return sharedWasm
}
export class SpeechGate{
 constructor({wasm=null,onHealth=()=>{},neural=true}={}){
  this.onHealth=onHealth;this.handle=null;this.mode=2;this.generation=0;this.neural=neural?new NeuralSpeechGate({onHealth}):null;this.reset();
  if(wasm)this._install(wasm);
 }
 get backend(){return this.neural?.ready?'silero':this.handle?'webrtc':'dsp'}
 async prepare(){
  void this.neural?.prepare();
  const generation=this.generation;
  for(let i=0;i<2;i++){
   try{
    const lib=await getWasm();
    if(generation!==this.generation)return false;
    if(!this.handle){
     if(this.recent.some(Boolean))this.deferred=lib;
     else this._install(lib);
    }
    return !!(this.handle||this.deferred);
   }catch(e){if(i===1)this.onHealth({kind:'vad',backend:'dsp',reason:String(e.message||e)})}
  }
  return false
 }
 _release(){
  try{if(this.ptr)this.lib.free(this.ptr)}catch{}
  try{if(this.handle)this.lib.fvad_free(this.handle)}catch{}
  this.handle=null;this.ptr=0;
 }
 _configure(){
  if(this.lib.fvad_set_sample_rate(this.handle,RATE)!==0||this.lib.fvad_set_mode(this.handle,this.mode)!==0)
   throw Error('VAD configuration failed');
 }
 _install(lib){
  this.lib=lib;this.deferred=null;
  try{
   this.handle=lib.fvad_new();if(!this.handle)throw Error('Missing VAD handle');
   this._configure();this.ptr=lib.malloc(N*2);if(!this.ptr)throw Error('VAD allocation failed');
   this.recent=[];this.onHealth({kind:'vad',backend:'webrtc'});
  }catch(e){this._release();this.onHealth({kind:'vad',backend:'dsp',reason:String(e.message||e)})}
 }
 reset(){
  this.neural?.reset();
  this.floor=.003;this.tail=new Float32Array();this.prev=null;this.env=0;this.tonalMs=0;
  this.recent=[];this.patterns=[];this.repeatingMs=0;this.broadMs=0;
  if(this.deferred)this._install(this.deferred);
  if(this.handle)try{this.lib.fvad_reset?.(this.handle);this._configure()}
  catch(e){this._release();this.onHealth({kind:'vad',backend:'dsp',reason:e.message})}
  this.last={voiced:false,speechProbability:0,backend:this.backend};
 }
 close(){this.generation++;this.deferred=null;this._release();this.neural?.close();this.reset()}
 classify(data,rate=RATE,phase="listen",outLevel=0){
  if(!data?.length)return this.last;
  const a=resample(data,rate),all=new Float32Array(this.tail.length+a.length);all.set(this.tail);all.set(a,this.tail.length);
  let i=0,count=0,probability=0,voiced=false;const playing=phase==="speaker";
  for(;i+N<=all.length;i+=N){const frame=all.subarray(i,i+N),r=this._frame(frame,playing,outLevel);probability+=r.speechProbability;voiced||=r.voiced;count++}
  this.tail=all.slice(i);
  if(count)this.last={...this.last,voiced,speechProbability:probability/count,backend:this.backend};
  return this.last
 }
 push(data,rate=RATE,phase="listen",outLevel=0){return this.classify(data,rate,phase,outLevel)}
 _frame(frame,playing,outLevel){
  const level=rms(frame),s=spectral(frame),neural=this.neural?.push(frame);let flux=1;
  if(this.prev){flux=0;for(let k=0;k<s.bands.length;k++)flux+=Math.abs(s.bands[k]-this.prev[k]);flux*=.5}
  this.prev=s.bands;const envChange=Math.abs(level-this.env)/Math.max(level,this.env,.004);this.env=this.env*.8+level*.2;
  // Continuous motor hum, mains buzz and beeps have little spectral or
  // envelope change, unlike connected speech. Never veto an articulated
  // utterance based solely on a single vowel's pitch.
  // A powerful fundamental is common in speech. Reserve the tone veto
  // for similar spectra across successive frames, even at low frequencies.
  const tone=((s.low>.78&&s.zcr<.045)||s.peak>.74)&&flux<.20;
  const staticNoise=(flux<.035&&envChange<.055);
  // Digital silence must not prime a long tone veto before a short reply.
  this.tonalMs=level<.001?0:tone||staticNoise?Math.min(500,this.tonalMs+20):Math.max(0,this.tonalMs-40);
  // A fan or pulsed appliance can generate isolated VAD hits indefinitely.
  // Require sustained repetition across a lagged spectrum before vetoing.
  const prior=this.patterns.at(-10);
  let repeats=false;
  if(prior&&level>.003&&Math.abs(prior.level-level)<level*.15){
   let distance=0;
   for(let j=0;j<32;j++)distance+=Math.abs(prior.bands[j]-s.bands[j]);
   repeats=distance<.28;
  }
  this.patterns.push({bands:s.bands,level});if(this.patterns.length>10)this.patterns.shift();
  this.repeatingMs=Math.max(0,Math.min(300,this.repeatingMs+(repeats?20:-60)));
  this.broadMs=s.zcr>.35&&s.peak<.35?this.broadMs+20:0;
  let hit=0;
  if(this.handle)try{
   const mode=playing?3:2;
   if(mode!==this.mode){
    if(this.lib.fvad_set_mode(this.handle,mode)!==0)throw Error('VAD mode error');
    this.mode=mode;
   }
   const pcm=new Int16Array(this.lib.memory.buffer,this.ptr,N);
   for(let j=0;j<N;j++)pcm[j]=Math.max(-32768,Math.min(32767,Math.round(frame[j]*32768)));
   hit=this.lib.fvad_process(this.handle,this.ptr,N);
   if(hit<0)throw Error('Invalid VAD frame');
  }catch(e){this._release();this.onHealth({kind:'vad',backend:'dsp',reason:e.message})}
  if(!this.handle){
   // Still require voiced-band shape and envelope/spectral change during
   // startup, rather than treating every sound over an amplitude as speech.
   hit=s.low<.78&&s.peak<.82&&s.voiceBand>.12&&s.zcr>.012&&s.zcr<.52&&(flux>.045||envChange>.12)?1:0
  }
  const min=Math.max(playing?.008:.0045,this.floor*(playing?2.3:1.75));
  let strongTone=(tone&&(s.low>.89||this.tonalMs>=80))||this.tonalMs>=180&&flux<.23||
   s.low>.94&&flux<.16||this.repeatingMs>=100||this.broadMs>=100;
  const echoRisk=playing&&outLevel>.012&&level<Math.max(.011,outLevel*.13)&&flux<.055;
  // The neural score distinguishes actual voice from instrumental music.
  // A strong speech score also rescues vowels or quiet consonants misclassified
  // by a tonal filter. Never override known playback echo.
  let valid=hit&&level>=min&&!strongTone&&!echoRisk;
  // Initial recurrent state has no context yet; hold detection briefly
  // while raw audio still stays in the gate pre-buffer.
  if(this.neural?.awaitingInitial){valid=false;strongTone=true;}
  if(Number.isFinite(neural)){
   if(neural<.30){valid=false;strongTone=true;}
   else if(neural>=(playing?.71:.55)&&level>=Math.max(.0023,min*.50)&&!echoRisk){valid=true;strongTone=false;}
   else if(neural<.44){valid=false;}
  }
  this.recent.push(valid?1:0);if(this.recent.length>5)this.recent.shift();
  const votes=this.recent.reduce((a,b)=>a+b,0)/this.recent.length;
  let p=valid?(.58+.42*votes):(.14*votes);
  if(strongTone||echoRisk)p*=.25;
  if(Number.isFinite(neural)&&!strongTone&&!echoRisk){
   // Preserve the existing score scale/thresholds for DuplexGate.
   if(neural>=.55&&valid)p=Math.max(p,neural);
   else if(neural<.44)p=Math.min(p,.25);
  }
  if(!valid&&!playing){this.floor=Math.max(.0015,Math.min(.018,this.floor*.975+Math.min(level,.018)*.025))}
  if(this.deferred&&!this.recent.some(Boolean))this._install(this.deferred);
  this.last={strongTone,echoRisk,repeats,broad:this.broadMs>=80&&!(Number.isFinite(neural)&&neural>=.55),voiced:p>=.57,speechProbability:clamp(p),backend:this.backend,level,flux,tonalMs:this.tonalMs,neuralProbability:Number.isFinite(neural)?neural:null};
  return this.last
 }
}
