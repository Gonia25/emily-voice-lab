// Memory protection for iOS/WebKit, touch iPad desktop user agents and a prior interrupted call.
export function lowMemoryProfile(nav={}, interrupted=false){
 const ua=String(nav.userAgent||''), platform=String(nav.platform||'');
 const appleTouch=/iPad|iPhone|iPod/i.test(ua)||(/Mac/i.test(platform||ua)&&Number(nav.maxTouchPoints)>1);
 return {safe:!!interrupted||appleTouch||(Number(nav.deviceMemory)>0&&Number(nav.deviceMemory)<=4),appleTouch,recovered:!!interrupted};
}
export function allowedMobileModel(id){return id==='mobile'||id==='script'||id==='paired'||id==='gguf350'||id==='gguf1200'||id==='kilo-lightning'}
export function selectMobileModel(saved,crashed=false){return crashed?'script':['mobile','script','gguf350','gguf1200'].includes(saved)?saved:'gguf350'}
export const crashKey='emily.runtime.active.v13';
