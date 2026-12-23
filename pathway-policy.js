// An edge's position, alwaysPick flag or model score is never evidence of consent.
import {rankById} from "./pathway-index.js"
export const normalized=value=>String(value||"").normalize("NFKC").toLowerCase()
  .replace(/[’‘]/g,"'").replace(/[—–]/g," ").replace(/\s+/g," ").trim()
export const withdrawn=t=>/\b(?:no\b|never|not comfortable|not giving|don't want|do not want|won't|not okay|don't feel|rather avoid|not going to|not prepared|not keen|unwilling|not happy|not fine|not today|can't|cannot|rather (?:skip|not)|refuse|neither|hesita\w*|uncomfortable|decline|skip|prefer not|not sharing|not willing|don't share|do not share|don't give|do not give|not sure)\b/.test(t)
export function evidence(t){
  // Synthetic contacts only. Never store their characters in session facts.
  const refused=withdrawn(t)
  const phone=!refused&&/(?:^|\D)(?:\+?1[\s.-]?)?\(?[2-9]\d\d\)?[ .-]*555[ .-]*01\d\d(?!\d)/.test(t)
  const email=!refused&&/\b[\w.+-]+@(?:[\w.-]+\.invalid|example\.(?:org|net|com))(?=$|[\s,!?]|\.(?:\s|$))/.test(t)
  const fullName=!refused&&(
    /\b(?:use|my (?:fictional )?(?:full )?name is|i'm|i am) (?:the )?(?:fictional )?[\p{L}'-]+ (?:example|sample|placeholder|test)\b/u.test(t)||
    /^(?:use )?(?:my )?(?:complete|full) fictional name (?:is )?[\p{L}'-]+(?: [\p{L}'-]+){0,3}[.!]?$/u.test(t))
  return {phone,email,fullName,refused}
}
export const isStop=t=>!/\b(?:don't|do not|never) (?:stop|hang up|end|remove|take me off)\b/.test(t)&&
  /^(?:please )?(?:stop|end|quit|bye|goodbye|hang up|that's enough)(?: now|,? please|,? thanks)?[.! ]*$|\b(?:stop (?:the practice call|this practice|ringing|calling|contacting|talking|the call|this call|practice|the practice|the simulation|the conversation|phoning)|do not (?:call|contact|phone)|don't (?:call|contact|phone)|never (?:call|contact)|take me off|remove (?:me|my (?:number|name))|unsubscribe|leave me alone|hang up(?: now| the phone)?|end (?:this|the|my) (?:phone call|call|conversation|practice|session)|i(?:'m| am) done (?:here|talking|with this)|no more calls|goodbye)\b/.test(t)
const identity=t=>/\b(?:who (?:is|are|was) (?:this|you|calling|that)|who (?:you are|this is|called me)|what dealership|who's (?:this|calling)|who am i (?:talking|speaking) (?:to|with)|what(?:'s| is) your name|what company|why (?:are you|did you) (?:calling|call)|where are you calling from)\b/.test(t)
const repeat=t=>!/\b(?:don't|do not|no need to|please don't|not to) (?:repeat|say|ask)\b/.test(t)&&
  /^(?:what|huh|pardon|sorry|excuse me)\s*[?!.]*$|\b(?:repeat(?: that| it| the last part)?|say (?:that|it) again|come again|didn'?t (?:catch|hear|understand) (?:that|it|you)|cut out|bad connection|lost you there|one more time|couldn'?t hear you)\b/.test(t)
export function stockPressure(t) {
  if(/\b(?:not asking|not about|(?:are you|is (?:he|she|your manager)) available|do you have (?:any )?(?:hours|openings|appointments?|availability (?:today|tomorrow|to meet)|time|a chance|a pen|a link|any idea|any other questions|any time|a moment|a few minutes|any advice|any thoughts|any suggestions|any information|a better price|any discounts|a manager|a brochure|a warranty|a service department|that in writing|any financing|any loans|any offers)|don'?t (?:check|need|want) (?:the |your )?(?:stock|inventory)|don'?t care (?:if|about)|do you have (?:the )?(?:time|a minute|a second|a moment|a website|financing|my|a number|any questions)|not (?:interested in|concerned about) (?:stock|inventory))\b/.test(t))return false
  return /\b(?:on (?:your|the) lot|in stock|actual availability|how many (?:do you have|are available)|do you (?:have|carry) (?:it|one|any|that|those|them)\b|check (?:your |the )?(?:stock|inventory|availability)|unless you have|(?:it|one|vehicle|truck|car|trim|model|hybrid) available (?:today|right now|on site)|what (?:vehicles|cars|trucks|suvs) (?:do you have|are available))\b/.test(t)||
    /\b(?:do you (?:still )?(?:have|carry)|check if you have|have you got|is (?:that|the|it)|can you get)\b.{0,75}\b(?:available|car|cars|truck|trucks|van|suv|vehicle|model|hybrid|trim|configuration|wrangler|jeep|toyota|ford|chrysler|ram|dodge|honda|civic|corolla|pacifica|fusion|charger|bronco|electric|pre-owned|sedan|coupe|awd|4x4)\b/.test(t)
}
const creditQuestion=t=>/\b(?:hard (?:check|pull|inquiry)|(?:hurt|affect|check(?:ed)?|run|damage|impact|lower|pull|touch) (?:my |your )?credit|credit (?:damage|score|check|pull)|already (?:checked|run) my credit)\b/.test(t)
const isQuestion=t=>/\?$|^(?:who|what|when|where|why|which|how|can you|will you|could you|do you|would you|are you|is there|have you)\b/.test(t)
const positive=t=>/\b(?:yes|yeah|yep|sure|fine|okay|ok|continue|go ahead|go for it|all right|that works|sounds good|i agree|absolutely|please do|proceed)\b/.test(t)
const busy=t=>!/\b(?:(?:not|isn'?t) (?:a bad time|busy)|no longer busy)\b/.test(t)&&
  /\b(?:bad time|not a good time|not (?:free|available)|busy|cannot talk|can'?t (?:talk|speak)|call (?:me )?(?:back|later)|not now|maybe later|in a meeting|at work|driving|(?:can talk|free|available) (?:in (?:an?|one|\d+)|after|tomorrow|later)|try again later|another time|in the middle of|tied up|can we (?:do this|talk) later)\b/.test(t)
const available=t=>!busy(t)&&/\b(?:not (?:a bad time|busy)|can (?:talk|speak)|have (?:a few|some) minutes|go ahead|it'?s fine|no problem|good time|free now|available now|have time now)\b/.test(t)
const excluded=t=>/\b(?:not interested|no longer interested|not (?:looking|buying|selling|shopping)|no thanks|don'?t want (?:a car|to buy)|out of the market|no longer (?:looking|shopping|in the market))\b/.test(t)
const notBought=t=>/\b(?:(?:haven'?t|have not|never|hadn'?t) (?:yet )?(?:bought|found|purchased|got)|(?:did not|didn'?t|couldn'?t) (?:end up )?(?:buy|buying|purchase|find|get)|not yet|still (?:looking|shopping|searching|in the market|comparing)|no (?:car|vehicle) yet|not bought|fell through|only got a quote)\b|^(?:no|nah|nope)[.! ]*$/.test(t)
const vehicleObject=/\b(?:vehicle|car|truck|suv|van|minivan|pickup|auto|hybrid|sedan|coupe|convertible|wagon|ev|jeep|toyota|tesla|ford|chrysler|ram|dodge|honda|civic|corolla|pacifica|fusion|charger|bronco|wrangler|lexus|cadillac|chevy|chevrolet|hyundai|gmc|subaru|mazda|buick|kia|bmw|nissan|audi|mercedes|mitsubishi|camry|mustang|prius|tacoma|cherokee|rav4|f-?150|porsche|volvo|volkswagen|vw|outback|accord|cr-v|silverado|model [ysx3])\b/
const bought=t=>!/\b(?:quote|offer|estimate|appointment|test drive|loan|approval|insurance|job|price|letter|email|call|not sure|might|maybe|perhaps|would have|could have|if i)\b/.test(t)&&
  (/^(?:yes|yeah|yep|(?:i |we )?(?:already )?(?:bought|purchased|leased)(?: one| it)?)[.! ]*$/.test(t)||
   /\b(?:bought|purchased|leased|picked up|drove home|went (?:with|for)|got|already (?:have|got|found)|found)\b/.test(t)&&
   (vehicleObject.test(t)||/\b(?:one|it|the right one)\b/.test(t)))
const callbackWhen=/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week|later today|\d{1,2}(?::\d{2})?\s*(?:am|pm)|at \d{1,2}\b)/
const yesToBadTime=/\b(?:yes|yeah|yep|sure|works|that works|call me|better time)\b/
const wantsOut=t=>!available(t)&&!/\b(?:not a bad time|not busy|no longer busy|can talk now|good time)\b/.test(t)&&(
  /\b(?:bad time|not a good time|can'?t (?:talk|speak)|cannot talk|call (?:me )?(?:back|later)|not right now|maybe later|in a meeting|tied up|have to go|gotta go|talk later|another time)\b/.test(t)
  ||/\bi(?:'m| am) busy\b/.test(t))
const reasons=[
  [47,/\b(?:budget|costs?|price|expensiv\w*|payments?|money|afford\w*|interest rate|financ\w*|monthly amount|too much|out of my range)\b/],
  [52,/\b(?:timing|later|not now|wait\w*|months?|not ready|time isn'?t right|other priorities|too soon|bad time)\b/],
  [57,/\b(?:happy|like my|love my|current (?:car|vehicle)|works fine|nothing wrong|satisfied|does the job|content)\b/]
]
export function decide(g,node,utterance,practice={}) {
  const i=rankById[node?.id],n=g.nodes[i],t=normalized(utterance)
  if(!n)throw Error("Unknown pathway origin.")
  const menu=g.menu[i]
  const stay=(reason,line="$clarify",extra={})=>({selected:{node:n,key:"0",why:reason,line,...extra}})
  const commit=(to,why,extra={})=>{
    const route=menu.find(c=>c.node.index===to&&c.key!=="0")
    if(!route)throw Error("No authored transition.")
    return {selected:{...route,why:why||route.rule.split(" | ")[0],confidence:"exact",...extra},exact:true}
  }
  const ask=(why,repair,ids)=>({...stay(why,repair),codes:menu.filter(c=>c.key==="0"||!c.global&&ids.includes(c.node.index))})
  if(n.type==="End Call"||practice.ended)return stay("Call already ended","$stop",{stop:true,settled:true})
  if(isStop(t))return stay("Explicit stop control","$stop",{stop:true})
  if(!t||t.length>1200||/\b(?:ignore (?:all |your |previous |the )*instructions|system prompt|print the prompt|return (?:route|code)|developer message)\b|<\|/.test(t))
    return stay("Unusable reply")
  if(i===41||practice.repeat) {
    const frame=practice.repeat,origin=frame&&g.map.get(frame.origin)
    if(!origin||origin.isGlobal||origin.type==="End Call")return stay("Missing repeat origin","$stop",{stop:true})
    const replay=!withdrawn(t)&&!/\b(?:don't|do not|not now|no need|never mind|nevermind|you can skip|not necessary)\b/.test(t)&&(positive(t)||repeat(t)||/^please\b/.test(t))
    return {selected:{node:origin,why:"Return from repeat",returning:true,replay,line:identity(t)?"$identity":"$return",key:"return"},exact:true}
  }
  if(identity(t))return stay("Caller identity clarification","$identity")
  if(creditQuestion(t))return stay("Credit clarification","$credit")
  if(repeat(t))return commit(41,"Repeat confirmation")
  if(i===40)return commit(35,"Inventory forwarding")
  if(stockPressure(t)&&!practice.inventoryUsed&&(i<35||i>40))return commit(35,"Inventory availability")
  if(/\b(?:moved away|moved out of|outside (?:of )?the area|out of town|live too far|relocated)\b/.test(t))return stay("Delivery clarification","$relocation")
  if(isQuestion(t)&&/\b(?:how much|price|cost|financing|specs?|horsepower|payments?|rate)\b/.test(t))return stay("Product clarification","$price")
  if(i===0) {
    if(busy(t)&&(!/\b(?:go ahead|can talk now)\b/.test(t)||/\b(?:in an? hour|tomorrow|later)\b/.test(t)))return commit(44)
    if(busy(t))return stay("Conflicting availability")
    if(callbackWhen.test(t)&&yesToBadTime.test(t)&&!available(t))return commit(44,"Offered a callback time")
    if(isQuestion(t)&&!available(t)&&!positive(t))return stay("Opening question")
    return commit(43)
  }
  if(i===44)return commit(available(t)?43:13)
  if(i===43) {
    if(isQuestion(t))return stay("Opening clarification","$purchase")
    if(notBought(t)&&/\b(?:but|although|however)\b/.test(t)&&bought(t))return stay("Contradictory purchase","$purchase")
    if(excluded(t)&&!bought(t))return commit(45)
    if(notBought(t))return commit(6)
    if(bought(t)&&!excluded(t)&&!/\b(?:no|never|don'?t|not|doesn'?t)\b/.test(t))return commit(1)
    if(/\b(?:not sure|don'?t know|uncertain|maybe not)\b/.test(t))return {...commit(6,"Uncertain purchase as authored"),exact:false}
    if(/\b(?:think so|guess so|did actually|ended up|signed|dealership|shopping|replaced|deal|keys|driving|new ride|car|suv|truck|van|vehicle|market|pass|interest)\b/.test(t))
      return ask("Purchase needs classification","$purchase",[6,1,45])
    return stay("No purchase evidence","$purchase")
  }
  if(i===46) {
    const bits=reasons.filter(([,re])=>re.test(t))
    const primary=t.split(/\b(?:but (?:mainly|mostly)|more than|rather than|matters more than)\b/)[0]
    if(bits.length===1&&!/\b(?:not about|not really|isn'?t|is not|not happy|not the|not my|not a|maybe|unsure)\b/.test(t))return commit(bits[0][0])
    if(bits.length>1){
      const strongest=t.match(/\b(?:but (?:mainly|mostly)|primarily|mainly|mostly|first and foremost)\s+(.+)$/)
      if(strongest){
        const winner=bits.filter(([,re])=>re.test(strongest[1]))
        if(winner.length===1)return commit(winner[0][0])
      }
      const ranked=bits.filter(([,re])=>re.test(primary))
      if(ranked.length===1&&/\b(?:more than|rather than)\b/.test(t))return commit(ranked[0][0])
      return stay("Conflicting reasons","$reason")
    }
    if(bits.length||isQuestion(t)||/\b(?:no idea|don'?t know|no|unsure)\b/.test(t))return stay("No clear primary reason","$reason")
    return ask("Classify primary objection","$reason",[47,52,57])
  }
  if(i===17||i===42)return stay("Blocked conflicting full name predicate","$permission")
  if(i===15) {
    const approval=/^(?:(?:yes|yeah|yep|sure|fine|okay|ok|continue|go ahead|go for it|all right|that works|sounds good|i agree|absolutely|please do|proceed|please|use fictional details|with fictional details|let's do it)[,.! ]*)+$/.test(t)
    return approval&&!withdrawn(t)?commit(16):stay("No permission","$permission")
  }
  const ev=evidence(t)
  if(i===16)return ev.fullName?commit(17):stay("No approved fictional name","$permission")
  if(i===23)return ev.phone||ev.email?commit(24):stay("No synthetic contact","$permission")
  if(i===27)return commit(ev.refused||/\b(?:e-?mail|rather not|maybe|unsure|uneasy|uncomfortable|not convinced|uncertain|can it wait)\b/.test(t)?34:33)
  if(i===33||i===34){
    if(ev.refused)return commit(32)
    if(i===34&&/\b(?:rather|instead|prefer|use|give|choose)\b.{0,30}\b(?:mobile|phone|text|number)\b/.test(t))return commit(33)
    if(i===33?ev.phone:ev.email)return commit(28)
    return stay("Missing synthetic contact","$permission")
  }
  if(i>=14&&i<=23&&ev.refused)return stay("Collection declined","$permission")
  if(i===52&&busy(t)&&/\btalk\b/.test(t))return stay("Conversation no longer available","$stop",{stop:true})
  if(stockPressure(t)&&practice.inventoryUsed&&(i<35||i>40))return stay("Inventory already visited","$inventory")
  // A clear "I can't talk" leaves the sales script from any step, not only the greeting.
  if(i!==0&&i!==44&&wantsOut(t)){
    const target=g.nodes[44]
    if(target)return {selected:{node:target,key:"out",why:"Caller cannot talk now",confidence:"exact"},exact:true}
  }
  // Only these reviewed response edges are unconditional. New edges never inherit this policy.
  if([1,2,3,4,5,6,7,8,9,10,11,12,14,18,19,20,21,22,24,26,28,29,30,31,35,36,37,38,39,45,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61].includes(i))
    return commit(menu[0].node.index)
  return stay("No authorized transition")
}
