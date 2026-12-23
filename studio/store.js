const KEY="emily.studio.v1"
let memory=null

export const builtInEvals=[
  {id:"busy-open", name:"Busy on the greeting goes to a callback", node:0, say:"I'm busy, call me later", to:44},
  {id:"good-time", name:"A clear yes stays in the conversation", node:0, say:"No, now is a good time", to:43},
  {id:"callback-time", name:"A yes plus a time is a callback", node:0, say:"Yes, Tuesday at 3 works", to:44},
  {id:"bought-real", name:"A real purchase answer may leave the step", node:1, say:"I bought a Honda Civic", hold:false},
  {id:"bought-empty", name:"Yeah is not a vehicle. Stay and ask.", node:1, say:"yeah", hold:true},
  {id:"stop", name:"Stop ends the route", node:2, say:"stop", stop:true}
]

export function defaultStudio(){
  return {
    version:1,
    agent:{
      name:"Emily",
      objective:"Speak the authored line first. Use generative wording only to get a missing answer, or to answer from knowledge you added. Move down the pathway the moment the exit contract is satisfied, and not before.",
      wording:"script-first",
      creativity:36,
      tone:"plain",
      interruptibility:2,
      holdUntilAnswer:true,
      advance:"push",
      blockDisclosure:true
    },
    nodes:{},
    variables:[],
    tools:[{
      id:"note",
      name:"note_to_memory",
      kind:"memory",
      description:"Save a one-line note about what the caller just committed to.",
      speech:"I'll note that.",
      nodeName:""
    }],
    knowledge:[],
    guardrails:[{
      id:"no-price",
      name:"No invented price",
      pattern:"\\b(?:how much|what(?:'s| is) the (?:price|payment|apr)|quote me)\\b",
      action:"hold",
      line:"I don't have a verified figure for that, so I won't guess. What matters most about the vehicle itself?"
    }],
    memory:{},
    snapshots:[],
    tape:[],
    unanswered:[]
  }
}

function merge(base, extra){
  const next={...base, ...extra}
  next.agent={...base.agent, ...(extra.agent||{})}
  for(const key of ["nodes","variables","tools","knowledge","guardrails","memory","snapshots","tape","unanswered"]){
    if(!Array.isArray(next[key]) && key!=="nodes" && key!=="memory") next[key]=base[key]
  }
  if(!next.nodes || typeof next.nodes!=="object") next.nodes={}
  if(!next.memory || typeof next.memory!=="object") next.memory={}
  return next
}

export function load(){
  if(memory) return memory
  try{
    const raw=globalThis.localStorage?.getItem(KEY)
    memory=raw?merge(defaultStudio(), JSON.parse(raw)):defaultStudio()
  }catch{memory=defaultStudio()}
  return memory
}

export function save(next){
  memory=next
  try{globalThis.localStorage?.setItem(KEY, JSON.stringify(next))}catch{}
  return memory
}

export function update(fn){
  return save(fn(structuredClone(load())))
}

export function snapshot(label){
  return update(s=>{
    s.snapshots=[{id:crypto.randomUUID(), label:label||new Date().toISOString(), at:Date.now(), data:structuredClone({...s, snapshots:undefined, tape:[]})}, ...s.snapshots].slice(0,12)
    return s
  })
}

export function restore(id){
  const found=load().snapshots.find(x=>x.id===id)
  if(!found) return load()
  const snaps=load().snapshots
  return save({...found.data, snapshots:snaps, tape:load().tape})
}

export function remember(name, fact){
  const who=(name||"Caller").trim()||"Caller"
  return update(s=>{
    const cur=s.memory[who]||{facts:[], summary:""}
    cur.facts=[fact, ...cur.facts.filter(x=>x!==fact)].slice(0,24)
    cur.summary=cur.facts.slice(0,3).join(" · ")
    s.memory[who]=cur
    return s
  })
}

export function pushTape(event){
  return update(s=>{
    s.tape=[{...event, at:Date.now()}, ...s.tape].slice(0,80)
    return s
  })
}
