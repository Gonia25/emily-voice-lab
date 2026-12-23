// A delivery plan is audio-only: it cannot change the call's words or route.
// Let the neural model read complete thought groups, and only add explicit
// timing/pace where punctuation or reviewed authored cues warrant it.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const style={original:1,persuasive:1.025,energetic:1.07,empathetic:.96,soft:.92,confident:.985};
const affect={calm:.96,empathetic:.94,confident:1,energetic:1.08,soft:.91,lift:1.04};
const hasText=s=>/[\p{L}\p{N}]/u.test(s);
const sentence=/[.!?]+[”"’']?\s+|…+\s+|\n+/gu;
const abbr=/(?:\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|e\.g|i\.e)|\b[A-Z])\.$/i;
const empathy=/\b(?:sorry|take your time|no rush|i understand|that sounds|i can imagine|gently|unfortunately)\b/i;
const happy=/\b(?:fantastic|wonderful|exciting|amazing|congratulations|great news|excellent)\b/i;
function natural(t){
 // The fallback split is always at whitespace; no text is discarded.
 const out=[];for(const m of t.matchAll(sentence)){
  const mark=m[0].trim(),end=m.index+mark.length;
  if(mark==='.'&&abbr.test(t.slice(0,end)))continue;
  if(hasText(t.slice(0,end)))out.push({at:end,kind:/\.{2,}|…/.test(mark)?'ellipsis':mark?'sentence':'line'});
 }
 for(const m of t.matchAll(/\s+[—–]\s+|[;:]\s+|\.{2,}|…+/gu)){
  const p=m[0].trim();if(p&&hasText(t.slice(0,m.index)))out.push({at:m.index+m[0].trimEnd().length,kind:/\.{2,}|…/.test(p)?'ellipsis':'clause'});
 }
 return out;
}
// v29: the first unit is the first sentence (fast first audio); later units merge
// whole sentences up to about 300 characters so the voice reads natural thoughts.
export const PACE=1.45;
// Kokoro speeds up faster than Piper for the same speed value (measured).
export const PACE_KOKORO=1.25;
export function deliveryPlan(text,{preset='original',cues=[],maxChars=300,firstMaxChars=170,pace=PACE}={}){
 const raw=String(text||'');if(!raw.trim())return [];
 const cuts=natural(raw);for(const q of cues){
  if(q.kind==='pause'&&q.a>0&&q.a<raw.length&&q.value?.ms>=100)cuts.push({at:q.a,kind:q.value.fixed?'explicit':q.value.why==='ellipsis'?'ellipsis':'cue',ms:q.value.ms});
  if(['style','prosody'].includes(q.kind)&&q.b-q.a>=12)for(const at of [q.a,q.b])if(at>=12&&at<=raw.length-12&&(/\s/.test(raw[at]||'')||/\s/.test(raw[at-1]||'')))cuts.push({at,kind:'scope'});
 }
 cuts.sort((a,b)=>a.at-b.at);const parts=[];let start=0;
 while(start<raw.length){
  while(/\s/u.test(raw[start]||'')&&start<raw.length)start++;
  if(start>=raw.length)break;
  const first=parts.length===0;
  const limit=Math.min(raw.length,start+(first?Math.min(firstMaxChars,maxChars):maxChars));
  let eligible=cuts.filter(c=>c.at>start&&c.at<=limit&&hasText(raw.slice(start,c.at)));
  const isStrong=c=>['sentence','ellipsis','explicit','cue','scope','line'].includes(c.kind)&&(c.at-start>=12||['explicit','scope','ellipsis'].includes(c.kind));
  // Later units take the LAST sentence end that fits, merging short sentences.
  const strongs=eligible.filter(isStrong);
  let strong=first?strongs[0]:strongs.at(-1);
  // Never merge across an authored pause or a line break.
  if(!first&&strong){const hard=strongs.find(c=>['explicit','cue','line'].includes(c.kind));if(hard&&hard.at<strong.at)strong=hard;}
  let selected=strong||(limit<raw.length?eligible.at(-1):null);
  // Don't split a small interjection from its answer unless there is an actual pause.
  let end=selected?.at||limit;
  if(!selected&&end<raw.length&&!/\s/.test(raw[end]||'')){let at=raw.lastIndexOf(' ',end);if(at>start)end=at;}
  if(end<=start)end=limit;
  let line=raw.slice(start,end).trim();if(!line){start=end;continue}
  const neighbors=cues.filter(q=>q.a<end&&q.b>start),bound=cues.filter(q=>q.kind==='pause'&&Math.abs(q.a-end)<=1);
  let rate=(style[preset]||1)*pace, pitch=0,gain=0,focus=[];
  if(empathy.test(line)){rate*=.94;pitch-=.25;gain-=.6;}else if(happy.test(line)){rate*=1.045;pitch+=.45;gain+=.8;}
  if(/[!?][”"’']?$/.test(line)){if(line.includes('!')){rate*=1.035;pitch+=.3;gain+=.7;}else rate*=.985;}
  if(/\.{2,}|…/.test(line))rate*=.96;
  for(const q of neighbors){
   if(q.kind==='style')rate*=affect[q.value]||1;
   if(q.kind==='prosody'){rate*=q.value.rate||1;pitch+=q.value.pitchST||0;gain+=q.value.gainDb||0;}
   if(q.kind==='focus'){const from=Math.max(start,q.a)-start,to=Math.min(end,q.b)-start;if(to>from)focus.push({from:from/line.length,to:to/line.length,gain:clamp(q.value,-1.2,2.1)});}
  }
  const terminal=neighbors.filter(q=>q.kind==='terminal').at(-1);
  // Native punctuation supplies the main contour. Only explicit repeated
  // punctuation or authored controls get a small additional bend.
  let bend=terminal?.value?.endST&&Math.abs(terminal.value.endST)>.6?terminal.value.endST*.6:/\?{2,}[”"’']?$/.test(line)?.6:0;
  // v29: short joins. The neural voice already leaves its own breath at sentence ends.
  let pause=selected?.kind==='ellipsis'?160:selected?.kind==='sentence'?60:selected?.kind==='clause'?40:selected?.kind==='line'?90:0;
  for(const q of bound)pause=Math.max(pause,q.value.ms||0);
  if(selected?.ms)pause=Math.max(pause,selected.ms);
  if(end>=raw.length)pause=0;
  const explicit=bound.some(q=>q.value.fixed)||selected?.kind==='explicit';
  // v29: no pitch shifts or end-of-phrase pitch bends; pace comes from the model's own speed.
  parts.push({text:line,rate:clamp(rate,.8,1.8),pitch:0,bend:0,gain:clamp(gain,-3,3),pause:clamp(pause,0,750),explicit,focus});
  start=end;
 }
 return parts;
}
// Clip quiet tails to the intended pause rather than adding silence on top of it.
// Keep the neural ending itself intact; never cut through an audible phoneme.
export function phraseGap(clip,ms,explicit=false){
 const {sampleRate:sr,samples:x}=clip;if(!ms||!x?.length)return clip;
 const block=Math.round(sr*.01),guard=Math.round(sr*.035);let end=x.length;
 while(end-block>guard){let sum=0;for(let i=end-block;i<end;i++)sum+=x[i]*x[i];if(Math.sqrt(sum/block)>.0025)break;end-=block;}
 if(end===x.length)return {...clip,samples:append(x,Math.round(sr*ms/1000))};
 const target=Math.round(sr*ms/1000),quiet=x.length-end;
 if(!explicit&&Math.abs(quiet-target)<=Math.round(sr*.08))return clip;
 return {...clip,samples:append(x.subarray(0,Math.min(x.length,end+guard)),Math.max(0,target-guard))};
}
function append(x,n){let out=new Float32Array(x.length+Math.max(0,n));out.set(x);return out}

// With no trusted word timestamps, use a soft relative envelope rather than
// splitting a short stressed word into a separate (unnatural) utterance.
export function focusHints(clip,part){const duration=clip.samples.length*1000/clip.sampleRate;return (part.focus||[]).map(q=>({startMs:clamp(q.from,0,1)*duration,endMs:clamp(q.to,0,1)*duration,gainDb:q.gain})).filter(q=>q.endMs-q.startMs>=35);}
