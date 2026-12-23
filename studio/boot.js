import {catalogue} from "../pathway-index.js"
import {normalize} from "../engine.js"
import {decide} from "../pathway-policy.js"
import {load, save, update, snapshot, restore, remember, pushTape, builtInEvals} from "./store.js"
import {applyCommand, reviewAdvance, spokenLine, answerSatisfies, knowledgeAnswer} from "./policy.js"

const studioEl=document.createElement("div")
studioEl.id="studio"
document.body.prepend(studioEl)
document.body.classList.add("studio-on")
studioEl.innerHTML=`
<header class="studio-bar">
  <div class="studio-mark"><strong>Emily Studio</strong><span>Skybots · live call</span></div>
  <form class="studio-cmd" id="cmd-form"><input id="cmd" placeholder="Command the agent: hold on · creativity 36 · knowledge Hours: We open at 9." autocomplete="off"><button class="primary-mini" type="submit">Apply</button></form>
  <div class="studio-live" id="studio-live">Call uses this studio</div>
</header>
<nav class="studio-rail" id="rail"></nav>
<section class="studio-stage" id="stage"></section>
<aside class="studio-inspector" id="inspect"></aside>
<footer class="call-dock" id="dock"></footer>`

const $s=id=>document.getElementById(id)
const rail=$s("rail"), stage=$s("stage"), inspect=$s("inspect")
$s("dock").append($s("lab"))
const tabs=["Agent","Pathway","Variables","Tools","Knowledge","Guardrails","Voice","Memory","Evaluations","Versions"]
let tab="Pathway", graph=null, rawNodes=[], selected=catalogue[0].id, zoom=.42, panX=28, panY=24, drag=null

function state(){return load()}
function setCreativity(value){
  const el=$s("creativity")
  if(!el) return
  el.value=String(value)
  el.dispatchEvent(new Event("input", {bubbles:true}))
}
function nameOf(index){return catalogue[index]?.name||"step"}
function nodeById(id){return catalogue.find(item=>item.id===id)}

function shell(title, copy, body){
  stage.innerHTML=`<div class="stage-head"><div><h2>${title}</h2><p>${copy}</p></div></div>${body}`
}
function field(label, html){return `<label class="field">${label}${html}</label>`}

function renderRail(){
  rail.innerHTML=tabs.map(name=>`<button type="button" data-tab="${name}" aria-current="${name===tab}">${name}</button>`).join("")
}
rail.onclick=event=>{
  const button=event.target.closest("button")
  if(!button) return
  tab=button.dataset.tab
  render()
}

function renderAgent(){
  const agent=state().agent
  shell("Agent","Script first. Generative only when the step still needs an answer. The call button is the phone.", `
    <div class="grid-2">
      <div class="card">
        ${field("Objective", `<textarea id="objective">${escape(agent.objective)}</textarea>`)}
        <div class="checks">
          <label><input type="checkbox" id="hold" ${agent.holdUntilAnswer?"checked":""}> Hold until answered</label>
          <label><input type="checkbox" id="push" ${agent.advance==="push"?"checked":""}> Push down the tree</label>
        </div>
        ${field("Creativity lean", `<input id="lean" type="range" min="0" max="100" value="${agent.creativity}">`)}
        <p class="fine" id="lean-read">${agent.creativity}% · authored line first, model only for the gap</p>
        <button class="primary-mini" id="save-agent" type="button">Use on the next reply</button>
      </div>
      <div class="card">
        <h3>Why this is stricter than a prompt</h3>
        <p class="fine">Bland hides the exit rule inside a node prompt. Here the spoken recording stays locked, and a separate contract decides whether Emily may leave the step. A one-word “yeah” cannot skip “what did you end up going with?” A real answer can.</p>
        <p class="fine">Global exits still win: busy, stop, and a repeat request leave the step on purpose.</p>
      </div>
    </div>`)
  $s("lean").oninput=()=>{$s("lean-read").textContent=$s("lean").value+"% · authored line first, model only for the gap"}
  $s("save-agent").onclick=()=>{
    const creativity=Number($s("lean").value)
    update(s=>{
      s.agent.objective=$s("objective").value.trim()
      s.agent.holdUntilAnswer=$s("hold").checked
      s.agent.advance=$s("push").checked?"push":"free"
      s.agent.creativity=creativity
      return s
    })
    setCreativity(creativity)
    flash("Live on the call button.")
  }
}

