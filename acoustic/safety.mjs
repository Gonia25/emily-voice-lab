// The local renderer occasionally exceeds full scale. Condition its trusted
// raw float result before PCM16 conversion, caching or the normal DSP input.
// Never use this to promote malformed or untrusted data into accepted audio.
export function conditionNeural(x,sr){
 if(!(x instanceof Float32Array)||sr!==24000||!x.length||x.length>12*sr)throw Error('Invalid neural clause')
 let peak=0
 for(const v of x)peak=Math.max(Math.abs(v),peak)
 if(!Number.isFinite(peak)||peak>2)throw Error('Invalid neural scale')
 const linear=peak>.89?.89/peak:1
 return {samples:linear===1?x:x.map(v=>v*linear),sourcePeak:peak,trimDb:20*Math.log10(linear)}
}
