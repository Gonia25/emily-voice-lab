// Device speech synthesis uses installed/browser voices without downloading a site model.
// Select quality first, then a warm familiar female English voice; the user's choice wins.
const FEMALE=[
 [/\bava\b/i,150], [/\bzoe\b/i,145], [/\bsamantha\b/i,140],
 [/\ballison\b/i,135], [/\bsusan\b/i,132], [/\bserena\b/i,128],
 [/\bkaren\b/i,126], [/\bmoira\b/i,123], [/\bfiona\b/i,120],
 [/\bjenny\b/i,145], [/\baria\b/i,147], [/\bmichelle\b/i,137],
 [/\bsonia\b/i,135], [/\bnancy\b/i,133], [/\bzira\b/i,128],
 [/google us english/i,138], [/google uk english female/i,132],
 [/\bfemale\b/i,100],
];
function english(v){return /^en(?:[-_]|$)/i.test(v?.lang||"")}
export function nativeVoiceScore(v){
 if(!english(v))return -Infinity;
 const id=(v.name||"")+" "+(v.voiceURI||"");
 let score=0, known=FEMALE.find(([rx])=>rx.test(id));
 if(known)score+=known[1];
 // Safari voice URIs can expose quality when the display name doesn't.
 if(/premium|natural|neural/i.test(id))score+=95;
 else if(/enhanced|\.enhanced\./i.test(id))score+=75;
 else if(/siri/i.test(id))score+=30;
 if(/\ben[-_]US\b/i.test(v.lang))score+=25;
 if(v.localService)score+=5;
 if(v.default)score+=2;
 if(/\bmale\b|\balex\b|\bdaniel\b|\bfred\b|\btom\b|\bjorge\b|\blee\b|\bdavid\b|\bmark\b|\bguy\b/i.test(id))score-=160;
 if(/compact|espeak|novelty|whisper|bells|zarvox|trinoids|bad news|good news|boing|bubbles|cellos/i.test(id))score-=60;
 return score;
}
export function rankedNativeVoices(voices){
 return Array.from(voices||[]).filter(v=>v.localService===true&&english(v)).sort((a,b)=>nativeVoiceScore(b)-nativeVoiceScore(a)||a.name.localeCompare(b.name));
}
export function chooseNativeVoice(voices,selectedURI=""){
 const ranked=rankedNativeVoices(voices);
 return ranked.find(v=>v.voiceURI===selectedURI)||ranked[0]||null;
}
export function nativeVoiceLabel(v){
 const id=(v.name||"")+" "+(v.voiceURI||"");
 const quality=/premium/i.test(id)?"Premium":/natural|neural/i.test(id)?"Natural":/enhanced/i.test(id)?"Enhanced":"";
 return v.name+(quality&&!v.name.toLowerCase().includes(quality.toLowerCase())?" ("+quality+")":"")+" · "+v.lang;
}
export function configureNativeUtterance(utt,voices,selectedURI="",rate=1){
 const voice=chooseNativeVoice(voices,selectedURI);
 if(voice){utt.voice=voice;utt.lang=voice.lang}else utt.lang="en-US";
 // 1.00× means Emily's natural pace, not the fastest engine default.
 const multiplier=Number.isFinite(Number(rate))?Number(rate):1;
 utt.rate=Math.max(.65,Math.min(1.25,.92*multiplier));
 // Stay close to original vocal pitch; electronic pitch shifts sound artificial.
 utt.pitch=1;
 utt.volume=1;
 return voice;
}
