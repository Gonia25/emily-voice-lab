// Optional owner-computer inference. No provider cookies, no cloud API, no
// model download. A user must explicitly supply the private tailnet endpoint
// and per-process token. Neither value is written to browser storage.
const MODEL='Qwen3-4B-Instruct-2507 Q4_K_M';
export function pairOrigin(input){
 const u=new URL(String(input).trim());
 if(u.protocol!=='https:'||!u.hostname.endsWith('.ts.net')||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash)throw Error('Use the private https://computer.tailnet.ts.net address');
 return u.origin;
}
export async function connectPair({endpoint,token,approved,fetcher=globalThis.fetch,signal}={}){
 if(approved!==true)throw Error('Confirm private practice text connection');
 const origin=pairOrigin(endpoint);
 let key=String(token||'').trim();
 if(!/^[A-Za-z0-9_-]{32,128}$/.test(key))throw Error('Enter the companion access code');
 let closed=false;
 async function call(path,payload,timeout,callerSignal){
   if(closed||!key)throw Error('Companion disconnected');
   const ctl=new AbortController(),cancel=()=>ctl.abort();
   const timer=setTimeout(cancel,Math.min(15000,Math.max(500,timeout||5000)));
   try{
    if(callerSignal?.aborted)throw new DOMException('Cancelled','AbortError');
    callerSignal?.addEventListener('abort',cancel,{once:true});
    const response=await fetcher(origin+path,{
      method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},
      body:JSON.stringify(payload),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:ctl.signal
    });
    if(!response.ok){if(response.status===401||response.status===403){closed=true;key=''}throw Error('Companion unavailable ('+response.status+')')}
    const data=await response.json();return data;
   }finally{clearTimeout(timer);callerSignal?.removeEventListener('abort',cancel)}
 }
 const check=await call('/health',{},3500,signal);
 if(check?.protocol!==1||check?.model!==MODEL||check?.ready!==true)throw Error('Wrong companion version or model not ready');
 return {get ready(){return !closed},modelId:MODEL,backend:'paired',unload(){closed=true;key=''},
  chat:{completions:{async create(req){
   // The server accepts bounded text prompts only. Do not send history/audio
   // directly, browser identifiers, secrets, or the full pathway document.
   const messages=req.messages;
   if(!Array.isArray(messages)||messages.length<1||messages.length>4||
    messages.some(m=>!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>2500)||
    JSON.stringify(messages).length>6000)throw Error('Invalid companion prompt');
   const data=await call('/generate',{messages,max_tokens:Math.min(96,Math.max(4,Number(req.max_tokens)||36)),temperature:Math.min(1,Math.max(0,Number(req.temperature)||0)),top_p:.88},req.timeoutMs,req.signal);
   if(typeof data?.text!=='string'||data.text.length>500||data.finish_reason!=='stop')throw Error('Incomplete companion reply');
   req.onFirstToken?.();
   return {choices:[{message:{role:'assistant',content:data.text},finish_reason:'stop'}]};
  }}}
 };
}
