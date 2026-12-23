// Optional, explicitly consented fictional-practice mode. No account or payment credentials.
import {decodingRequest,visibleAnswer,notify} from './model-contract.js';
const endpoint='https://ai-gateway.kilo.ai/api/v1/chat/completions';
export const hostedModel='nvidia/nemotron-3.5-lightning:free';
export async function connectCloud({approved,signal,onUnavailable}={}){
 if(!approved)throw Error('Cloud practice requires consent.');
 let closed=false,busy=false,job,ready=false;
 const unload=()=>{closed=true;ready=false;job?.abort();signal?.removeEventListener('abort',unload)};
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError');signal?.addEventListener('abort',unload,{once:true});
 const send=async(req,probe=false)=>{
  if(closed||busy||(!probe&&!ready))throw Error('Cloud model unavailable');
  if(!probe&&!req.creative)throw Error('Cloud is for fictional dialogue generation only');
  const {messages,max_tokens,temperature,top_p,choiceCodes}=decodingRequest(req);
  if(!Array.isArray(messages)||messages.some(m=>!['system','user','assistant'].includes(m.role)||typeof m.content!=='string')||JSON.stringify(messages).length>6000)throw Error('Cloud practice prompt too large');
  busy=true;job=new AbortController();const timeout=setTimeout(()=>job?.abort(),Math.min(14000,Math.max(800,req.timeoutMs??12000)));
  const cancel=()=>job?.abort();req.signal?.addEventListener('abort',cancel,{once:true});
  try{
   const response=await fetch(endpoint,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},signal:job.signal,body:JSON.stringify({model:hostedModel,messages,max_tokens:Math.min(128,Math.max(64,max_tokens)),temperature,top_p:top_p??.9,reasoning:{enabled:false},include_reasoning:false,stream:false})});
   if(!response.ok){if(response.status===429||response.status===402||response.status===403){ready=false;notify(onUnavailable,response.status===429?'Free cloud model rate limited. Select local AI or try again later.':'Free provider unavailable. No paid fallback.');}throw Error('Free cloud model HTTP '+response.status)}
   const data=await response.json();const choice=data.choices?.[0];if(!choice)throw Error('No cloud answer');
   const content=visibleAnswer(choice.message?.content,choice.finish_reason,choiceCodes);notify(req.onFirstToken);
   return {choices:[{message:{role:'assistant',content},finish_reason:'stop'}],usage:data.usage};
  }finally{clearTimeout(timeout);req.signal?.removeEventListener('abort',cancel);job=null;busy=false}
 };
 try{const t=performance.now();const probe=await send({messages:[{role:'system',content:'Respond with exactly one word: READY.'},{role:'user',content:'Say READY.'}],max_tokens:12,temperature:0,timeoutMs:10000},true);if(!/^ready[.!]?$/i.test(probe.choices[0].message.content))throw Error('AI readiness reply was invalid');ready=true;
  return {backend:'cloud',modelId:'kilo-lightning',get ready(){return ready&&!busy&&!closed},get busy(){return busy},get retired(){return !ready||closed},probeMs:Math.round(performance.now()-t),unload,chat:{completions:{create:send}}};
 }catch(e){unload();throw e}
}
