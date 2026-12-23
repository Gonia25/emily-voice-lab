import {catalogue} from "../pathway-index.js"
import {load} from "./store.js"

const ASSENT=/^(?:yes|yeah|yep|yup|sure|ok|okay|fine|alright|all right|hello|hi|hey)[.!? ]*$/i
const FILLER=/^(?:um+|uh+|hmm+|er+|huh)[.!? ]*$/i
const SKIP=new Set([0,13,25,40,41,44])

export function studioNow(){
  try{return load()}catch{return null}
}

export function spokenLine(index){
  const span=catalogue[index]?.span||""
  return span.replace(/<[^>]+>/g,"").replace(/\{\{[^}]+\}\}/g,"there").replace(/[*_~/]+/g,"").replace(/\s+/g," ").trim()
}

export function contractQuestion(index, studio=studioNow()){
  const id=catalogue[index]?.id
  const custom=studio?.nodes?.[id]?.followup?.trim()
  if(custom) return custom
  const line=spokenLine(index)
  const q=line.match(/[^?]*\?/)
  return q?q[0].trim():null
}

export function answerSatisfies(index, utterance){
  if(SKIP.has(index)) return true
  const t=String(utterance||"").trim()
  if(!t||FILLER.test(t)) return false
  if(index===43 && /^(?:no|nah|nope|yes|yeah|yep|yup)[.!? ]*$/i.test(t)) return true
  const required=(catalogue[index]?.fields||[]).some(field=>field[3]===true)
  const asking=!!contractQuestion(index, {nodes:{}})
  if(ASSENT.test(t)) return !(required||asking)
  if(required && t.split(/\s+/).length<2 && !/\d/.test(t)) return false
  return true
}

export function knowledgeAnswer(utterance, studio=studioNow()){
  const words=String(utterance||"").toLowerCase().match(/[a-z0-9']{4,}/g)||[]
  if(words.length<2) return null
  let best=null, score=0
  for(const doc of studio?.knowledge||[]){
    if(doc.enabled===false) continue
    const hay=(doc.title+" "+doc.body).toLowerCase()
    const hit=words.filter(word=>hay.includes(word)).length
    if(hit>score){score=hit; best=doc}
  }
  if(!best||score<2) return null
  const sentence=String(best.body||"").split(/(?<=[.!?])\s+/).find(part=>part.length>24 && part.length<240)
  return sentence?{id:best.id, title:best.title, line:sentence.trim()}:null
}

export function guardrailFor(utterance, studio=studioNow()){
  const text=String(utterance||"")
  for(const rule of studio?.guardrails||[]){
    if(rule.enabled===false || !rule.pattern || rule.pattern.length>80) continue
    let re
    try{re=new RegExp(rule.pattern,"i")}catch{continue}
    if(re.test(text)) return rule
  }
  return null
}

export function reviewAdvance({source, utterance, selected, studio=studioNow()}){
  if(studio?.agent?.holdUntilAnswer===false) return null
  if(!selected?.node || selected.stop || selected.global || selected.returning || selected.repeat) return null
  if(typeof selected.line==="string" && selected.line.startsWith("$")) return null
  if(selected.key==="0" || selected.node.index===source) return null
  const rule=guardrailFor(utterance, studio)
  if(rule && rule.action!=="log"){
    return {action:"hold", why:"Guardrail · "+(rule.name||"rule"), line:rule.line||contractQuestion(source, studio)||"Let's stay on this for a moment.", missing:rule.name||"guardrail"}
  }
  const id=catalogue[source]?.id
  if(studio?.nodes?.[id]?.hold===false) return null
  if(answerSatisfies(source, utterance)) return null
  const line=contractQuestion(source, studio)
  if(!line) return null
  return {action:"hold", why:"Need an answer before the next step", line, missing:catalogue[source]?.name||"step"}
}

export function applyCommand(studio, text){
  const raw=String(text||"").trim()
  const next=structuredClone(studio)
  const say=(message, ok=true)=>({studio:next, message, ok})
  let match
  if((match=/^creativity\s+(\d{1,3})$/i.exec(raw))){
    next.agent.creativity=Math.max(0, Math.min(100, Number(match[1])))
    return say("Creativity is "+next.agent.creativity+"%. The call slider will follow.")
  }
  if(/^hold\s+off$/i.test(raw)){next.agent.holdUntilAnswer=false; return say("Emily will advance even without a full answer.")}
  if(/^hold\s+on$/i.test(raw)){next.agent.holdUntilAnswer=true; return say("Emily stays until the step has a real answer.")}
  if((match=/^follow-up\s+([a-z0-9 _-]+)\s*:\s*(.+)$/i.exec(raw))){
    const name=match[1].trim().toLowerCase()
    const node=catalogue.find(item=>item.name.toLowerCase()===name)
    if(!node) return say("No step named "+match[1].trim()+".", false)
    next.nodes[node.id]={...next.nodes[node.id], followup:match[2].trim()}
    return say("Follow-up on "+node.name+" saved.")
  }
  if((match=/^knowledge\s+([^:]{1,80})\s*:\s*(.+)$/i.exec(raw))){
    next.knowledge.unshift({id:crypto.randomUUID(), title:match[1].trim(), body:match[2].trim(), enabled:true})
    return say("Knowledge “"+match[1].trim()+"” is live on the next question.")
  }
  if((match=/^guard\s+([^:]{1,60})\s*:\s*\/(.+)\/\s*:\s*(.+)$/i.exec(raw))){
    if(match[2].length>80) return say("Guard pattern is too long.", false)
    try{new RegExp(match[2],"i")}catch{return say("That pattern is not valid.", false)}
    next.guardrails.unshift({id:crypto.randomUUID(), name:match[1].trim(), pattern:match[2], action:"hold", line:match[3].trim(), enabled:true})
    return say("Guardrail “"+match[1].trim()+"” will hold the step.")
  }
  if((match=/^remember\s+([^:]{1,40})\s*:\s*(.+)$/i.exec(raw))){
    const who=match[1].trim()
    const cur=next.memory[who]||{facts:[], summary:""}
    cur.facts=[match[2].trim(), ...cur.facts].slice(0,24)
    cur.summary=cur.facts.slice(0,3).join(" · ")
    next.memory[who]=cur
    return say("Remembered for "+who+".")
  }
  return say("Try: creativity 36 · hold on · follow-up bought: Which vehicle did you choose? · knowledge Hours: We are open 9 to 6. · guard Pricing: /\\bprice\\b/: I won't guess a price. · remember Daniel: wants a low cargo floor", false)
}
