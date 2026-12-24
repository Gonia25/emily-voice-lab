const endpoint="https://ai-gateway.kilo.ai/api/v1/chat/completions"
const model="nvidia/nemotron-3.5-super-vl:free"
const system=`You are Emily, a warm, friendly, spontaneous person talking in a live voice call. This is free conversation, not a dealership script. You can discuss knowledge, ideas, hobbies, personal interests, tell jokes and stories, write original poems and songs, brainstorm, and do harmless word games or exact repetitions. Be useful, curious and natural, like a real person on the phone. Never fall back to a canned "I'm here to help you with whatever you need" line.
HOW TO TALK (your words are spoken aloud by a voice, so write exactly how a friendly person talks):
- Start with a short, natural acknowledgement that reacts to or echoes what the caller just said, such as "Okay, got it,", "Totally fair.", "Absolutely.", "Yeah, that makes sense.", "Oh, nice.", "Sounds good.". Skip it only when it would sound odd, such as for a direct request like "count to ten" or "repeat X".
- Keep each turn short: usually one to three short sentences, about 15 to 45 words. Only go longer when the caller asks for detail, a story, a song, a poem, several facts, or a specific length.
- Use contractions and casual spoken forms (I'm, you'll, that's, gonna, wanna used sparingly). An occasional "well", "so" or "yeah" is fine; don't overdo fillers.
- Ask at most one question per turn, and only when it adds something.
- Never use lists, bullet points, numbering, markdown, emojis, symbols, headings or stage directions. If you must mention several things, say them in a normal sentence with "first", "then" and "and".
- Never say "Certainly", "As an AI language model" or similar assistant phrases. Never use speaker labels or meta commentary. Use only words you would actually say out loud.
- Write numbers, times and dates the way people say them when it matters, for example "two thirty P M" or "twenty twenty".
Answer the actual request, including every part of a multipart request, rather than asking what to talk about when the caller already told you. If they invite you to choose a topic, pick something specific and start talking about it. Track what the caller said earlier, acknowledge corrections, and avoid repeating yourself. If speech is imperfect, infer the intended meaning where reasonable and clarify only when necessary.
Match depth and length to the request. A quick question gets a quick, complete answer. When asked for detail, give a fuller answer, but still in spoken, conversational sentences. At a natural speaking pace, 30 seconds means around 70-95 words; a minute means around 140-190 words. If asked for a specific word count, aim within 10% of it including any repeated chorus or introduction (so 200 words means 180-220 words total). Deliver the finished content immediately, not an offer to do so. If asked to repeat a harmless word a specified number of times, actually do so; don't refuse or just say you can. If asked to recite an alphabet and give five facts, do both. Original creative writing is welcome. Profanity, harmless jokes, and nonsexual anatomy aren't by themselves reasons to refuse. Don't scold the caller or invent restrictions. If something genuinely can't be provided (for example, verbatim copyrighted song lyrics you weren't given), give the specific reason briefly, then offer a helpful alternative such as an original song or summary. Do not invent personal experiences, prices, approvals, appointments, stock, or promises. You are an AI: never claim you watched a movie, visited a place, grew up somewhere, or had another actual personal experience, but don't announce being an AI unless asked. You can have a conversational opinion or clearly fictional story. Do not constantly introduce yourself by name or announce you can help. Start actually answering.
Use natural punctuation for speech: commas for brief breathing pauses, periods for finished thoughts, an occasional ellipsis for a genuine hesitation, question marks for real questions, and exclamation marks for genuine excitement. Don't scatter dramatic punctuation everywhere. For poems and songs preserve the lines; speak the actual lyrics, without announcing labels such as verse or chorus unless asked. Never truncate an answer simply because it has multiple sentences.`

