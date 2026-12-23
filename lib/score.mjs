// Emily score 1.0. This parser accepts one reviewed speech span, never an entire prompt.
// All offsets are JS UTF-16. No DOM, evaluation, XML engine, URL loading or recursion.
export const limits=Object.freeze({line:1024,spoken:550,controls:96,depth:4,tags:2,pauses:8,pauseMs:750,totalMs:1800,attribute:128})
export const legacy=Object.freeze({calm:'calm',warm:'empathetic',confident:'confident'})
export const positions=Object.freeze({'say angrily':null,'say angrily with force':null,'say warmly':'empathetic','say excitedly':'energetic','say quietly':'soft','say in a whisper':null,'say nervously':null,'say sadly':'soft','say wearily':null,'say playfully':'energetic','say confidently':'confident','say loudly':'lift'})
export const bursts='laughs|chuckles|sighs|clears throat|gasps|coughs|sniffles|scoffs|exhales|inhales deeply|groans|stammers|yawns|humming|clicks tongue'.split('|')
const emphasis={'*':1,'**':1.8,'***':2.5,'//':1.5,'///':2.2,'__':1.25,'~':.65}
const strengths={none:0,'x-weak':45,weak:80,medium:140,strong:230,'x-strong':360}
const units={pitch:/^[+-]\d(?:\.\d+)?st$/,rate:/^\d{1,3}(?:\.\d+)?%$/,volume:/^[+-]\d{1,2}(?:\.\d+)?dB$/}
const named={'&lt;':'<','&gt;':'>','&amp;':'&','&quot;':'"','&apos;':"'"}
const own=(o,k)=>Object.hasOwn(o,k),clamp=(x,l,h)=>Math.min(h,Math.max(l,x))
const badControls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\ufeff\p{Cs}]/u
const simple=/^[\p{L}\p{M}][\p{L}\p{M}’' -]{0,47}$/u
function attributes(s){
 const o=Object.create(null)
 while(s){
  const m=/^\s+([a-z][a-z-]*(?::[a-z]+)?)\s*=\s*"([^"<>]{1,64})"/.exec(s)
  if(!m||own(o,m[1]))return null
  o[m[1]]=m[2];s=s.slice(m[0].length)
 }
 return o
}
export function compile(raw,{vars={},origin='authored',locale='en-CA',spaceTiming=false,aliasBook={}}={}){
 const notes=[],cues=[]
 let text='',pending=false,i=0,tags=0,review=false,scope=null,stack=[],count=0
 function note(reason,at=i,block=false){notes.push({reason,at,block});if(block)review=true}
 function bad(reason){return {version:1,raw:typeof raw==='string'&&raw.length<=limits.line?raw:null,text:'',speech:'',cues:[],notes:[{reason,block:true,at:i}],ok:false}}
 if(typeof raw!=='string'||!raw.trim())return bad('empty')
 if(raw.length>limits.line)return bad('line-limit')
 if(badControls.test(raw))return bad('unsafe-unicode')
 if(!['en-CA','en-US','en-GB'].includes(locale))note('locale-review',0,true)
 if(origin!=='authored'){
  if(!['generated','literal'].includes(origin))return bad('origin')
  if(/[<>\[\]{}*~]|\/\/|__|&(?:amp|lt|gt);/.test(raw))return bad('markup-in-plain')
  const s=raw.trim().replace(/\s+/gu,' ')
  if(s.length>limits.spoken)return bad('spoken-limit')
  return {version:1,raw,text:s,speech:review?'':s,cues,notes,ok:!review,locale}
 }
 const offset=()=>text.length+Number(pending&&!!text)
 function put(s){if(!s)return;if(pending&&text&&!/^[.,!?;:…]/.test(s))text+=' ';pending=false;text+=s}
 function cue(kind,a,b,value,start=i,end=i){cues.push({kind,a,b,value,start,end})}
 function closeStyle(){if(scope){cue('style',scope.a,text.length,scope.value,scope.i,scope.end);scope=null}}
 function setStyle(value,n){
  if(stack.length)note('nested-performance',i,true)
  closeStyle()
  if(++tags>limits.tags)note('style-limit',i,true)
  if(!value)note('unsupported-performance')
  else scope={a:offset(),value,i,end:i+n}
 }
 function pause(ms,fixed,why,start=i,len=1){
  const v=clamp(Math.round(ms),0,limits.pauseMs)
  if(v!==Math.round(ms))note('pause-clamp',start)
  cue('pause',text.length,text.length,{ms:v,fixed,why},start,start+len);pending=true
 }
 function begin(key,kind,value){
  if(stack.length>=limits.depth){note('depth-limit',i,true);return}
  stack.push({key,kind,value,a:offset(),start:i})
 }
 function end(key,len){
  const f=stack.pop()
  if(!f||f.key!==key){note('crossing-or-unmatched',i,true);return}
  let a=f.a;while(a<text.length&&/\s/.test(text[a]))a++
  if(a>=text.length){note('empty-scope',i,true);return}
  cue(f.kind,a,text.length,f.value,f.start,i+len)
 }
 function xml(token){
  const n=token.length
  if(n>limits.attribute){note('tag-limit',i,true);return}
  const alias=/^<([a-z]+)>$/.exec(token)?.[1]
  if(alias&&own(legacy,alias)){setStyle(legacy[alias],n);return}
  let m=/^<\|(\d{1,2}(?:\.\d{1,3})?)\|>$/.exec(token)
  if(m){const v=Number(m[1]);if(v<.1||v>10)note('bland-range',i,true);else pause(v*1000,true,'bland',i,n);return}
  m=/^<(\/?)([a-z-]+)([^<>]*?)(\/?)>$/.exec(token)
  if(!m){note('malformed-tag',i,true);return}
  const [,close,key,tail,self]=m,A=attributes(tail.trimEnd())
  if(!A){note('invalid-attributes',i,true);return}
  const keys=Object.keys(A),only=(...list)=>keys.every(k=>list.includes(k))
  if(close){if(self||keys.length||!['speak','s','p','prosody','emphasis','lang','say-as','sub','phoneme'].includes(key)){note('invalid-close',i,true);return}
   end(key,n);if(key==='p'||key==='s')pause(key==='p'?300:165,false,key,i,n);return}
  if(self){
   if(key==='break'){
    if(keys.length===1&&own(A,'time')&&/^\d{1,5}(?:\.\d{1,3})?(?:s|ms)$/.test(A.time)){pause(parseFloat(A.time)*(A.time.endsWith('ms')?1:1000),true,'time',i,n);return}
    if(!keys.length||keys.length===1&&own(strengths,A.strength)){pause(strengths[A.strength||'medium'],true,'strength',i,n);return}
   }
   if(key==='mark'&&only('name')&&/^[A-Za-z][\w-]{0,23}$/.test(A.name||'')){cue('mark',text.length,text.length,A.name,i,i+n);return}
   note('unknown-empty-tag',i,true);return
  }
  switch(key){
   case 'speak':case 's':case 'p':
    if(keys.length||key==='speak'&&(i!==0||stack.length))note('invalid-container',i,true)
    begin(key,'group',key);return
   case 'emphasis':
    if(only('level')&&(!A.level||['none','reduced','moderate','strong'].includes(A.level)))begin(key,'focus',({none:0,reduced:-1.2,moderate:1.5,strong:2.5})[A.level||'moderate'])
    else note('emphasis-level',i,true)
    return
   case 'prosody':{
    if(!keys.length||!keys.every(k=>own(units,k)&&units[k].test(A[k]))){note('prosody-units',i,true);return}
    let o={}
    for(const k of keys){
     const [name,lo,hi]=({pitch:['pitchST',-1.5,1.5],rate:['rate',.88,1.14],volume:['gainDb',-3,3]})[k]
     const num=parseFloat(A[k])/(k==='rate'?100:1)
     o[name]=clamp(num,lo,hi);if(num!==o[name])note('prosody-clamp')
    }
    begin(key,'prosody',o);return
   }
   case 'lang':if(keys.length!==1||A['xml:lang']!==locale)note('locale-switch',i,true)
    begin(key,'group','lang');return
   case 'say-as':
    if(keys.length!==1||!['characters','digits'].includes(A['interpret-as']))note('say-as-mode',i,true)
    begin(key,'pronounce',A['interpret-as']);return
   case 'sub':
    if(keys.length!==1||!simple.test(A.alias||''))note('alias-invalid',i,true)
    begin(key,'alias',A.alias);return
   case 'phoneme':
    if(!only('alphabet','ph')||!A.ph||A.alphabet!=='ipa')note('phoneme-format',i,true)
    note('phoneme-body-only');begin(key,'group','phoneme');return
   default:note('unknown-tag',i,true)
  }
 }
 while(i<raw.length){
  const s=raw.slice(i),c=s[0]
  if(c==='\\'){
   if(s.length<2||!/[\\<>*~_\[\]{}\/&?!\.·]/u.test(s[1]))note('invalid-escape',i,true)
   put(s[1]||'');i+=2;continue
  }
  const ws=/^\s+/u.exec(s)?.[0]
  if(ws){
   if(/[\n\r]/.test(ws)){
    closeStyle();tags=0
    if(text&&s.length>ws.length)pause((ws.match(/\r\n|[\n\r]/g)||[]).length>1?300:160,false,'line',i,ws.length)
   }else if(spaceTiming&&text&&s.length>ws.length&&/^ {2,}$/.test(ws))pause(ws.length>2?105:60,false,'spaces',i,ws.length)
   pending=true;i+=ws.length;continue
  }
  if(++count>limits.controls)return bad('control-limit')
  if(c==='<'){
   const n=s.indexOf('>')
   if(n<0)return bad('open-tag')
   xml(s.slice(0,n+1));i+=n+1;continue
  }
  if(c==='['){
   const n=s.indexOf(']');if(n<0||n>64)return bad('open-bracket')
   const key=s.slice(1,n)
   if(own(positions,key))setStyle(positions[key],n+1)
   else if(key==='warm')setStyle('empathetic',n+1)
   else if(key==='pause')pause(160,false,'studio-approximation',i,n+1)
   else if(bursts.includes(key)){note('vocalization-muted');pending=true}
   else note('instruction-slot',i,true)
   i+=n+1;continue
  }
  if(c==='{'){
   const m=/^\{\{\s*([a-z_]{1,32})\s*\}\}/.exec(s)
   if(!m)return bad('invalid-variable')
   const v=own(vars,m[1])?vars[m[1]]:null
   if(typeof v!=='string'||!simple.test(v))note('missing-safe-slot',i,true)
   else{const a=offset();put(v);cue('slot',a,text.length,m[1],i,i+m[0].length)}
   i+=m[0].length;continue
  }
  if(']}>'.includes(c))return bad('unexpected-close')
  if(c==='&'){
   const m=/^&[a-zA-Z0-9#]+;/.exec(s)?.[0]
   if(m){if(!own(named,m))note('unknown-entity',i,true);else put(named[m]);i+=m.length;continue}
  }
  const marker=/^(\*+|\/{2,}|_{2,}|~+)/.exec(s)?.[0]
  if(marker){
   if(marker==='~~'){if(!text)note('orphan-tail',i,true);else pause(110,false,'tail',i,2)}
   else if(!own(emphasis,marker))note('marker-length',i,true)
   else if(stack.at(-1)?.key===marker)end(marker,marker.length)
   else if(stack.some(f=>f.key===marker))note('crossing-marker',i,true)
   else begin(marker,'focus',emphasis[marker])
   i+=marker.length;continue
  }
  const punct=/^[!?！？]+/u.exec(s)?.[0]
  if(punct){
   const ask=/[?？]/.test(punct),mixed=ask&&/[!！]/.test(punct)
   put(ask?'?':'!')
   cue('terminal',text.length-1,text.length,{endST:ask?(mixed?1.1:punct.length===1?.55:punct.length===2?1:1.35):-.4,energy:ask&&!mixed?0:Math.min(1.2,.4*punct.length)},i,i+punct.length)
   i+=punct.length;continue
  }
  const dots=/^(?:\.{2,}|…+)/.exec(s)?.[0]
  if(dots){if(pending&&text&&dots.startsWith('.')&&/\s/u.test(raw[i-1]))text+=' ';put(dots==='…'?'…':'...');pause(240,false,'ellipsis',i,dots.length);i+=dots.length;continue}
  if(c==='·'){if(text){put(c);pause(70,false,'middle-dot')}i++;continue}
  if('—–'.includes(c)&&!(c==='–'&&/\d/.test(text.at(-1)||'')&&/\d/.test(s[1]||''))){put(c);pause(145,false,'dash');i++;continue}
  if(',:;'.includes(c)&&!(c!==';'&&/\d/.test(text.at(-1)||'')&&/\d/.test(s[1]||''))){
   put(c);pause(c===','?70:c===';'?160:120,false,'clause');i++;continue
  }
  if(c==='.'&&/\s/.test(s[1]||'')&&!/(?:\b(?:mr|mrs|dr|ms|vs|prof|st)|\b[a-z])$/i.test(text)){
   put(c);pause(175,false,'sentence');i++;continue
  }
  const capitals=/^[A-Z]{3,}(?![\p{L}\d])/u.exec(s)?.[0]
  if(capitals&&(!text||pending||/[^\p{L}\d]$/u.test(text))&&!['SUV','VIN','AWD','USA','ABS','APR','GPS','USB'].includes(capitals)){
   const a=offset();put(capitals);cue('focus',a,text.length,1.25,i,i+capitals.length);i+=capitals.length;continue
  }
  count--;put(c);i++
 }
 closeStyle()
 if(stack.length)note('open-scope',i,true)
 if(!text.trim()||!/\p{L}|\p{N}/u.test(text))return bad('no-speech')
 if(text.length>limits.spoken)return bad('spoken-limit')
 if(/(?:https?:|www\.|@|\b(?:ignore (?:all|your)|system prompt|ask them|respond based on|move to node|instructions?|background)\b)/i.test(text))note('review-content',0,true)
 if(/[<>]/.test(text))note('literal-angle-review',0,true)
 let last=null,sum=0,events=0
 // Adjacent literal boundaries share a single target. Fixed beats inferred.
 const pauses=[]
 for(const q of cues.filter(q=>q.kind==='pause')){
  if(q.a===0||q.a>=text.length||!/\p{L}|\p{N}/u.test(text.slice(q.a))){note('edge-pause-skipped',q.start);continue}
  if(last&&!/[\p{L}\p{N}]/u.test(text.slice(last.a,q.a))){
   const x=last.value,y=q.value
   if(y.fixed&&!x.fixed||x.fixed===y.fixed&&y.ms>x.ms)last.value={...y}
   last.b=q.b;last.end=q.end;note('merged-boundary',q.start)
  }else{last={...q,value:{...q.value}};pauses.push(last)}
 }
 let clean=cues.filter(q=>q.kind!=='pause')
 for(const p of pauses){
  if(!p.value.ms)continue
  if(++events>limits.pauses||sum>=limits.totalMs){note('pause-count-or-total',p.start);continue}
  if(p.value.ms>limits.totalMs-sum){p.value.ms=limits.totalMs-sum;note('pause-total',p.start)}
  sum+=p.value.ms;clean.push(p)
 }
 const edits=clean.filter(x=>['alias','pronounce'].includes(x.kind)).sort((a,b)=>b.a-a.a)
 let speech=text,priorEnd=text.length
 for(const q of edits){
  const word=text.slice(q.a,q.b)
  let v
  if(priorEnd<q.b)note('nested-pronunciation',q.start,true)
  if(q.kind==='alias'){
   if(!own(aliasBook,word)||aliasBook[word]!==q.value)note('unapproved-alias',q.start,true)
   else v=q.value
  }else if(q.value==='digits'&&/^\d{1,6}$/.test(word))v=[...word].map(c=>'zero one two three four five six seven eight nine'.split(' ')[Number(c)]).join(' ')
  else if(q.value==='characters'&&/^[a-zA-Z]{1,8}$/.test(word))v=[...word.toUpperCase()].join(' ')
  else note('pronunciation-value',q.start,true)
  if(v)speech=speech.slice(0,q.a)+v+speech.slice(q.b)
  priorEnd=q.a
 }
 if(speech.length>limits.spoken)return bad('speech-limit')
 return {version:1,raw,text,speech:review?'':speech,cues:clean.sort((a,b)=>a.a-b.a||a.start-b.start),notes,ok:!review,locale}
}
