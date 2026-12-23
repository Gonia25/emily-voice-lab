// Lab DSP for complete mono clauses. Run on a copy in a Worker.
// Ratios, semitones, dB and source-relative milliseconds are distinct.
const preset=(rate,pitchST,endST,gainDb,pauseScale)=>Object.freeze({rate,pitchST,endST,gainDb,pauseScale})
export const PRESETS=Object.freeze({
 original:preset(1,0,0,0,1),persuasive:preset(1.025,.32,-.35,.6,.94),
 energetic:preset(1.07,.85,.65,1.2,.82),empathetic:preset(.96,.18,-.45,-.5,1.16),
 soft:preset(.93,-.55,-.65,-2,1.22),confident:preset(.985,-.32,-.8,.45,1.08)
})
const clip=(v,a,b)=>Math.max(a,Math.min(b,v))
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const num=(v,f=0)=>typeof v==='number'&&Number.isFinite(v)?v:f
const list=v=>Array.isArray(v)?v.slice(0,8):[]
const peak=x=>{let a=0;for(let i=0;i<x.length;i++)a=Math.max(a,Math.abs(x[i]));return a}
function energyEnd(x,sr,pk){
 const w=Math.round(sr*.008),gate=Math.max(.003,pk*.03)**2
 for(let i=x.length;i>=w;i-=w){
  let sum=0
  for(let j=i-w;j<i;j++)sum+=x[j]*x[j]
  if(sum>w*gate)return i
 }
 return 0
}
// Reduce high-frequency folding on positive shifts. Symmetric 31-tap FIR.
function guardBand(x,st){
 if(st<=.5)return x
 const fc=.46/2**(st/12),h=new Float64Array(31),out=new Float32Array(x.length)
 let norm=0
 for(let j=0;j<31;j++){
  const t=j-15,w=.5+.5*Math.cos(Math.PI*t/15)
  norm+=h[j]=w*(t===0?2*fc:Math.sin(2*Math.PI*fc*t)/(Math.PI*t))
 }
 for(let i=0;i<x.length;i++){
  let y=0
  for(let j=Math.max(0,15-i);j<Math.min(31,x.length+15-i);j++)y+=h[j]*x[i+j-15]
  out[i]=y/norm
 }
 return out
}
// Variable resampling moves pitch and formants. Track the warped coordinate
// for each nominal output hop so WSOLA can restore the requested pace.
function resample(x,sr,rate,st,bend,end,hop,n){
 const count=Math.ceil(n/hop)+1,anchor=new Int32Array(count)
 if(!st&&!bend){
  for(let j=0;j<count;j++)anchor[j]=Math.round(j*hop*rate)
  return [x,anchor]
 }
 x=guardBand(x,Math.max(st,st+bend))
 const y=new Float32Array(Math.ceil(x.length*1.157)+4)
 const tail=Math.min(.30*sr,.50*end),start=end-tail
 let ip=0,k=0,j=0,base=2**(st/12)
 while(ip<x.length){
  if(j<count&&ip>=j*hop*rate)anchor[j++]=k
  const i=Math.floor(ip),u=ip-i
  const a=x[i-1]||0,b=x[i],c=x[i+1]||0,d=x[i+2]||0
  y[k++]=b+.5*u*((c-a)+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)))
  ip+=bend&&ip>=start?2**((st+bend*smooth((ip-start)/tail))/12):base
 }
 while(j<count)anchor[j++]=k
 return [y.subarray(0,k),anchor]
}
function bestLag(x,y,target,at,w,span,dec){
 const lo=Math.max(-span,-target),hi=Math.min(span,x.length-target-w)
 if(lo>=hi)return 0
 let score=-Infinity,best=0,xx=0
 for(let j=0;j<w;j+=dec)xx+=y[at+j]**2
 if(xx<1e-6)return 0
 function consider(d){
  let xy=0,yy=0
  for(let j=0;j<w;j+=dec){
   const v=x[target+d+j];xy+=y[at+j]*v;yy+=v*v
  }
  const s=xy/Math.sqrt(1e-14+yy*xx)-.085*(d/span)**2
  if(s>score){score=s;best=d}
 }
 consider(0)
 for(let d=lo;d<=hi;d+=dec)consider(d)
 const center=best
 for(let d=Math.max(lo,center-dec);d<=Math.min(hi,center+dec);d++)consider(d)
 return best
}
function retime(x,sr,rate,st,bend,end){
 if(rate===1&&!st&&!bend)return x.slice()
 const n=Math.round(x.length/rate),hop=Math.round(sr*.020)
 const [z,anchors]=resample(x,sr,rate,st,bend,end,hop,n)
 const span=Math.round(.007*sr),dec=Math.max(1,Math.round(sr/6000))
 const y=new Float32Array(n),win=Float32Array.from({length:hop},(_,i)=>smooth(i/hop))
 for(let j=0,at=0;at<n;at+=hop,j++){
  const w=Math.min(hop,n-at)
  let target=anchors[j]
  if(at+2*hop>=n)target=Math.max(0,z.length-(n-at))
  const lag=j&&at+2*hop<n?bestLag(z,y,target,at,w,span,dec):0
  const src=target+lag
  for(let i=0;i<w;i++){
   const u=j?win[i]:1
   y[at+i]+=u*((z[src+i]||0)-y[at+i])
  }
  for(let i=hop;i<2*hop&&at+i<n;i++)y[at+i]=z[src+i]||0
 }
 return y
}
// An energy trough cannot certify a word boundary. Supply trusted timings.
function quiet(x,t,sr){
 if(t===0||t===x.length)return t
 const half=Math.round(.004*sr),step=Math.round(.001*sr),limit=Math.round(.025*sr)
 for(let d=0;d<=limit;d+=step){
  for(const a of [t-d,t+d]){
   if(a<half||a+half>x.length)continue
   let sum=0
   for(let i=a-half;i<a+half;i++)sum+=x[i]*x[i]
   if(sum/(2*half)<=.006**2)return a
  }
 }
 return -1
}
function silence(x,sr,rate,events,scale,meta){
 const insertions=[]
 for(const e of events){
  if(!(num(e?.durationMs)>0)||!Number.isFinite(e?.atMs)||e.atMs<0||e.atMs>meta.sourceMs+.03){meta.skippedPauses++;continue}
  const at=quiet(x,clip(Math.round(e.atMs*sr/(1000*rate)),0,x.length),sr)
  if(at<0){meta.skippedPauses++;continue}
  const duration=clip(e.durationMs*(e.fixed===true?1:scale),0,750)
  if(duration<20){meta.skippedPauses++;continue}
  // Adjacent pause commands at one boundary compete by maximum, never sum.
  const item=insertions.find(v=>Math.abs(v.at-at)<.045*sr)
  if(item)item.n=Math.max(item.n,Math.round(duration*sr/1000))
  else insertions.push({at,n:Math.round(duration*sr/1000)})
 }
 insertions.sort((a,b)=>a.at-b.at)
 let count=0
 for(const event of insertions){
  event.n=Math.min(event.n,Math.round(sr*1.8)-count)
  if(event.n<.020*sr){event.n=0;meta.skippedPauses++}
  count+=event.n
 }
 if(!count)return x
 let before=0,offset=0;const y=new Float32Array(x.length+count)
 for(const {at,n} of insertions){
  if(!n)continue
  const edge=Math.round(.004*sr)
  for(let i=0;i<edge;i++){
   const w=smooth(i/edge)
   if(at>i)x[at-1-i]*=w
   if(at+i<x.length)x[at+i]*=w
  }
  meta.pauses.push({atOutputMs:(at+offset)*1000/sr,addedMs:n*1000/sr})
  y.set(x.subarray(before,at),before+offset);before=at;offset+=n
 }
 y.set(x.subarray(before),before+offset)
 return y
}
export function renderPCM(samples,sampleRate,opts={}){
 const sr=sampleRate
 if(!(samples instanceof Float32Array)||!Number.isInteger(sr)||sr<16000||sr>48000||
    !samples.length||samples.length>12*sr)throw RangeError('Expected a mono clause up to 12 s at 16–48 kHz')
 const initialPeak=peak(samples)
 if(!Number.isFinite(initialPeak)||initialPeak>1)throw RangeError('Invalid normalized PCM')
 if(!opts||typeof opts!=='object')opts={}
 const id=typeof opts.preset==='string'&&Object.hasOwn(PRESETS,opts.preset)?opts.preset:'original'
 const base=PRESETS[id],sourceMs=samples.length*1000/sr,short=sourceMs<120
 const rate=short?1:clip(base.rate*num(opts.rate,1),.88,1.14)
 const pitchST=short?0:clip(base.pitchST+num(opts.pitchST),-1.5,1.5)
 const end=energyEnd(samples,sr,initialPeak)
 const endST=short||end<.10*sr?0:clip(clip(num(opts.endST,base.endST),-2,2),-2.5-pitchST,2.5-pitchST)
 const gainDb=clip(base.gainDb+num(opts.gainDb),-3,3)
 const emphasis=list(opts.emphasis),events=list(opts.pauses)
 const meta={preset:id,sourceMs,rate,pitchST,endST,gainDb,activeEndMs:end*1000/sr,
  initialPeak,emphasis:[],pauses:[],skippedPauses:0,trimDb:0,short,bypass:false}
 if(rate===1&&!pitchST&&!endST&&!gainDb&&!emphasis.length&&!events.length){
  return {samples,sampleRate,meta:{...meta,outputMs:sourceMs,peak:initialPeak,bypass:true}}
 }
 let x=retime(samples,sr,rate,pitchST,endST,end)
 const env=emphasis.length?new Float32Array(x.length):null
 for(const e of emphasis){
  if(!Number.isFinite(e?.startMs)||!Number.isFinite(e?.endMs)||e.startMs<0||e.endMs>sourceMs+.03||e.endMs-e.startMs<35)continue
  const from=Math.round(e.startMs*sr/(1000*rate)),to=Math.min(x.length,Math.round(e.endMs*sr/(1000*rate)))
  const gain=clip(num(e.gainDb),-3,3),fade=Math.min(.015*sr,(to-from)/2)
  for(let i=from;i<to;i++)env[i]+=gain*smooth(Math.min(i-from,to-i)/fade)
  meta.emphasis.push({startMs:e.startMs,endMs:e.endMs,gainDb:gain})
 }
 const scalar=10**(gainDb/20)
 for(let i=0;i<x.length;i++)x[i]*=env&&env[i]?10**(clip(gainDb+env[i],-4,4)/20):scalar
 if(events.length)x=silence(x,sr,rate,events,base.pauseScale,meta)
 const pk=peak(x)
 if(pk>.89){
  const trim=.89/pk;meta.trimDb=20*Math.log10(trim)
  for(let i=0;i<x.length;i++)x[i]*=trim
 }
 return {samples:x,sampleRate,meta:{...meta,peak:peak(x),outputMs:x.length*1000/sr}}
}
