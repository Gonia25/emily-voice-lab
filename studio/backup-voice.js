// The compact fallback is warmed once in its own worker, independent of
// the optional neural engine and never blocks the microphone worklet.
let worker,ready,serial=0;
const pending=new Map();
function reset(reason){worker?.terminate();worker=null;ready=null;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error(reason))}pending.clear()}
export function warmBackupVoice(){
 if(ready)return ready;
 ready=new Promise((resolve,reject)=>{
  try{
   const w=worker=new Worker(new URL('./backup-voice-worker.js?v=21',import.meta.url),{type:'module'});
   const timer=setTimeout(()=>{reset('Backup voice load timed out');reject(Error('Backup voice load timed out'))},18000);
   w.onmessage=({data})=>{
    if(worker!==w)return;
    if(data?.ready){clearTimeout(timer);resolve(true);return}
    const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);
    data.error?p.reject(Error(data.error)):p.resolve(data.wav);
   };
   w.onerror=e=>{clearTimeout(timer);reset('Backup worker failed');reject(Error(e.message||'Backup worker failed'))};
  }catch(e){reset('Backup voice unavailable');reject(e)}
 });
 return ready;
}
export async function renderBackupVoice(text,rate=1,signal){
 await warmBackupVoice();
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
 const id=++serial;
 return new Promise((resolve,reject)=>{
  let abort;
  const finish=(fn,v)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);pending.delete(id);fn(v)};
  abort=()=>finish(reject,new DOMException('Cancelled','AbortError'));
  const timer=setTimeout(()=>finish(reject,Error('Backup voice synthesis timed out')),3500);
  pending.set(id,{resolve:v=>finish(resolve,v),reject:v=>finish(reject,v),timer});
  signal?.addEventListener('abort',abort,{once:true});
  try{worker.postMessage({id,text,rate})}catch(e){finish(reject,e)}
 });
}