function renderPathway(){
  shell("Pathway","The live Emily graph. Drag to pan, scroll to zoom. Recorded lines stay locked so audio cannot drift from the script.", `<div class="canvas" id="canvas"></div>`)
  draw()
  const canvas=$s("canvas")
  canvas.onwheel=event=>{event.preventDefault(); zoom=Math.min(1.4, Math.max(.18, zoom*(event.deltaY>0?.9:1.1))); draw()}
  canvas.onpointerdown=event=>{if(event.target.closest(".pnode")) return; drag={x:event.clientX, y:event.clientY, panX, panY}; canvas.setPointerCapture(event.pointerId)}
  canvas.onpointermove=event=>{if(!drag) return; panX=drag.panX+event.clientX-drag.x; panY=drag.panY+event.clientY-drag.y; draw()}
  canvas.onpointerup=()=>{drag=null}
  inspectNode(selected)
}
function draw(){
  const canvas=$s("canvas")
  if(!canvas) return
  const byId=new Map(rawNodes.map(node=>[node.id, node]))
  canvas.querySelectorAll(".pnode,svg").forEach(el=>el.remove())
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg")
  const placed=new Map()
  for(const item of catalogue){
    const raw=byId.get(item.id)
    const x=(raw?.position?.x||0)*zoom+panX
    const y=(raw?.position?.y||0)*zoom+panY
    placed.set(item.id,{x,y})
  }
  for(const item of catalogue){
    const from=placed.get(item.id)
    for(const edge of item.edges||[]){
      const to=placed.get(catalogue[edge[0]]?.id)
      if(!from||!to) continue
      const line=document.createElementNS("http://www.w3.org/2000/svg","path")
      const x1=from.x+168, y1=from.y+28, x2=to.x, y2=to.y+28
      line.setAttribute("d",`M${x1} ${y1} C ${(x1+x2)/2} ${y1}, ${(x1+x2)/2} ${y2}, ${x2} ${y2}`)
      line.setAttribute("fill","none")
      line.setAttribute("stroke", edge[3]?"#8ee0bf55":"#f4f1ea22")
      line.setAttribute("stroke-width","1.4")
      svg.append(line)
    }
  }
  canvas.append(svg)
  for(const item of catalogue){
    const at=placed.get(item.id)
    const button=document.createElement("button")
    button.type="button"
    button.className="pnode"+(item.id===selected?" on":"")+(item.edges?.length?"":" end")+(item.label?" global":"")+(item.name==="initial_greeting"?" start":"")
    button.style.left=at.x+"px"
    button.style.top=at.y+"px"
    button.innerHTML=`<small>${item.type}${item.label?" · global":""}</small><b>${item.name.replaceAll("_"," ")}</b>`
    button.onclick=()=>{selected=item.id; draw(); inspectNode(item.id)}
    canvas.append(button)
  }
}
function inspectNode(id){
  const item=nodeById(id)
  if(!item) return
  const overlay=state().nodes[id]||{}
  const outs=(item.edges||[]).map(edge=>`<div class="fine">${catalogue[edge[0]]?.name||"next"} · ${escape(edge[1]||"forward")}${edge[3]?" · push":""}</div>`).join("")
  inspect.innerHTML=`<h2 style="margin:0 0 6px;font-size:20px;letter-spacing:-.03em">${item.name.replaceAll("_"," ")}</h2>
    <p class="fine">${item.type}${item.label?" · global: "+escape(item.label):""}</p>
    <div class="card"><h3>Recorded line</h3><p class="fine">${escape(spokenLine(catalogue.indexOf(item))||"No locked recording. The engine uses a reviewed fallback.")}</p></div>
    <label class="field">Follow-up if the answer is missing<textarea id="follow">${escape(overlay.followup||"")}</textarea></label>
    <div class="checks">
      <label><input type="checkbox" id="node-hold" ${overlay.hold===false?"":"checked"}> Require an answer</label>
      <label><input type="checkbox" id="node-block" ${overlay.block?"checked":""}> Block interruptions</label>
    </div>
    <button class="primary-mini" id="save-node" type="button">Save step</button>
    <h3>Exits</h3>${outs||'<p class="fine">End of the call.</p>'}
    <form class="sim" id="sim"><input id="sim-say" placeholder="Simulate a caller line" autocomplete="off"><button class="primary-mini" type="submit">Route</button></form>
    <div id="sim-out" class="fine"></div>`
  $s("save-node").onclick=()=>update(s=>{
    s.nodes[id]={followup:$s("follow").value.trim(), hold:$s("node-hold").checked, block:$s("node-block").checked}
    return s
  })
  $s("sim").onsubmit=event=>{
    event.preventDefault()
    if(!graph){$s("sim-out").textContent="Pathway is still loading."; return}
    const say=$s("sim-say").value
    const index=catalogue.indexOf(item)
    const plan=decide(graph, graph.nodes[index], say, {})
    const review=reviewAdvance({source:index, utterance:say, selected:plan.selected, studio:state()})
    const dest=plan.selected.node?.name||"same"
    $s("sim-out").textContent=review?.action==="hold"
      ? `Hold. ${review.why}. Emily asks: ${review.line}`
      : `${plan.selected.stop?"Stop":"Advance to "+dest}. ${plan.selected.why||""}`
  }
}

