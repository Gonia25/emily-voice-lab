import {compile}from'./score.mjs'
export const budget=Object.freeze({bytes:2000000,depth:24,keys:32000,operations:96000,nodes:256,edges:1024,prompt:24000,id:120,name:160})
const deny=code=>{throw new Error(code)}
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const own=(o,k)=>Object.hasOwn(o,k)
const id=s=>typeof s==='string'&&s.length<=budget.id&&/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)&&!['constructor','prototype'].includes(s)
const safeStr=(s,n)=>typeof s==='string'&&s.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(s)
export function parseBounded(bytes){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.byteLength>budget.bytes)deny('size')
 const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
 const src=raw.replace(/^\ufeff/,'')
 const frames=[];let keys=0,ops=0
 for(let j=0;j<src.length;){
  if(++ops>budget.operations)deny('operations')
  const ch=src[j]
  if(/\s/.test(ch)){do{j++}while(j<src.length&&/\s/.test(src[j]));continue}
  if(ch==='{')frames.push(new Set())
  else if(ch==='[')frames.push(null)
  else if(ch==='}'||ch===']'){if(!frames.length)deny('structure');frames.pop()}
  else if(ch==='"'){
   const a=j++
   while(j<src.length&&src[j]!=='"')j+=src[j]==='\\'?2:1
   if(j>=src.length)deny('string-end')
   let v
   try{v=JSON.parse(src.slice(a,++j))}catch{deny('string-escape')}
   if(!safeStr(v,budget.prompt))deny('unsafe-string')
   while(j<src.length&&/\s/.test(src[j]))j++
   if(src[j]===':'){
    const fields=frames.at(-1)
    if(!fields||++keys>budget.keys||v.length>128)deny('key-limit')
    if(['__proto__','constructor','prototype'].includes(v))deny('reserved-key')
    if(fields.has(v))deny('duplicate-key')
    fields.add(v)
   }
   continue
  }
  if(frames.length>budget.depth)deny('depth')
  j++
 }
 if(frames.length)deny('structure')
 let data
 try{data=JSON.parse(src,(_k,v)=>{if(typeof v==='number'&&!Number.isFinite(v))deny('number');return v})}catch{deny('json')}
 if(!obj(data))deny('object')
 return {raw,data}
}
const frozen=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))frozen(x);Object.freeze(v)}return v}
export function firstSpan(p){
 const line=p.split(/\r\n?|\n/u,1)[0].trim()
 if(!line)return ''
 const pair={'“':'”','"':'"','‘':'’'}
 return own(pair,line[0])&&line.at(-1)===pair[line[0]]?line.slice(1,-1).trim():line
}
// Imports are inert scene data. They never replace the pinned production route map.
// An original UUID only provides a reference for unchanged wording, not authority.
export function inspect(bytes,{reference=new Map(),vars={},spaceTiming=false}={}){
 const {raw,data}=parseBounded(bytes)
 const roots=[data,data.pathway,data.data].filter(o=>obj(o)&&own(o,'nodes'))
 if(roots.length!==1)deny('root')
 const root=roots[0],n=root.nodes,e=root.edges
 if(!Array.isArray(n)||!n.length||n.length>budget.nodes||!Array.isArray(e)||e.length>budget.edges)deny('graph-size')
 const ids=new Set(),edges=new Set(),rows=[],dest=new Map()
 let start=null,globalConfig=0
 for(const record of n){
  if(!obj(record)||!id(record.id)||ids.has(record.id))deny('node-id')
  ids.add(record.id)
  if(record.id==='global-prompt'){
   if(!obj(record.globalConfig)||typeof record.globalConfig.globalPrompt!=='string')deny('config')
   globalConfig++;continue
  }
  const d=record.data
  if(!obj(d)||!safeStr(d.name,budget.name)||!d.name.trim())deny('node-data')
  const type=own(record,'type')?record.type:'Default'
  if(!['Default','End Call','Conversation'].includes(type))deny('unsupported-node-kind')
  for(const k of ['isStart','isGlobal'])if(own(d,k)&&typeof d[k]!=='boolean')deny('node-boolean')
  if(d.isStart){if(start||d.isGlobal||type==='End Call')deny('start');start=record.id}
  if(d.isGlobal&&typeof d.globalLabel!=='string')deny('global-label')
  for(const k of ['tool','webhook','webhookUrl','transferNumber','actions','function','code','audioUrl','url'])if(own(d,k))deny('unsupported-action')
  if(own(d,'prompt')&&!safeStr(d.prompt,budget.prompt))deny('prompt')
  if(own(d,'speech')&&!safeStr(d.speech,1024))deny('speech')
  if(own(d,'text')&&!safeStr(d.text,1024))deny('static-text')
  if(!own(d,'prompt')&&!own(d,'speech')&&!own(d,'text'))deny('missing-source')
  const ref=reference.get(record.id)
  const field=own(d,'speech')?'speech':own(d,'text')&&d.text.trim()?'text':'prompt'
  const span=field==='prompt'?firstSpan(d.prompt||''):d[field]
  const plan=compile(span,{vars,spaceTiming})
  const match=!!ref&&ref.literal&&plan.ok&&plan.text===ref.text&&plan.speech===(ref.speech??ref.text)&&ref.type===type&&ref.name===d.name
  const status=!plan.ok?'blocked':field!=='prompt'?'explicit-preview':match?'matched-preview':'review'
  const item={id:record.id,name:d.name,type,field,start:!!d.isStart,global:!!d.isGlobal,forward:d.forwardingNode??null,status,plan,exits:[]}
  if(item.forward!==null&&!id(item.forward))deny('forward-id')
  rows.push(item);dest.set(item.id,item)
 }
 if(!start)deny('no-start')
 for(const edge of e){
  if(!obj(edge)||!id(edge.source)||!id(edge.target)||!dest.has(edge.source)||!dest.has(edge.target))deny('dangling')
  if(!safeStr(edge.id,300)||!edge.id||edges.has(edge.id))deny('edge-id')
  if(edge.data!==undefined&&!obj(edge.data))deny('edge-data')
  if(own(edge.data||{},'label')&&!safeStr(edge.data.label,500))deny('edge-label')
  if(own(edge.data||{},'alwaysPick')&&typeof edge.data.alwaysPick!=='boolean')deny('edge-boolean')
  edges.add(edge.id);dest.get(edge.source).exits.push({id:edge.id,to:edge.target})
 }
 for(const row of rows){
  if(row.type==='End Call'&&row.exits.length)deny('end-exit')
  if(row.forward!==null&&(!row.global||!dest.has(row.forward)||row.forward===row.id))deny('forward')
 }
 const seen=new Set([start])
 for(const key of seen)for(const x of dest.get(key).exits)seen.add(x.to)
 return frozen({version:1,raw,rows,start,globalConfig,ordinary:seen.size,edgeCount:edges.size,unreachable:rows.filter(r=>!seen.has(r.id)).map(r=>r.id),mode:'local-preview-only'})
}
export async function inspectFile(file,params){
 if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>budget.bytes)deny('size')
 const bytes=new Uint8Array(await file.arrayBuffer())
 if(bytes.length!==file.size)deny('changed-size')
 return inspect(bytes,params)
}
// Explicit manual steps only. Even an unconditional edge has no automatic effect.
export function rehearsal(index,start=index.start){
 let node=index.rows.find(x=>x.id===start),seq=0
 if(!node)deny("step-origin")
 return {current:()=>node,step(edge){
  const choice=node?.exits.find(x=>x.id===edge)
  if(!choice||seq>=index.rows.length*4)deny('invalid-step')
  node=index.rows.find(x=>x.id===choice.to);seq++;return node
 },reset(){seq=0;node=index.rows.find(x=>x.id===index.start)}}
}

