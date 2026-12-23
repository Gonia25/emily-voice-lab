import {inspectFile,rehearsal}from'./import.mjs'
import {compile}from'./score.mjs'
import {styles}from'./tone.mjs'
import {optionsFor}from'./plan.mjs'
import {timing}from'./timing.mjs'
import {nativeHints,processPCM,status,rebaseCues}from'./live.mjs'
import {takeFor,cachedNeuralSpeech,clearVoiceCache}from'../neural-emily.js'
import {takes}from'../takes.js'
import {configureNativeUtterance}from'../native-voice.js'
const $=id=>document.getElementById(id)
for(const [k,x]of Object.entries(styles))$('preset').add(new Option(x.label,k))
let cursor=null,scene=null,active=null,serial=0,load=0,ctx,timer
function cancel(){
 const old=active;active=null;serial++;clearTimeout(timer)
 old?.abort.abort()
 try{old?.source?.stop()}catch{}
 if(old?.native)globalThis.speechSynthesis?.cancel()
 $('state').textContent='';$('play').disabled=!$('approve').checked
}
function read(){
 const q=compile($('line').value,{spaceTiming:$('spaces').checked,vars:{first_name:'Alex'}})
 $('clean').textContent=q.ok?q.speech:'Review required · '+q.notes.map(n=>n.reason).join(', ')
 $('score').textContent=JSON.stringify({cues:q.cues,notes:q.notes},null,2)
 $('play').disabled=!q.ok||!$('approve').checked||!!active
 return q
}
function change(){cancel();$('approve').checked=false;read()}
function select(continuing=false){
 const r=scene?.rows.find(n=>n.id===$('node').value)
 if(continuing!==true)cursor=r?rehearsal(scene,r.id):null
 $('edge').replaceChildren()
 if(r){
  $('line').value=r.plan.raw||''
  for(const e of r.exits){
   const n=scene.rows.find(n=>n.id===e.to)
   $('edge').add(new Option(n.name,e.id))
  }
  $('graph').textContent=scene.rows.length+' lines · '+r.status+' · '+r.field+' · '+r.exits.length+' manual exits'
 }
 $('step').disabled=$('edge').disabled=!r?.exits.length;change()
}
function reset(){
 load++;scene=null;$('node').replaceChildren();$('node').disabled=true;$('line').value='';$('file').value=''
 $('graph').textContent='No scene loaded.';select();clearVoiceCache()
}
$('file').onchange=async e=>{
 const file=e.target.files?.[0];if(!file)return
 const rev=++load;cancel()
 try{
  const next=await inspectFile(file,{vars:{first_name:'Alex'}})
  if(rev!==load)return
  scene=next;$('node').replaceChildren()
  for(const x of next.rows)$('node').add(new Option(x.name,x.id))
  $('node').disabled=false;$('node').value=next.start;select()
 }catch{if(rev===load){$('graph').textContent='Import declined. The previous scene is unchanged.';change()}}
}
$('step').onclick=()=>{
 if(!cursor||$('edge').disabled)return
 try{
  const row=cursor.step($('edge').value)
  $('node').value=row.id;select(true)
 }catch{
  change();$('step').disabled=true
  $('graph').textContent='Step limit or invalid exit. Pick a scene line to start a new rehearsal.'
 }
}
$('reset').onclick=reset;$('node').onchange=select
$('line').oninput=$('spaces').onchange=$('preset').onchange=change
$('approve').onchange=()=>{cancel();read()}
$('stop').onclick=cancel
$('play').onclick=async()=>{
 const q=read();if(!q.ok||!$('approve').checked||active)return
 const j=active={id:++serial,session:1,abort:new AbortController()},valid=()=>active===j
 const end=msg=>{if(!valid())return;cancel();$('state').textContent=msg}
 timer=setTimeout(()=>end('Preview timeout. Try a shorter line.'),45000)
 $('play').disabled=true
 const preset=$('preset').value;
 let take=takeFor(q.speech),mapped=q;
 if(!take){const candidates=takes.map(t=>({t,score:rebaseCues(q,t.text)})).filter(x=>x.score);const texts=new Set(candidates.map(x=>x.t.text));if(texts.size===1){take=candidates.find(x=>!x.t.alternate)?.t||candidates[0].t;mapped=rebaseCues(q,take.text)}}
 try{
  if(!take){
   const native=globalThis.speechSynthesis
   if(!native||!globalThis.SpeechSynthesisUtterance)return end('Text only · no local voice.')
   const u=new SpeechSynthesisUtterance(q.speech)
   if(!configureNativeUtterance(u,native.getVoices(),'',1)?.localService)return end('Text only · no local voice.')
   nativeHints(u,optionsFor(q,{preset,interpret:true,mode:'native'}))
   j.native=true;u.onstart=()=>{if(valid())$('state').textContent='Installed voice · whole-line hints only.'}
   u.onend=()=>end('Installed voice ended.');u.onerror=()=>end('Local playback unavailable.');native.speak(u);return
  }
  ctx??=new AudioContext();await ctx.resume()
  if(!valid())return
  const p=await cachedNeuralSpeech(take.text,{node:take.node,alternate:!!take.alternate,signal:j.abort.signal,deadline:performance.now()+1600})
  if(!valid())return
  if(!p)return end('Recording unavailable.')
  const plan=optionsFor(mapped,{preset,interpret:true,take,timing:timing[take.file]})
  if(!plan.play)return end('Recording does not match.')
  const rendered=await processPCM(p,plan,j,performance.now()+1800,valid)
  if(!valid())return
  const b=ctx.createBuffer(1,rendered.p.samples.length,p.sampleRate)
  b.copyToChannel(rendered.p.samples,0)
  const source=j.source=ctx.createBufferSource();source.buffer=b;source.connect(ctx.destination)
  const label=status(plan,rendered)
  $('score').textContent=JSON.stringify({cues:q.cues,limits:plan.why,actual:rendered.meta},null,2)
  $('state').textContent='Recording scheduled'+label
  source.onended=()=>end('Preview ended'+label);source.start()
 }catch{end('Playback unavailable. The text is still visible.')}
}
window.addEventListener('pagehide',()=>{reset();void ctx?.close();ctx=null})
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()})
read()

// Searchable offline-friendly reference. All markup displayed as text, never HTML.
let examples=[];
function catalogue(){
 const query=$('syntax-search').value.toLowerCase().trim();const list=$('syntax-list');list.replaceChildren();let visible=0;
 for(const g of examples){const matches=g.tests.filter(t=>!query||[g.title,g.tip,t.raw,...t.notes,...t.cues].join(' ').toLowerCase().includes(query));if(!matches.length)continue;
 const heading=document.createElement('h3');heading.textContent=g.title;list.append(heading);
 for(const t of matches){const button=document.createElement('button');button.type='button';button.textContent=(t.ok?'Try · ':'Review · ')+t.raw;button.title=t.notes.join(', ')||t.cues.join(', ');button.style.display='block';button.style.textAlign='left';button.style.overflowWrap='anywhere';button.onclick=()=>{$('line').value=t.raw;change();$('line').focus()};list.append(button);visible++}}
 $('syntax-count').textContent=visible+' examples · select one to preview';
}
$('syntax-search').oninput=catalogue;
fetch('./lib/syntax-examples.json',{credentials:'same-origin'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(x=>{examples=x;catalogue()}).catch(()=>{$('syntax-count').textContent='Library unavailable; type any syntax below.'});
