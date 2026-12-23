const endpoint="https://ai-gateway.kilo.ai/api/v1/chat/completions"
const model="nvidia/nemotron-3.5-lightning:free"
const system=`You are Emily, live on a phone call. You are not reading a script.
The call opened with exactly: "Hello, this is Emily. How can I help you?"
Write the way a person talks. Prefer one concise, complete sentence, normally 8–22 words; a second only when useful. Answer directly, no filler. Use contractions. Use a comma where you would breathe, and a question mark when you are asking. No ellipses, no stage directions, no lists.
Answer what they actually asked, including general questions. Do not drag them back to a car script unless they brought up a vehicle.
Never say you missed it. Never ask them to say something another way unless their message is empty.
Do not invent prices, approvals, appointments, stock, or promises.
If they are sexual or explicit, refuse in one short sentence and ask what they need. Do not repeat their wording.
Output only the words you would speak. No labels, no quotes, no markdown.`

function spoken(text){
  let line=String(text||"").replace(/<think>[\s\S]*?<\/think>/gi,"").replace(/^Emily:\s*/i,"").trim()
  line=line.replace(/^["“]|["”]$/g,"").trim()
  if(!line) return ""
  if((line.match(/"/g)||[]).length%2)line=line.replace(/"/g,"")
  const parts=line.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0,2)
  line=parts.join(" ")
  if(!/[.!?]$/.test(line)) line+="."
  if(line.length>420) line=line.slice(0,420).replace(/\s+\S*$/,"")+"."
  return line
}

// Warm the existing free model once per page/session. This is a fixed,
// non-personal probe, never user audio or conversation history. It runs
// during the ring / greeting, never on a response's critical path.
let warmAt=0,warmJob,providerUntil=0;
function noteLimit(response){
 if(response.status!==429)return;
 const header=response.headers.get('Retry-After');
 const seconds=Number(header);
 const delay=header&&Number.isFinite(seconds)?seconds*1000:header?(Date.parse(header)-Date.now()):30000;
 providerUntil=Date.now()+Math.max(1000,Math.min(Number.isFinite(delay)?delay:30000,300000));
}
export function hostedCooldown(){return Math.max(0,providerUntil-Date.now())}

export function warmFreeAI(){
 if(warmJob||hostedCooldown()||Date.now()-warmAt<300000)return warmJob;
 warmAt=Date.now();
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),5000);
 warmJob=fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},signal:ctl.signal,
   body:JSON.stringify({model,messages:[{role:"user",content:"Say ready."}],max_tokens:5,temperature:0,reasoning:{enabled:false},include_reasoning:false})})
  .then(r=>{noteLimit(r);return r.ok?r.json():null}).catch(()=>null).finally(()=>{clearTimeout(timer);warmJob=null});
 return warmJob;
}
export async function emilyReply(history, signal){
  if(hostedCooldown())throw Error('AI 429 · free provider cooldown');
  const messages=[
    {role:"system", content:system},
    ...history.filter(item=>item&&(item.role==="user"||item.role==="assistant")&&item.content).slice(-16).map(item=>({
      role:item.role,
      content:String(item.content).slice(0,800)
    }))
  ]
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),14000)
  const stop=()=>controller.abort()
  signal?.addEventListener?.("abort", stop, {once:true})
  if(signal?.aborted)controller.abort()
  try{
    const response=await fetch(endpoint,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      signal:controller.signal,
      body:JSON.stringify({
        model,
        messages,
        max_tokens:76,
        temperature:0.7,
        reasoning:{enabled:false},
        include_reasoning:false
      })
    })
    if(!response.ok){noteLimit(response);throw Error("AI "+response.status)}
    const data=await response.json()
    const line=spoken(data.choices?.[0]?.message?.content)
    if(!line) throw Error("empty")
    return line
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener?.("abort", stop)
  }
}