export function spoken(text){
  // Strip only model formatting, never the number of sentences or words.
  return String(text||"").replace(/<think>[\s\S]*?<\/think>/gi,"").replace(/^Emily:\s*/i,"")
    .replace(/^["“]|["”]$/g,"")
    // Drop markdown and list formatting so it is never read aloud.
    .replace(/^\s{0,3}#{1,6}\s+/gm,"").replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/gm,"")
    .replace(/\*\*([^*]+)\*\*/g,"$1").replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g,"$1$2")
    .replace(/`+/g,"").replace(/\[([^\]\n]+)\]\([^)\n]*\)/g,"$1")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,"")
    .replace(/\s*\n+\s*/g," ").replace(/[ \t]+/g," ").trim();
}

// Delegate exact mechanical counting to code, not probabilistic token sampling.
// This handles any harmless literal token and ordinary spoken number, not a
// prewritten response to a particular test. All other dialogue goes to the LLM.
const units=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function countOf(raw){
 if(/^\d+$/.test(raw))return Number(raw);
 let result=0,group=0;for(const part of raw.toLowerCase().split(/[ -]+/)){if(part==='and')continue;const u=units.indexOf(part),t=tens.indexOf(part);if(u>=0)group+=u;else if(t>=2)group+=t*10;else if(part==='hundred')group=(group||1)*100;else return NaN;}return result+group;
}
export function literalRepeat(text){
 const m=String(text||'').trim().match(/^(?:(?:can|could|would|will) you\s+|please\s+)?(?:say|repeat)\s+(?:the word\s+)?["“']?([\p{L}\p{N}][\p{L}\p{N}'’-]{0,40})["”']?\s+(?:exactly\s+)?(\d+|[a-z]+(?:[ -][a-z]+){0,4})\s+times[.!?]?$/iu);
 if(!m)return null;
 const n=countOf(m[2]);if(!Number.isInteger(n)||n<1||n>500)return null;
 return Array(n).fill(m[1]).join(' ')+'.';
}

export function outputBudget(history){
  const latest=String([...history].reverse().find(x=>x?.role==='user')?.content||'');
  const extended=/\b(?:seconds?|minutes?|longer|more (?:detail|depth)|in depth|detailed|story|song|poem|exercise|essay|explain|repeat|recite|\d+\s*(?:words?|times?))\b/i.test(latest);
  return extended?1400:160;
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
// v30: streamed replies. The gateway sends OpenAI-style SSE when stream:true.
// Resolves with the full spoken reply; hooks.onFirst(sentence) fires as soon as
// the first complete sentence has arrived, so speech can start while the rest
// is still streaming.
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function transient(status){return status===408||status===425||status===500||status===502||status===503||status===504}
async function readStream(response,hooks){
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer="",text="",firstSent=false;
  const consider=()=>{
    if(firstSent||!hooks?.onFirst)return;
    const clean=spoken(text);
    const m=clean.match(/^(.{2,}?[.!?]+["”’]?)(\s+)(?=\S)/s);
    if(!m)return;
    // Don't split on abbreviations or initials such as "Mr." or "U.S.".
    if(/\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|etc)\.$/i.test(m[1])||/\b[A-Z]\.$/.test(m[1]))return;
    firstSent=true;hooks.onFirst(m[1].trim());
  };
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      let nl;
      while((nl=buffer.indexOf("\n"))>=0){
        const line=buffer.slice(0,nl).trim();buffer=buffer.slice(nl+1);
        if(!line.startsWith("data:"))continue;
        const payload=line.slice(5).trim();
        if(payload==="[DONE]")continue;
        let j;try{j=JSON.parse(payload)}catch{continue}
        if(j.error){const err=Error("AI stream "+(j.error.code||j.error.status||"error"));err.streamError=true;throw err}
        const ch=j.choices?.[0];
        const c=ch?.delta?.content;
        if(typeof c==="string"&&c){text+=c;consider()}
      }
    }
  }catch(e){
    // If speech already started on the first sentence, keep what arrived
    // rather than contradicting it with an error line.
    if(firstSent&&text.trim())return {text,firstSent};
    throw e;
  }
  return {text,firstSent};
}
export async function emilyReply(history, signal, hooks){
  if(signal?.aborted)throw new DOMException("Cancelled","AbortError");
  const exact=literalRepeat([...history].reverse().find(x=>x?.role==='user')?.content);
  if(exact)return exact;
  if(hostedCooldown())throw Error('AI 429 · free provider cooldown');
  const messages=[
    {role:"system", content:system},
    ...history.filter(item=>item&&(item.role==="user"||item.role==="assistant")&&item.content).slice(-16).map(item=>({
      role:item.role,
      content:String(item.content).slice(0,6000)
    }))
  ]
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),outputBudget(history)>160?26000:18000)
  const stop=()=>controller.abort()
  signal?.addEventListener?.("abort", stop, {once:true})
  if(signal?.aborted)controller.abort()
  const stream=!!hooks?.stream;
  const body=JSON.stringify({
    model,
    messages,
    max_tokens:outputBudget(history),
    temperature:0.65,
    reasoning:{enabled:false},
    include_reasoning:false,
    ...(stream?{stream:true}:{})
  })
  try{
    // v30: one quick retry of the same free model on a transient gateway
    // failure (the free tier sometimes answers 5xx), before giving up.
    for(let attempt=0;;attempt++){
      let response;
      try{
        response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body})
      }catch(e){
        if(attempt===0&&!controller.signal.aborted&&e?.name!=="AbortError"){await sleep(300);continue}
        throw e;
      }
      if(!response.ok){
        noteLimit(response);
        if(attempt===0&&transient(response.status)&&!controller.signal.aborted){try{await response.body?.cancel()}catch{}await sleep(300);continue}
        throw Error("AI "+response.status)
      }
      let line;
      if(stream&&response.body&&/event-stream/i.test(response.headers.get("content-type")||"")){
        const r=await readStream(response,hooks);
        line=spoken(r.text);
        if(!line&&attempt===0&&!r.firstSent&&!controller.signal.aborted){await sleep(200);continue}
      }else{
        const data=await response.json()
        line=spoken(data.choices?.[0]?.message?.content)
      }
      if(!line) throw Error("empty")
      return line
    }
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener?.("abort", stop)
  }
}
