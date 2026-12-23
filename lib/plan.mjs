import {styles,styleKey}from'./tone.mjs'
const map={calm:[.975,-.10,-.25,-.25],empathetic:[.974,.12,-.25,-.28],confident:[.99,-.20,-.50,.28],energetic:[1.04,.52,.35,.6],soft:[.96,-.36,-.40,-1.4],lift:[1,0,0,.75]}
const own=(o,k)=>Object.hasOwn(o,k)
const eq=s=>s.normalize('NFC').trim().replace(/\s+/g,' ')
export function optionsFor(score,{preset='original',interpret=false,take=null,timing=null,protectedTurn=false,distress=false,mode='pcm'}={}){
 if(!score?.ok||!score.speech)return {play:false,why:['review-required']}
 let id=protectedTurn?'original':distress?'soft':styleKey(preset)
 const ops={preset:id,emphasis:[],pauses:[]},why=score.notes.map(x=>x.reason),profile=styles[id].tuning
 const noOp={play:true,ops,why,text:score.speech,exact:false}
 if(take&&eq(take.text)!==eq(score.speech))return {play:false,why:['wrong-take']}
 if(protectedTurn||!interpret)return noOp
 const aligned=!!(mode==='pcm'&&take&&timing&&take.sha256===timing.sha&&take.begin===timing.begin&&take.end===timing.end&&timing.cer<=.12&&score.speech===score.text&&score.text===take.text)
 const whole=q=>!/\p{L}|\p{N}/u.test(score.text.slice(0,q.a)+score.text.slice(q.b))
 function focus(q,db){
  if(!db)return
  if(!aligned){why.push('focus-needs-timing');return}
  const ws=timing.words.filter(w=>w.a>=q.a&&w.b<=q.b)
  if(!ws.length||ws.some(w=>w.q<.55)){why.push('focus-confidence');return}
  if(ops.emphasis.length>=8){why.push('focus-count');return}
  ops.emphasis.push({startMs:ws[0].start,endMs:ws.at(-1).end,gainDb:db})
 }
 const gaps=[]
 let picked=null
 for(const q of score.cues){
  switch(q.kind){
   case 'style':{
    if(!whole(q)){why.push('split-style-needs-chunks');break}
    if(!own(map,q.value))break
    const [r,p,e,g]=map[q.value]
    ops.rate=r;ops.pitchST=p;ops.endST=profile[2]+e;ops.gainDb=g;break
   }
   case 'terminal':
    if(!/\p{L}|\p{N}/u.test(score.text.slice(q.b)))picked=q.value
    else why.push('internal-contour-needs-chunks')
    break
   case 'focus':focus(q,q.value);break
   case 'pause':{
    if(!aligned){why.push('pause-needs-timing');break}
    const n=timing.words.findLastIndex(w=>w.b<=q.a),w=timing.words[n],next=timing.words[n+1]
    if(!w?.cut||!next||Math.min(w.q,next.q)<.5||next.a<q.b){why.push('no-safe-trough');break}
    // Explicit durations are bounded extra silence. Natural punctuation is a
    // target interval. Do not double a pause already in the recording.
    gaps.push({q,w})
    break
   }
  }
 }
 // Relative markup is inside the requested preset. The terminal override
 // wins over the style default. Scoped rate and pitch need a new render.
 if(picked){ops.endST=picked.endST;ops.gainDb=(ops.gainDb||0)+picked.energy}
 for(const q of score.cues.filter(x=>x.kind==='prosody')){
  if(whole(q)){for(const [k,v]of Object.entries(q.value))ops[k]=v}
  else{if(q.value.gainDb)focus(q,q.value.gainDb);if(q.value.pitchST||q.value.rate)why.push('split-prosody-needs-chunks')}
 }
 // Resolve the final clamped rate before estimating the inherited quiet.
 const effective=Math.max(.88,Math.min(1.14,profile[0]*(ops.rate||1)))
 for(const {q,w}of gaps){
  const ms=q.value.fixed?q.value.ms:Math.max(0,Math.round(q.value.ms*profile[4]-w.quiet/effective))
  if(ms>=20)ops.pauses.push({atMs:w.cut,durationMs:ms,fixed:true})
  else why.push('gap-already-present')
 }
 return {play:true,ops,why:[...new Set(why)],text:score.speech,exact:aligned}
}
export function deviceHints(option){
 if(!option.play||/[<>]/.test(option.text))throw Error('blocked')
 const k=styleKey(option.ops.preset),p=styles[k].tuning
 const b=(n,a,c)=>Math.max(a,Math.min(c,n))
 return {text:option.text,rate:b(p[0]*(option.ops.rate||1),.88,1.14),pitch:b(2**((p[1]+(option.ops.pitchST||0))/12),.9,1.1),volume:b(10**((p[3]+(option.ops.gainDb||0))/20),.65,1),status:'whole-utterance hints only'}
}
