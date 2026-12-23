// Optional browser speech service. No provider microphone audio is sent
// unless the caller explicitly selects it. Local ASR stays available.
export class BrowserSpeech {
 constructor({onPartial=()=>{},onState=()=>{},factory=()=>new (globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition)()}={}){
  Object.assign(this,{onPartial,onState,factory});this.sessions=new Map();this.current=null;this.running=false;this.allowed=false;this.revision=0;
 }
 static supported(){return !!(globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition)}
 setAllowed(v){this.allowed=!!v;if(!this.allowed)this.stop()}
 start(){
  if(!this.allowed||this.running)return false;
  let r;try{r=this.factory()}catch{return false}
  const rev=++this.revision;this.rec=r;this.running=true;this.listening=false;
  r.lang='en-US';r.continuous=true;r.interimResults=true;r.maxAlternatives=3;
  r.onstart=()=>{if(rev===this.revision){this.listening=true;this.onState('Browser speech ready')}};
  r.onresult=e=>{
   if(rev!==this.revision||!this.running)return;
   const s=this.sessions.get(this.current);if(!s)return;
   for(let i=e.resultIndex??0;i<e.results.length;i++){
    const row=e.results[i];const a=row?.[0];if(!a?.transcript?.trim())continue;
    // Ignore finals that belonged to a preceding real microphone segment.
    if(i<s.firstIndex)continue;
    s.parts.set(i,{text:a.transcript.trim(),final:!!row.isFinal,confidence:Number(a.confidence)||0});
   }
   this.lastIndex=e.results.length;
   const parts=[...s.parts.values()];const text=parts.map(p=>p.text).join(' ').trim();
   if(text)this.onPartial(text,{id:s.id,backend:'browser',final:parts.every(p=>p.final)});
   if(s.ended&&parts.length&&parts.every(p=>p.final))this.resolve(s,this.completeText(s));
  };
  r.onerror=e=>{if(rev!==this.revision)return;const error=e.error||'unavailable';if(['not-allowed','service-not-allowed','audio-capture','network'].includes(error)){this.stop();this.onState('Browser speech unavailable · using local')}};
  r.onend=()=>{if(rev!==this.revision)return;const s=this.sessions.get(this.current);if(s){const text=[...s.parts.values()].filter(p=>p.final).map(p=>p.text).join(' ');if(s.ended)this.resolve(s,this.completeText(s));else {s.parts.clear();if(text)s.parts.set(-1,{text,final:true});s.firstIndex=0}}this.lastIndex=0;this.running=false;this.listening=false;this.rec=null;if(this.allowed&&this.restart){setTimeout(()=>{if(this.allowed&&this.restart&&!this.running)this.start()},180)}};
  try{r.start();this.restart=true;this.lastIndex=0;return true}catch{this.running=false;this.rec=null;this.onState('Browser speech unavailable · using local');return false}
 }
 begin(id){if(!this.running)return false;const prev=this.sessions.get(this.current);if(prev?.ended)this.resolve(prev,this.completeText(prev));const s={id,firstIndex:this.lastIndex||0,parts:new Map(),ended:false};this.sessions.set(id,s);this.current=id;return true}
 finish(id,ms=1400){
  const s=this.sessions.get(id);if(!s)return Promise.resolve('');
  s.ended=true;
  const parts=[...s.parts.values()];if(parts.length&&parts.every(p=>p.final)){const text=this.completeText(s);this.sessions.delete(id);if(this.current===id)this.current=null;return Promise.resolve(text)}
  return new Promise(resolve=>{s.resolve=resolve;s.timer=setTimeout(()=>this.resolve(s,this.completeText(s)),ms)});
 }
 completeText(s){
  const parts=[...s.parts.values()];if(!parts.length||parts.some(p=>!p.final))return '';
  const scores=parts.map(p=>p.confidence).filter(n=>n>0&&n<=1);
  if(scores.length&&scores.reduce((a,b)=>a+b,0)/scores.length<.55)return '';
  return parts.map(p=>p.text).join(' ').trim();
 }
 resolve(s,text=''){clearTimeout(s.timer);this.sessions.delete(s.id);if(this.current===s.id)this.current=null;s.resolve?.(text.trim())}
 cancel(id){const s=this.sessions.get(id);if(s)this.resolve(s,'')}
 stop(){this.restart=false;this.running=false;this.listening=false;this.revision++;try{this.rec?.abort()}catch{}this.rec=null;for(const s of this.sessions.values())this.resolve(s,'');this.sessions.clear();this.current=null;}
}
