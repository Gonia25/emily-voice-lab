// A quiet, local connection cue: no network or separate AudioContext.
export function connectionTone(ctx){
  if(!ctx?.createOscillator||!ctx?.createGain||ctx.state!=='running')return {done:Promise.resolve(),cancel(){}};
  let timer,resolve,finished=false,gain,osc=[];
  const done=new Promise(r=>resolve=r);
  const cancel=()=>{
    if(finished)return;finished=true;clearTimeout(timer);
    for(const o of osc){try{o.stop()}catch{}try{o.disconnect()}catch{}}
    try{gain?.disconnect()}catch{}resolve();
  };
  try{
    const t=ctx.currentTime;
    gain=ctx.createGain();gain.connect(ctx.destination);
    const p=gain.gain;
    p.setValueAtTime(0,t);
    p.linearRampToValueAtTime(.035,t+.042);
    p.setValueAtTime(.035,t+.22);
    p.linearRampToValueAtTime(.001,t+.31);
    p.setValueAtTime(.001,t+.40);
    p.linearRampToValueAtTime(.027,t+.44);
    p.linearRampToValueAtTime(0,t+.65);
    osc=[440,480].map(f=>{const o=ctx.createOscillator();o.type='sine';o.frequency.value=f;o.connect(gain);o.start(t);o.stop(t+.66);return o});
    osc[0].onended=cancel;
    timer=setTimeout(cancel,740);
  }catch{cancel()}
  return {done,cancel};
}
