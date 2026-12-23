import {speakEmbedded} from "./embed.js"
import {load, update} from "./store.js"

const $ = id => document.getElementById(id)
document.body.classList.add("face")

const model = $("model")
if(model && model.value !== "script"){
  model.value = "script"
  model.dispatchEvent(new Event("change"))
}

const dial = document.createElement("div")
dial.className = "ai-dial"
dial.innerHTML = `
  <div class="ai-dial-top"><span>Generative AI</span><strong id="ai-dial-read">0%</strong></div>
  <input id="ai-dial-range" type="range" min="0" max="100" step="1" value="0" aria-label="How generative Emily is">
  <div class="ai-dial-ends"><span>Exact script</span><span>Fully generative</span></div>
  <p id="ai-dial-line"></p>
  <p id="ai-dial-preview"></p>
  <button type="button" class="text-button" id="face-settings">Settings</button>`
$("call")?.closest(".call-actions")?.after(dial)

const sheet = document.createElement("section")
sheet.id = "face-sheet"
sheet.hidden = true
sheet.innerHTML = `
  <div class="face-sheet-bar"><button type="button" id="face-back">Back</button><h2>Settings</h2></div>
  <p class="face-lead">One voice. The pathway file is the script. Everything else here is how Emily carries it.</p>
  <section class="face-block">
    <h3>Pathway file</h3>
    <p id="face-filename" class="face-file"></p>
    <div id="face-file"></div>
    <p class="face-note">This call is built on that JSON: the steps, the exits, and the lines she can say. Drop the Emily export to reload it. A different pathway is refused, because she cannot speak lines that were never recorded.</p>
  </section>
  <section class="face-block">
    <h3>How she says it</h3>
    <div class="face-tones" id="face-tones">
      <button type="button" data-tone="plain">Plain</button>
      <button type="button" data-tone="warm">Warm</button>
      <button type="button" data-tone="direct">Direct</button>
    </div>
    <p class="face-note">Plain repeats their words, then the step. Warm adds a beat of acknowledgment. Direct keeps the question and only brings their words in when the dial is high.</p>
    <h3>Interruptions</h3>
    <div class="face-tones" id="face-interrupt">
      <button type="button" data-level="0">Block</button>
      <button type="button" data-level="1">Difficult</button>
      <button type="button" data-level="2">Balanced</button>
      <button type="button" data-level="3">Easy</button>
      <button type="button" data-level="4">Always</button>
    </div>
    <p class="face-note">Same scale as a Bland agent. Block finishes her line. Always stops the moment you talk, including “uh-huh”.</p>
    <label class="face-check"><input type="checkbox" id="face-hold"> Stay on the step until the answer is real</label>
    <p class="face-note">“Yeah” does not leave the step. A real answer does, and she moves down the pathway.</p>
    <label class="face-field">Their first name <span id="face-name"></span></label>
    <label class="face-field">Speaking speed <span id="face-speed"></span></label>
  </section>`
document.body.append(sheet)

const fileSlot = $("face-file")
const file = $("file")
const restore = $("restore")
if(file) fileSlot.append(file)
if(restore) fileSlot.append(restore)

const nameSlot = $("face-name")
const first = $("first")
if(first) nameSlot.append(first)

const speedSlot = $("face-speed")
const rate = $("rate")
const rateValue = $("ratevalue")
if(rate) speedSlot.append(rate)
if(rateValue) speedSlot.append(rateValue)

function agent(){ return load().agent }
function paintTones(){
  const tone = agent().tone || "plain"
  for(const button of $("face-tones").querySelectorAll("button"))
    button.setAttribute("aria-pressed", String(button.dataset.tone === tone))
  const level = String(agent().interruptibility ?? 2)
  for(const button of $("face-interrupt").querySelectorAll("button"))
    button.setAttribute("aria-pressed", String(button.dataset.level === level))
  $("face-hold").checked = agent().holdUntilAnswer !== false
}
function paintFile(){
  $("face-filename").textContent = $("filename")?.textContent || "Emily pathway"
}
function sampleLine(){
  const pct = Number($("ai-dial-range").value)
  const tone = agent().tone || "plain"
  return speakEmbedded({
    script: "How's it been treating you so far?",
    utterance: "I bought a Honda Civic",
    pct, tone
  })
}
function paintDial(){
  const creativity = $("creativity")
  const slider = $("ai-dial-range")
  if(!creativity || !slider) return
  const value = String(creativity.value ?? "0")
  if(slider.value !== value) slider.value = value
  const n = Number(slider.value)
  $("ai-dial-read").textContent = n + "%"
  $("ai-dial-line").textContent = n < 28
    ? "Exact script. She says the written line."
    : n < 68
    ? "She says what they just told her, then asks the step."
    : "She keeps the step, then puts their words into the line."
  $("ai-dial-preview").textContent = "If they say “I bought a Honda Civic”, she says: “" + sampleLine() + "”"
}
function setCreativity(value){
  const creativity = $("creativity")
  if(!creativity) return
  creativity.value = String(value)
  creativity.dispatchEvent(new Event("input", {bubbles:true}))
  paintDial()
}
$("ai-dial-range").oninput = () => setCreativity($("ai-dial-range").value)
$("creativity")?.addEventListener("input", paintDial)

$("face-settings").onclick = () => { paintFile(); paintTones(); sheet.hidden = false }
$("face-back").onclick = () => { sheet.hidden = true }
$("face-tones").onclick = event => {
  const button = event.target.closest("button")
  if(!button) return
  update(state => { state.agent.tone = button.dataset.tone; return state })
  paintTones(); paintDial()
}
$("face-interrupt").onclick = event => {
  const button = event.target.closest("button")
  if(!button) return
  update(state => { state.agent.interruptibility = Number(button.dataset.level); return state })
  paintTones()
}
$("face-hold").onchange = () => update(state => { state.agent.holdUntilAnswer = $("face-hold").checked; return state })

const filename = $("filename")
if(filename) new MutationObserver(paintFile).observe(filename, {childList:true, characterData:true, subtree:true})

window.EmilyStudio = {
  blockInterrupt(_node, text){
    const level = Number(agent().interruptibility ?? 2)
    const words = String(text||"").trim().split(/\s+/).filter(Boolean)
    if(level <= 0) return true
    if(level === 1) return words.length < 4
    return false
  },
  forceInterrupt(text){
    const level = Number(agent().interruptibility ?? 2)
    if(level < 4) return false
    return String(text||"").trim().length > 0
  }
}

paintTones()
paintDial()
paintFile()