function renderVariables(){
  const rows=catalogue.flatMap((item,index)=>(item.fields||[]).map(field=>`<article><b>${escape(field[0])}</b><div class="fine">${escape(item.name)} · ${escape(field[1]||"string")} · ${field[3]?"required":"optional"}<br>${escape(field[2]||"")}</div></article>`))
  const custom=state().variables.map(item=>`<article><b>${escape(item.name)}</b><div class="fine">${escape(item.description||"")} · ${escape(item.nodeName||"any step")}</div></article>`).join("")
  shell("Variables","Built-in extraction stays on the locked pathway. Extra variables are notes for tools and memory. They are not sent anywhere.", `
    <form class="rowish" id="var-form"><input name="name" placeholder="Name" required><input name="description" placeholder="What counts as filled in"><button class="primary-mini">Add</button></form>
    <div class="list" style="margin-top:12px">${custom}${rows.join("")}</div>`)
  $s("var-form").onsubmit=event=>{
    event.preventDefault()
    const data=new FormData(event.target)
    update(s=>{s.variables.unshift({name:String(data.get("name")).slice(0,40), description:String(data.get("description")).slice(0,180)}); return s})
    render()
  }
}

function renderTools(){
  const tools=state().tools
  shell("Tools","A tool here is a local action, not a phone transfer. Memory notes run on this device. Webhook tools fire only when you press Run, so a bad URL cannot hijack the call.", `
    <form class="card" id="tool-form">
      ${field("Name", `<input name="name" required placeholder="lookup_hours">`)}
      ${field("Kind", `<select name="kind"><option value="memory">Save to memory</option><option value="webhook">Webhook, manual run</option></select>`)}
      ${field("Speech while it runs", `<input name="speech" placeholder="One moment.">`)}
      ${field("URL, webhook only", `<input name="url" placeholder="https://">`)}
      <button class="primary-mini">Add tool</button>
    </form>
    <div class="list" style="margin-top:12px">${tools.map(tool=>`<article><b>${escape(tool.name)}</b><div class="fine">${escape(tool.kind)} · ${escape(tool.speech||"")}</div><button type="button" data-run="${tool.id}">Run sample</button> <button type="button" data-del="${tool.id}">Remove</button><div class="fine" id="run-${tool.id}"></div></article>`).join("")}</div>`)
  $s("tool-form").onsubmit=event=>{
    event.preventDefault()
    const data=new FormData(event.target)
    update(s=>{s.tools.unshift({id:crypto.randomUUID(), name:String(data.get("name")).slice(0,40), kind:data.get("kind"), speech:String(data.get("speech")).slice(0,120), url:String(data.get("url")||"").slice(0,200)}); return s})
    render()
  }
  stage.onclick=async event=>{
    const run=event.target.dataset?.run, del=event.target.dataset?.del
    if(del){update(s=>{s.tools=s.tools.filter(tool=>tool.id!==del); return s}); render(); return}
    if(!run) return
    const tool=state().tools.find(item=>item.id===run)
    const out=$s("run-"+run)
    if(tool.kind==="memory"){remember($s("first")?.value||"Caller", tool.name+" sample"); out.textContent="Saved on this device."; return}
    if(!/^https:\/\//.test(tool.url||"")){out.textContent="Webhook URL must start with https."; return}
    out.textContent="Running…"
    try{
      const response=await fetch(tool.url,{method:"GET"})
      out.textContent=response.ok?"Reached the URL.":"The URL returned "+response.status+"."
    }catch{out.textContent="The browser blocked or could not reach that URL."}
  }
}

function renderKnowledge(){
  const docs=state().knowledge
  shell("Knowledge","Emily quotes a source only when the caller asks and at least two words overlap that source. She will not invent the rest.", `
    <form class="card" id="know-form">
      ${field("Title", `<input name="title" required>`)}
      ${field("What she may say", `<textarea name="body" required placeholder="One or two factual sentences."></textarea>`)}
      <button class="primary-mini">Add source</button>
    </form>
    <form class="sim" id="know-try"><input id="know-q" placeholder="Ask the way a caller would"><button class="primary-mini">Try</button></form>
    <p class="fine" id="know-out"></p>
    <div class="list">${docs.map(doc=>`<article><b>${escape(doc.title)}</b><div class="fine">${escape(doc.body)}</div><button type="button" data-kdel="${doc.id}">Remove</button></article>`).join("")||'<p class="fine">No sources yet. Until you add one, Emily keeps saying she does not have verified figures.</p>'}</div>`)
  $s("know-form").onsubmit=event=>{
    event.preventDefault()
    const data=new FormData(event.target)
    update(s=>{s.knowledge.unshift({id:crypto.randomUUID(), title:String(data.get("title")).slice(0,80), body:String(data.get("body")).slice(0,1200), enabled:true}); return s})
    render()
  }
  $s("know-try").onsubmit=event=>{
    event.preventDefault()
    const found=knowledgeAnswer($s("know-q").value, state())
    $s("know-out").textContent=found?found.title+": "+found.line:"No source covers that question yet. It will be logged if it comes up on a call."
  }
  stage.onclick=event=>{
    const id=event.target.dataset?.kdel
    if(!id) return
    update(s=>{s.knowledge=s.knowledge.filter(doc=>doc.id!==id); return s})
    render()
  }
}

function renderGuards(){
  const rules=state().guardrails
  shell("Guardrails","A guardrail holds the step and speaks your line. It does not pretend to transfer, bill, or take a payment.", `
    <form class="card" id="guard-form">
      ${field("Name", `<input name="name" required>`)}
      ${field("Pattern", `<input name="pattern" required placeholder="\\bhow much\\b">`)}
      ${field("What Emily says", `<input name="line" required>`)}
      <button class="primary-mini">Add guardrail</button>
    </form>
    <form class="sim" id="guard-try"><input id="guard-q" placeholder="Test a caller line"><button class="primary-mini">Test</button></form>
    <p class="fine" id="guard-out"></p>
    <div class="list">${rules.map(rule=>`<article><b>${escape(rule.name)}</b><div class="fine">/${escape(rule.pattern)}/ · ${escape(rule.line)}</div><button type="button" data-gdel="${rule.id}">Remove</button></article>`).join("")}</div>`)
  $s("guard-form").onsubmit=event=>{
    event.preventDefault()
    const data=new FormData(event.target)
    const pattern=String(data.get("pattern"))
    if(pattern.length>80) return flash("Pattern is too long.")
    try{new RegExp(pattern,"i")}catch{return flash("Pattern is not valid.")}
    update(s=>{s.guardrails.unshift({id:crypto.randomUUID(), name:String(data.get("name")).slice(0,60), pattern, action:"hold", line:String(data.get("line")).slice(0,220), enabled:true}); return s})
    render()
  }
  $s("guard-try").onsubmit=event=>{
    event.preventDefault()
    const review=reviewAdvance({source:1, utterance:$s("guard-q").value, selected:{node:{index:2}, key:"1"}, studio:state()})
    $s("guard-out").textContent=review?review.why+" — "+review.line:"No guardrail held that line."
  }
  stage.onclick=event=>{
    const id=event.target.dataset?.gdel
    if(!id) return
    update(s=>{s.guardrails=s.guardrails.filter(rule=>rule.id!==id); return s}); render()
  }
}

function renderVoice(){
  shell("Voice","These are the live call controls: model, pace, creativity, and Emily’s voice. The green Start call button is the only phone.", `<p class="fine">Opening this tab pulls the settings drawer up here so you are not hunting under the call.</p><div id="voice-slot"></div>`)
  const drawer=$s("drawer")
  if(drawer){$s("voice-slot").append(drawer); drawer.hidden=false}
}
function parkVoice(){
  const drawer=$s("drawer"), lab=$s("lab")
  if(drawer && lab && drawer.parentElement?.id==="voice-slot") lab.append(drawer)
}

function renderMemory(){
  const people=Object.entries(state().memory)
  shell("Memory","Facts stay in this browser, under the first name on the call. Nothing is synced.", `
    <form class="rowish" id="mem-form"><input name="who" placeholder="Name" value="${escape($s("first")?.value||"Daniel")}"><input name="fact" placeholder="Fact" required><button class="primary-mini">Remember</button></form>
    <div class="list" style="margin-top:12px">${people.map(([who, bag])=>`<article><b>${escape(who)}</b><div class="fine">${(bag.facts||[]).map(escape).join("<br>")}</div></article>`).join("")||'<p class="fine">No memory yet.</p>'}</div>`)
  $s("mem-form").onsubmit=event=>{
    event.preventDefault()
    const data=new FormData(event.target)
    remember(data.get("who"), String(data.get("fact")).slice(0,180))
    render()
  }
}

function renderEvals(){
  shell("Evaluations","These run the real router on the locked pathway. They do not grade with a second model, so a pass means the route actually happened.", `
    <div id="evals" class="list"></div>
    <button class="primary-mini" id="run-evals" type="button" style="margin-top:12px">Run all</button>`)
  $s("run-evals").onclick=runEvals
  runEvals()
}
function runEvals(){
  const host=$s("evals")
  if(!graph){host.innerHTML='<p class="fine">Pathway is still loading.</p>'; return}
  host.innerHTML=builtInEvals.map(item=>{
    const plan=decide(graph, graph.nodes[item.node], item.say, {})
    const review=reviewAdvance({source:item.node, utterance:item.say, selected:plan.selected, studio:state()})
    const held=review?.action==="hold"
    const ok=item.stop?!!plan.selected.stop:item.hold===true?held:item.hold===false?!held&&plan.selected.node.index!==item.node:plan.selected.node.index===item.to
    return `<article class="eval ${ok?"pass":"fail"}"><b>${ok?"Pass":"Fail"} · ${escape(item.name)}</b><div class="fine">“${escape(item.say)}” → ${escape(plan.selected.node?.name||"")} ${held?"· held":""}</div></article>`
  }).join("")
}

function renderVersions(){
  const snaps=state().snapshots
  shell("Versions","A version is a snapshot of this studio, not a rewrite of Emily’s recordings. Restore puts that studio back on the call button.", `
    <form class="rowish" id="snap-form"><input name="label" placeholder="Label, optional"><button class="primary-mini">Snapshot</button></form>
    <div class="list" style="margin-top:12px">${snaps.map(item=>`<article><b>${escape(item.label)}</b><div class="fine">${new Date(item.at).toLocaleString()}</div><button type="button" data-restore="${item.id}">Restore</button></article>`).join("")||'<p class="fine">No snapshots yet.</p>'}</div>
    <p class="fine">The pathway file itself stays the reviewed Emily graph, so a restore cannot desync her voice.</p>`)
  $s("snap-form").onsubmit=event=>{event.preventDefault(); snapshot(new FormData(event.target).get("label")||"Snapshot"); render()}
  stage.onclick=event=>{
    const id=event.target.dataset?.restore
    if(!id) return
    restore(id)
    setCreativity(load().agent.creativity)
    render()
  }
}

function renderTape(){
  const tape=state().tape
  inspect.insertAdjacentHTML("beforeend", `<h3>Call tape</h3>${tape.slice(0,8).map(item=>`<div class="tape-item"><b>${escape(item.from||"")} → ${escape(item.to||"")}</b><div>${escape(item.why||item.creative||"")}</div></div>`).join("")||'<p class="fine">The tape fills in as you talk to Emily.</p>'}`)
}

function render(){
  stage.onclick=null
  if(tab!=="Voice") parkVoice()
  renderRail()
  const view={Agent:renderAgent, Pathway:renderPathway, Variables:renderVariables, Tools:renderTools, Knowledge:renderKnowledge, Guardrails:renderGuards, Voice:renderVoice, Memory:renderMemory, Evaluations:renderEvals, Versions:renderVersions}[tab]
  view()
  if(tab!=="Pathway"){
    inspect.innerHTML=`<h2 style="margin:0 0 8px;font-size:20px">Live</h2><p class="fine">${escape(state().agent.objective)}</p><p class="fine">${state().agent.holdUntilAnswer?"Holding for a real answer.":"Advancing without a full answer."} Creativity ${state().agent.creativity}%.</p>`
    renderTape()
  }
}
function flash(message){
  $s("studio-live").textContent=message
}
function escape(value){
  return String(value??"").replace(/[&<>"']/g, char=>({"&":"&","<":"<",">":">","\"":""","'":"&#39;"}[char]))
}

$s("cmd-form").onsubmit=event=>{
  event.preventDefault()
  const result=applyCommand(state(), $s("cmd").value)
  if(result.ok) save(result.studio)
  if(/creativity/i.test($s("cmd").value) && result.ok) setCreativity(result.studio.agent.creativity)
  $s("cmd").value=""
  flash(result.message)
  render()
}

window.EmilyStudio={
  blockInterrupt(node){
    return !!(node && state().nodes[node.id]?.block)
  },
  note(detail){
    pushTape(detail)
    if(/\?/.test(detail.utterance||"") && !knowledgeAnswer(detail.utterance, state())){
      update(s=>{
        if(!s.unanswered.some(item=>item.q===detail.utterance)) s.unanswered.unshift({q:detail.utterance, at:Date.now()})
        s.unanswered=s.unanswered.slice(0,30)
        return s
      })
    }
    if(tab!=="Pathway") renderTape()
  }
}
window.addEventListener("emily-turn", event=>window.EmilyStudio.note(event.detail||{}))

const params=new URLSearchParams(location.search)
if(!localStorage.getItem("emily.wordingDefault") && !$s("creativity")?.dataset.studio){
  setCreativity(36)
  try{localStorage.setItem("emily.wordingDefault","script-lean")}catch{}
}
render()
fetch("./emily.json").then(response=>response.json()).then(json=>{
  rawNodes=json.nodes||[]
  graph=normalize(json)
  if(tab==="Pathway"||tab==="Evaluations") render()
}).catch(()=>flash("Pathway file did not load."))
void params
