const FILLER=/^(?:yes|yeah|yep|yup|sure|ok|okay|fine|um+|uh+|hmm+|hi|hello|hey|no|nah|nope|right)[.!?\s]*$/i

function tidy(value){
  return String(value||"").replace(/\s+/g," ").replace(/^["“]|["”]$/g,"").trim()
}

export function callerBit(utterance){
  let text=tidy(utterance).replace(/^(?:well|so|um+|uh+|yeah|yes|ok|okay|sure|right),?\s+/i,"")
  if(!text||FILLER.test(text)||text.length<8) return ""
  if(/[@$]|\d|\b(?:ssn|social|address|phone)\b/i.test(text)) return ""
  text=text.replace(/[.!?]+$/,"")
  if(text.length>72) text=text.slice(0,72).replace(/\s+\S*$/,"")
  return text
}

function questionOf(script){
  const parts=tidy(script).split(/(?<=[.?!])\s+/).filter(Boolean)
  for(let i=parts.length-1;i>=0;i--) if(parts[i].endsWith("?")) return parts[i]
  return parts[parts.length-1]||tidy(script)
}

function cap(value){
  return value?value.charAt(0).toUpperCase()+value.slice(1):value
}

function asYou(bit){
  return bit
    .replace(/^I am\b/i,"you are")
    .replace(/^I'm\b/i,"you're")
    .replace(/^I\b/,"you")
    .replace(/^We\b/,"you")
}

export function speakEmbedded({script, utterance="", pct=0, hold=false, tone="plain"}={}){
  const base=tidy(script)
  const n=Math.max(0, Math.min(100, Math.round(Number(pct)||0)))
  if(!base||n<28) return base
  const bit=callerBit(utterance)
  const ask=questionOf(base)
  if(hold){
    if(n<72) return base
    return tone==="warm"?`I want to get this right. ${ask}`:ask
  }
  if(!bit) return n<55?base:ask
  const lead=cap(bit)
  if(tone==="direct") return n<70?ask:`${lead}. ${ask}`
  if(n<68) return tone==="warm"?`Got it. ${lead}. ${ask}`:`${lead}. ${ask}`
  const said=asYou(bit)
  return tone==="warm"
    ?`${ask} I hear you — ${said}.`
    :`${ask} You said ${said}.`
}
