import {evidence,normalized,withdrawn} from "./pathway-policy.js"

// Indexed by the original extraction owner and field number. A fact is a local
// practice observation, never an authorization. Sensitive fields keep presence only.
export const fieldNames=Object.freeze({
  5:["trade"],13:["appointment"],16:["fullName"],17:["address"],
  18:["housingTenure"],19:["housingPayment"],20:["occupation"],21:["employmentTenure"],
  22:["income"],23:["phone","email"],42:["housing"],44:["callback"]
})
for(const entries of Object.values(fieldNames))Object.freeze(entries)
const dayNames=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"]
const pad=n=>String(n).padStart(2,"0")
const ymd=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join("-")
const shift=(d,days)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+days,12)
const asDate=s=>{const [y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d,12)}
const numerals="zero one two three four five six seven eight nine ten eleven twelve".split(" ")
const digits=t=>t.replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,s=>String(numerals.indexOf(s)))
function duration(t){
  const years=digits(t).match(/\b(\d{1,2}) years?\b/),months=digits(t).match(/\b(\d{1,3}) months?\b/)
  return years||months?Number(years?.[1]||0)*12+Number(months?.[1]||0):null
}
const featurePatterns=[
  ["towing",/\btow(?:ing)?\b/],["cargo space",/\b(?:cargo|storage|trunk)\b/],
  ["easy access",/\b(?:accessible|wheelchair|easy access|accessibility)\b/],
  ["a third row",/\b(?:third|3rd) row\b/],["legroom",/\bleg ?room\b/],
  ["space for car seats",/\bcar seats?\b/],["a quieter cabin",/\bquiet(?:er)?\b/],
  ["fuel economy",/\b(?:fuel|gas|mileage|efficient)\b/],["more space",/\b(?:seating|space|room)\b/],
  ["technology",/\b(?:technology|carplay|android auto)\b/],["a hybrid",/\bhybrid\b/]
]
function dayFrom(t,base) {
  if(/\b(?:day after|day after tomorrow)\b/.test(t))return shift(base,2)
  if(/\btomorrow\b/.test(t))return shift(base,1)
  if(/\btoday\b/.test(t))return shift(base,0)
  const day=dayNames.findIndex(name=>t.includes(name))
  return day<0?null:shift(base,(day-base.getDay()+7)%7||7)
}
function timeEvidence(t,now,offer,callback=false) {
  const base=offer?asDate(offer.base):now
  if(/\b(?:neither|cannot do either|can'?t do either|no visit|no appointment|don'?t want|not interested|no thanks|not coming|not available|cannot come|won't|decline)\b/.test(t)||/^no[.! ]*$/.test(t))return {status:"declined"}
  const ordinal=/\b(?:first|earlier|option one)\b/.test(t)?0:/\b(?:second|latter|option two)\b/.test(t)?1:null
  const clear=!/\b(?:might|maybe|cannot|can'?t|not|if|unless|after i|after the|before i|depends|but|could|unsure|either|or)\b/.test(t)
  const spoken=offer?.slots?.filter(x=>x.delivered)||[]
  if(ordinal!=null&&clear) {
    const picked=offer?.slots[ordinal]
    if(!picked?.delivered)return {status:"unknown"}
    if(picked.at){
      const chosen=asDate(picked.day)
      chosen.setHours(...picked.at.split(":").map(Number),0,0)
      if(chosen<=now)return {status:"expired"}
    }
    return {...picked,status:picked.at?"confirmed":"proposed",precision:picked.at?"minute":"day"}
  }
  const date=dayFrom(t,base)
  if(!date)return {status:"unknown"}
  const dateKey=ymd(date)
  const clock=digits(t).match(/\b(?:at |after |before |by |around )?([01]?\d|2[0-3])(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)?(?=$|\s|,|\.)/)
  const period=t.match(/\b(morning|afternoon|evening|lunch)\b/)?.[0]
  const bound=t.match(/\b(after|before|around|by)\b/)?.[0]
  let hour=clock?Number(clock[1]):null
  const minute=clock?.[2]||"00"
  const matches=spoken.filter(x=>x.day===dateKey&&x.at&&hour!==null&&Number(x.at.slice(0,2))%12===hour%12&&x.at.endsWith(minute))
  if(/\bnoon\b/.test(t))hour=12
  else if(hour!==null&&hour<=12){
    const pm=clock[3]?.startsWith("p")||period==="afternoon"||period==="evening"
    const am=clock[3]?.startsWith("a")||period==="morning"
    hour=pm?hour%12+12:am?hour%12:matches.length===1?Number(matches[0].at.slice(0,2)):null
  }
  const at=hour===null?null:pad(hour)+":"+minute
  const matched=spoken.find(x=>x.day===dateKey&&at&&x.at===at)
  const exact=clear&&!bound&&matched&&new Date(date.getFullYear(),date.getMonth(),date.getDate(),hour,Number(minute))>now
  return {status:callback?"callback":exact?"confirmed":"proposed",day:dateKey,
    ...(exact?{id:matched.id,label:matched.label}:{}),at,bound,period,
    ...(bound&&!at&&clock?{hourUnspecifiedMeridiem:Number(clock[1])}:{}),
    precision:bound?"bound":at?"minute":period?"daypart":"day",zone:offer?.zone||Intl.DateTimeFormat().resolvedOptions().timeZone}
}
export const offerNodes=[12,31,51,56,61]
export function makeOffer(p,n,response,now) {
  if(!offerNodes.includes(n.index)||p.facts?.appointment?.value?.status==="confirmed")return p
  const dayOnly=n.index===61
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const slots=[0,1].map(j=>{
    const d=shift(now,j+(dayOnly?0:1)),at=dayOnly?null:j?"12:00":"14:00"
    const label=dayNames[d.getDay()]+(dayOnly?"":j?" at noon":" at two in the afternoon")
    return {day:ymd(d),zone,at,label,id:p.turn+"-"+j,delivered:false}
  })
  return {...p,offer:{turn:p.turn,owner:n.index,base:ymd(now),slots,zone,response}}
}
export function markDelivered(practice,response){
  const offer=practice?.offer
  if(!offer||offer.response!==response)return practice
  return {...practice,offer:{...offer,slots:offer.slots.map(slot=>({...slot,delivered:true}))}}
}
export function collect(practice,n,utterance,selection,now) {
  const t=normalized(utterance),i=n.index,j=selection.node.index,turn=(practice.turn||0)+1
  const facts={...practice.facts},p={...practice,turn,facts}
  const set=(name,value,precision="reported",owner=i)=>{
    const field=fieldNames[owner]?.indexOf(name)??-1
    facts[name]={owner,field,source:i,turn,precision,value}
  }
  if(selection.stop||selection.repeat||selection.returning)return p
  const ev=evidence(t)
  if(selection.key==="0"&&![17,42,16,23].includes(i))return p
  if(/\b(?:no trade|no (?:car|vehicle) to trade|belongs to|owned by (?:my |the )?(?:employer|company)|not (?:my (?:car|vehicle|truck)|mine)|do not want to trade|don'?t want to trade)\b/.test(t))set("trade",false,"explicit",5)
  else if(/\b(?:have a trade|trading in my|i own the car)\b/.test(t))set("trade",true,"explicit",5)
  if(i===1||i===43){
    const car=t.match(/\b(fusion|corolla|civic|wrangler|pacifica|camry|rav4|cherokee|mustang|charger|bronco|caravan|silverado|tacoma|prius)\b/)?.[0]
    if(car)set("vehicle",car[0].toUpperCase()+car.slice(1))
    if(/\b(?:daughter|son|employer|partner|friend|wife|husband)\b/.test(t))set("otherDriver",true)
    if(/\bleas(?:e|ed|ing)\b/.test(t))set("lease",true)
  }
  if(i===2||i===3){
    const good=/\b(?:love|great|good|nice|reliable|wonderful|brilliant|happy|excellent|perfect|amazing)\b/.test(t)
    const bad=/\b(?:breaks|broke|trouble|problem|awful|hate|bad|thirsty|unreliable|terrible|frustrating|except|denied|repair)\b/.test(t)
    if(/\b(?:never took|fell through|never got|didn'?t buy)\b/.test(t))set("ownershipDenied",true)
    set("sentiment",/\b(?:no|not|isn'?t|wasn'?t)\b/.test(t)&&good?"negative":good&&bad?"mixed":bad?"negative":good?"positive":"unknown")
  }
  if([4,7,8,9,10,35,36,37,38,57,58,60].includes(i)){
    const focus=t.split(/\b(?:actually|instead i|i meant)\b/).pop().split(/\b(?:more than|rather than)\b/)[0]
    const feature=featurePatterns.find(([,re])=>re.test(focus))
    if(/\b(?:nothing|no change|none at all)\b/.test(t))set("priority","none")
    else if(feature)set("priority",feature[0])
    if(/\b(?:partner|spouse|wife|husband)\b/.test(t))set("decisionDependency",true)
    if(/\b(?:only if|unless)\b/.test(t))set("conditional",true)
  }
  if(i===35&&/\b(?:red|blue|white|black|green|gray|grey|silver)\b/.test(t))
    set("colour",t.match(/\b(?:red|blue|white|black|green|gray|grey|silver)\b/)[0])
  if(i===6&&/\b(?:only started|just started)\b/.test(t))set("newSearch",true)
  if(i===7&&/\b(?:lost my job|laid off)\b/.test(t))set("pauseReason","life event")
  if(i===16)set("fullName",ev.fullName,"presence")
  if(i===17)set("address",false,"conflicting predicate")
  if(i===42)set("housing",/\b(?:not|neither|don't)\b/.test(t)?null:/\brent(?:ing)?\b/.test(t)?"rent":/\bown\b/.test(t)?"own":null)
  if(i===18)set("housingTenure",duration(t),"months")
  if(i===19)set("housingPayment",!/\b(?:year|yearly|annual|not monthly|weekly)\b/.test(t)&&/\b(?:monthly|every month|per month)\b/.test(t)&&/\d|hundred|thousand/.test(t),"monthly presence")
  if(i===20){
    set("occupation",/\b(?:i am|i'm|work as) (?:a|an) [a-z]+/.test(t),"role presence")
    set("employer",/\b(?:work at|work for|employed by)\b/.test(t),"organization presence")
  }
  if(i===21){
    const parts=t.split(/\b(?:at work|on the job)\b/)
    if(parts.length>1&&/\bhome\b/.test(parts[0]))set("housingTenure",duration(parts[0]),"months",18)
    const relative=t.match(/\blast (january|february|march|april|may|june|july|august|september|october|november|december)\b/)
    const time=duration(parts.at(-1))
    set("employmentTenure",time??(relative?{month:relative[1],relativeTo:ymd(now)}:null),time!==null?"months":relative?"relative month":"unknown")
  }
  if(i===22)set("income",/\b(?:gross|before tax\w*|pre-tax)\b/.test(t)&&/\b(?:monthly|each month|per month)\b/.test(t)&&!/\b(?:net|take-home|biweekly)\b/.test(t)&&/\d|hundred|thousand/.test(t),"gross monthly presence")
  if([23,33,34].includes(i)){
    set("phone",ev.phone,"synthetic presence",23)
    set("email",ev.email,"synthetic presence",23)
    if(j===28)set("channel",ev.phone?"text":"email")
    if(j===32)set("channel",null,"withdrawn")
  }
  if(i===28&&/\b(?:text|email)\b/.test(t))set("channel",ev.refused?null:/\btext\b/.test(t)?"text":"email","revised")
  if(i===44&&j===43)set("callback",null,"withdrawn")
  if(i===44&&j===13||i===0&&j===44){
    const cb=timeEvidence(t,now,null,true)
    if(cb.status!=="unknown"||!facts.callback)set("callback",cb,cb.precision||cb.status,44)
  }
  if(offerNodes.includes(i)){
    const slot=timeEvidence(t,now,practice.offer?.owner===i?practice.offer:null)
    set("appointment",slot,slot.precision||slot.status,13)
    delete p.offer
  }
  if([46,47,48,49].includes(i)){
    const first=t.split(/\b(?:more than|rather than)\b/)[0]
    const type=/rate/.test(first)?"rate":/price|total cost/.test(first)?"price":/payment|monthly/.test(first)?"payment":null
    if(type)set("cost",type)
  }
  if(i===53){
    set("condition",/\bmove\b/.test(t)?"move":/\bpaid off\b/.test(t)?"payoff":"unspecified")
    const month=t.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/)
    if(month)set("conditionMonth",month[1],"month only")
  }
  if(i===59)set("comparison",withdrawn(t)?"declined":"tentative")
  if(i===60&&/\bsame trim\b/.test(t))set("sameTrim",true)
  return p
}

// Export is intentionally narrower than the on-screen simulator. The diagnostic
// ring never receives this content. No transcript value is needed to audit routes.
export function redactPractice(value){
  if(Array.isArray(value))return value.map(redactPractice)
  if(value&&typeof value==="object"){
    return Object.fromEntries(Object.entries(value).filter(([k])=>!["model","classifier","facts","practice","vars","repeat","offer","raw","samples"].includes(k))
      .map(([k,v])=>[k,["text","content","utterance","response","prompt"].includes(k)?"[private]":redactPractice(v)]))
  }
  if(typeof value==="string")return value.replace(/\S+@\S+|(?:\d[.\s()-]*){7,}/g,"[private]")
  return value
}
