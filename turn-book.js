// The capture, segment and speaker have different lifetimes. Keep a single
// idempotent retirement path per operation, even when callbacks cross a call.
const allowed=(s)=>new Set(s.split(' '));
const events=allowed('session heartbeat state repair muted unmuted onset partial endpoint queued final fallback route model token prepare scheduled signal nativeStart outputEnd timeout terminal busy replay greeting typed cancel blocked retry');
const reasons=allowed('ok userMute end replaced silent noise echo feedback ambiguous expired noFinal noRoute noStart noEnd noSignal unavailable missingFrames interrupted error aborted overflow canceled stale permission hidden retired');
const methods=allowed('none primary browser backup script model fallback exact cache generated device diagnostic text');
const contexts=allowed('running suspended interrupted closed');
const tracks=allowed('live ended missing');
const states=allowed('listening paused speaking processing ended');
const pick=(set,s,d='unknown')=>set.has(s)?s:d;
const num=n=>Number.isSafeInteger(n)&&n>=0?Math.min(n,2147483647):0;

export class TurnBook {
  constructor({state,terminal,clock=()=>performance.now(),set=(...xs)=>setTimeout(...xs),clear=id=>clearTimeout(id)}){
    Object.assign(this,{state,terminal,clock,set,clear});
    this.session=this.sequence=this.capture=0;
    this.jobs=new Set(); this.begin();
  }
  begin(){
    this.endAll();this.session++;this.origin=this.clock();this.events=[];this.outcomes=[];
    this.counts={started:0,retired:0,fallbacks:0,timeouts:0};this.bind();
    this.mark(null,'session');
  }
  bind(){this.lastFrame=null;this.beat=-Infinity;return ++this.capture}
  pulse(capture){
    if(capture!==this.capture)return;
    this.lastFrame=this.clock();
    if(this.lastFrame-this.beat>=1000){this.beat=this.lastFrame;this.mark(null,'heartbeat')}
  }
  snapshot(){return {version:1,counts:{...this.counts},pending:[...this.jobs].map(j=>({turn:j.id,phase:j.phase,age:Math.round(this.clock()-j.started)})),events:this.events.slice(),outcomes:this.outcomes.slice()}}
  mark(j,event,via,why){
    if(j&&!this.jobs.has(j)||!events.has(event))return;
    const x=this.state(),now=this.clock();
    const e={session:this.session,turn:j?.id||0,at:Math.round(now-this.origin),event,via:pick(methods,via,'none'),why:pick(reasons,why,'ok'),
      capture:this.capture,frameAge:this.lastFrame===null?null:Math.round(now-this.lastFrame),
      context:pick(contexts,x.context),track:pick(tracks,x.track),muted:!!x.muted,userMuted:!!x.userMuted,hidden:!!x.hidden,
      queue:num(x.queue),queueBytes:num(x.queueBytes),pcmBytes:num(x.pcmBytes),generation:num(x.generation),workers:num(x.workers),
      state:pick(states,x.status),fast:!!j?.fast,rate:num(x.rate),inputLive:!!x.inputLive,asrReady:!!x.asrReady,
      vad:['silero','webrtc'].includes(x.vad)?x.vad:'dsp',runtime:['threaded','single-thread'].includes(x.runtime)?x.runtime:'other'};
    if(event==='endpoint'){
      e.trailingQuietMs=num(Math.round(j.quiet));e.voicedMs=num(Math.round(j.voicedMs));
      e.accepted=num(j.progress?.acceptedSamples);e.decoded=num(j.progress?.decodedThrough);
    }
    if(event==='timeout')this.counts.timeouts++;
    if(event==='fallback')this.counts.fallbacks++;
    if(this.events.length===256)this.events.shift();
    this.events.push(e);
  }
  start(kind,fast=false){
    const j={id:++this.sequence,session:this.session,revision:0,started:this.clock(),abort:new AbortController(),fast,phase:kind};
    this.jobs.add(j);this.counts.started++;this.mark(j,kind);return j
  }
  valid(j){return this.jobs.has(j)}
  phase(j,name,ms,why,via){
    if(!this.valid(j))return false;
    this.clear(j.timer);const version=++j.revision;j.phase=name;
    j.deadline=this.clock()+Math.max(1,ms);j.timeout=why;
    this.mark(j,name,via);
    const tick=()=>{
      if(!this.valid(j)||version!==j.revision)return;
      const wait=j.deadline-this.clock();
      if(wait>0){j.timer=this.set(tick,Math.ceil(wait));return}
      this.expire(j);
    };
    j.timer=this.set(tick,Math.max(1,ms));return true;
  }
  expire(j){
    if(this.valid(j)&&this.clock()>=j.deadline){
      this.mark(j,'timeout',undefined,j.timeout);this.finish(j,j.timeout);
    }
  }
  resume(){for(const j of [...this.jobs])this.expire(j)}
  finish(j,why='ok'){
    if(!this.jobs.delete(j))return false;
    this.clear(j.timer);j.revision++;j.abort.abort();
    const at=Math.round(this.clock()-this.origin);
    const row={session:this.session,turn:j.id,at,elapsed:Math.round(this.clock()-j.started),phase:j.phase,why:pick(reasons,why,'error')};
    this.counts.retired++;
    try{this.terminal(j,row.why)}finally{
      row.state=pick(states,this.state().status);
      if(this.outcomes.length===32)this.outcomes.shift();
      this.outcomes.push(row);
      this.mark(null,'terminal',undefined,row.why);this.events.at(-1).turn=j.id;
    }
    return true;
  }
  endAll(reason='end'){for(const j of [...this.jobs])this.finish(j,reason)}
}

// A rejected promise, a clock deadline and a user cancellation all release the wait.
export function bounded(task,ms,signal){
  return new Promise((resolve,reject)=>{
    let done=false;
    const settle=(fn,v)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);fn(v)};
    const abort=()=>settle(reject,new DOMException('Operation stopped','AbortError'));
    const timer=setTimeout(()=>settle(reject,new Error('Budget exceeded')),Math.max(0,ms));
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    Promise.resolve(task).then(v=>settle(resolve,v),e=>settle(reject,e));
  });
}
