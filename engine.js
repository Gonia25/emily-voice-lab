import {catalogue,rankById,lock} from "./pathway-index.js"
import {fallbackLines} from "./pathway-lines.js"
import {decide} from "./pathway-policy.js"

function expect(ok,what) {
  if (!ok) throw Error("Incompatible Emily pathway. " + what)
}
const copy=value=>JSON.parse(JSON.stringify(value))
function readonlyMap(map) {
  const view={
    size:map.size,get:id=>map.get(id),has:id=>map.has(id),keys:()=>map.keys(),
    values:()=>map.values(),entries:()=>map.entries(),[Symbol.iterator]:()=>map.entries(),
    forEach:(fn,self)=>map.forEach((value,key)=>fn.call(self,value,key,view))
  }
  return Object.freeze(view)
}
export function normalize(raw) {
  const obj=raw?.pathway ?? (raw?.data?.nodes ? raw.data : raw)
  expect(Array.isArray(obj?.nodes)&&Array.isArray(obj?.edges),"Expected nodes and edges.")
  const records=new Map(),edgesById=new Map(),conflicts=[]
  for(const n of obj.nodes){
    expect(typeof n?.id==="string"&&n.id&&!records.has(n.id),"Missing or duplicate node ID.")
    records.set(n.id,n)
  }
  const config=records.get("global-prompt")?.globalConfig
  expect(records.size===catalogue.length+1&&typeof config?.globalPrompt==="string"&&config.globalPrompt.trim(),"Missing configuration or nodes.")
  const nodes=catalogue.map((entry,i)=>{
    const source=records.get(entry.id),d=source?.data
    expect(d?.name===entry.name&&source.type===entry.type&&typeof d.prompt==="string","Node identity or prompt mismatch at N"+i)
    expect(!!d.isStart===(i===0)&&!!d.isGlobal===!!entry.label,"Invalid root or global at N"+i)
    expect((d.globalLabel||"")===(entry.label||"")&&(d.globalDescription||"")===(entry.rule||""),"Global rule mismatch at N"+i)
    expect((d.forwardingNode||null)===(i===40?catalogue[35].id:null),"Inconsistent global forwarding.")
    expect(!entry.span||d.prompt.split("\n")[0]===entry.span,"Unreviewed spoken line at N"+i)
    expect(JSON.stringify(d.extractVars||[])===JSON.stringify(entry.fields||[]),"Unreviewed extraction at N"+i)
    const outer=source.modelOptions||{},inner=d.modelOptions||{}
    for(const k of Object.keys(outer)){
      if(Object.hasOwn(inner,k)&&outer[k]!==inner[k]) conflicts.push({id:entry.id,option:k,prefer:"data.modelOptions"})
    }
    return lock({...copy(d),id:entry.id,type:entry.type,index:i,opts:copy({...outer,...inner})})
  })
  const map=readonlyMap(new Map(nodes.map(n=>[n.id,n])))
  for(const e of obj.edges){
    expect(e?.id&&!edgesById.has(e.id),"Missing or duplicate edge ID.")
    expect(map.has(e.source)&&map.has(e.target),"Dangling edge.")
    edgesById.set(e.id,e)
  }
  const incoming=new Set()
  const bySource=catalogue.map((n,i)=>n.edges.map(([target,label,description,always])=>{
    const dst=nodes[target].id,id="reactflow__edge-"+n.id+"-"+dst
    const e=edgesById.get(id)
    expect(e?.source===n.id&&e.target===dst&&e.data?.label===label&&(e.data.description||"")===description&&!!e.data.alwaysPick===always,
      "Unreviewed edge at N"+i)
    incoming.add(target)
    return lock(copy(e))
  }))
  const edges=bySource.flat()
  expect(edges.length===edgesById.size,"Unexpected edges.")
  const walk=starts=>{
    const seen=new Set(starts)
    for(const i of seen)for(const edge of bySource[i])seen.add(rankById[edge.target])
    return seen
  }
  const roots=nodes.filter(n=>!incoming.has(n.index)).map(n=>n.index)
  const ordinary=walk([0]),withGlobals=walk([0,40,41])
  expect(String(roots)==="0,14,26,40,41"&&walk(roots).size===nodes.length,"Unexpected roots or unreachable records.")
  const globals=[nodes[40],nodes[41]]
  const menu=nodes.map(n=>{
    const a=bySource[n.index].map((e,k)=>({key:String(k+1),node:map.get(e.target),edge:e.id,
      rule:[e.data.label,e.data.description].filter(Boolean).join(" | "),alwaysPick:!!e.data.alwaysPick}))
    for(const z of globals){
      if(z===n||z.index===40&&n.index>=35&&n.index<=39)continue
      a.push({key:"G"+(a.length+1),node:map.get(z.forwardingNode)||z,global:z.id,
        rule:[z.globalLabel,z.globalDescription].join(" | "),repeat:z.index===41})
    }
    a.push({key:"0",node:n,rule:"Stay at current node if unclear, no transition is justified, or user has asked a question requiring clarification."})
    return a
  })
  const audit={ordinary:ordinary.size,includingGlobals:withGlobals.size,roots,
    fixtureOnly:nodes.filter(n=>!withGlobals.has(n.index)).map(n=>n.index),conflicts,
    blocked:[17,42].map(i=>({node:nodes[i].id,edge:bySource[i][0].id,reason:"Full name predicate mismatches collection field"})),
    fields:nodes.flatMap(n=>(n.extractVars||[]).map((field,index)=>({node:n.id,index,field}))),
    warnings:["N2 has no financing edge","N18 repeats lived","N21 field label differs from job tenure description","N24 and N25 share an opening"]}
  return lock({map,edges,bySource,menu,globals,start:nodes[0],nodes,audit,globalPrompt:config.globalPrompt,
    schemas:copy(config.extraction_schemas||[]),nodeCount:records.size,edgeCount:edges.length})
}

export function clean(s,vars={}) {
  return String(s||"").replace(/\{\{\s*([^}]+)\s*\}\}/g,(_,k)=>{
    const value=String(vars[k.trim()]||"").trim()
    return /^[\p{L}\p{M}’' -]{1,48}$/u.test(value)?value:"there"
  }).replace(/<\/?[\w -]+>/g,"").replace(/[*\/]{2,}|~~+|__+/g,"")
    .replace(/^[\s"'“”]+|[\s"'“”]+$/g,"").replace(/\?{2,}/g,"?").replace(/!{2,}/g,"!").trim()
}
export function verbatim(n,vars={}) {
  const entry=catalogue[rankById[n?.id]]
  if(!entry?.span||entry.span!==String(n.prompt).split("\n")[0])return null
  return clean(entry.span,vars)
}
export function scriptedText(n,vars={}) {
  return verbatim(n,vars)||fallbackLines[catalogue[rankById[n?.id]]?.name]||fallbackLines.$clarify
}
export function routes(g,n){return g.bySource[rankById[n?.id]]||[]}
// No practice argument exposes the original catalogue for structural audit only.
// A live terminal has no outgoing choices. Authorization happens in decide().
export function candidates(g,n,practice){
  const all=g.menu[rankById[n?.id]]||[]
  if(!practice)return all
  if(practice.ended||n.type==="End Call")return []
  return all.filter(c=>!(c.global&&((practice.inventoryUsed&&c.global===g.nodes[40].id)||practice.repeat)))
}
export function chooseScript(graph,node,utterance,history=[],practice={}){
  return decide(graph,node,utterance,practice).selected
}
