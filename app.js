import {conditionNeural} from './acoustic/safety.mjs';
import * as score from './lib/live.mjs';
import {compile} from './lib/score.mjs';
import {firstSpan} from './lib/import.mjs';
import {deliveryPlan,phraseGap,focusHints,PACE,PACE_KOKORO} from './studio/voice-delivery.js?v=29';
import {goalTurn} from './goal-turn.js?v=29';
import {connectPair} from './pair-engine.js';
import {connectCloud} from './cloud-engine.js';
import {emilyReply,warmFreeAI} from './studio/talk.js?v=30';
const objectiveTrial=true;
import {normalize,scriptedText} from './engine.js';
import {isStop,normalized} from './pathway-policy.js';
import {modelPins} from './model-pins.js';
import {AudioLab,resample16k} from './audio.js?v=25';
import {connectionTone} from './ring-tone.js';
import {backupState,resetBackup,transcribe,prepareTranscription} from './local-voice.js';
import {rankedNativeVoices,nativeVoiceLabel,configureNativeUtterance} from './native-voice.js';
import {loadWithRecovery} from './model-recovery.js';
import {resolveTurn,fastRoute,literalReply,fallbackTurn,markDelivered,redactPractice} from './fast-turn.js';
import {lowMemoryProfile,allowedMobileModel,selectMobileModel,crashKey} from './mobile-profile.js';
import {creativityValue,composeTurn} from './creative-turn.js?v=29';
import {assessOverlap,endpointMs,turnContextPrompt,stablePrefix} from './turn-flow.js?v=22';
import {SpeechGate} from './speech-vad.js?v=25';
import {IncrementalASR} from './stream-asr.js?v=24';
import {BrowserSpeech} from './browser-speech.js?v=25';
import {TurnBook,bounded} from './turn-book.js?v=26';
import * as voice from './neural-emily.js';
import {speakHuman,humanVoiceState,warmHumanVoice,releaseHumanVoice,selectHumanVoice,voicePace,voiceLabel,VOICE_CHOICES} from './studio/human-voice.js?v=31';
const $=id=>document.getElementById(id),now=()=>performance.now();
const speech=window.speechSynthesis;
// A voice must be genuinely neural or an explicitly high-quality installed voice.
// A generic compact system voice or the old diagnostic synthesizer is not allowed.
function premiumVoice(){
  return rankedNativeVoices(speech?.getVoices?.()||[]).find(v=>/premium|enhanced|neural|natural/i.test(v.name+' '+v.voiceURI)&&/\b(?:female|ava|zoe|samantha|allison|susan|serena|karen|moira|fiona|jenny|aria|michelle|sonia|nancy|zira|salli|joanna|emma|olivia|tessa|veena|kate|amelie)\b/i.test(v.name+' '+v.voiceURI)&&!/compact|espeak|novelty/i.test(v.name+' '+v.voiceURI))||null;
}
let sessionVoice=null,voicePrepState='idle';
function voiceAvailable(){return humanVoiceState().ready||(voicePrepState==='failed'&&!!premiumVoice())}

let priorInterrupted=false;
try{priorInterrupted=!!globalThis.localStorage?.getItem(crashKey)}catch{}
let forcedSafe=false;try{forcedSafe=new URLSearchParams(globalThis.location?.search||'').get('safe')==='1'}catch{}
const mobileProfile=lowMemoryProfile(globalThis.navigator||{},priorInterrupted||forcedSafe),mobileSafe=mobileProfile.safe;
function runtimeMark(value){try{if(value)globalThis.localStorage?.setItem(crashKey,value);else globalThis.localStorage?.removeItem(crashKey)}catch{}}

let graph,node,practice={},vars={},history=[],trace=[],lastEmily='',startTime=0;
let active=false,testingMic=false,testing=false,sampleSegmentId=null,micMuted=false,recognizing=false,paused=false;
let micPreflightJob=null,micPreflightTicket=0,micPreflightState='idle',speechServiceApproved=false;
let opening,streamPrepare,streamError=false,engine,engineId,engineLoading,modelAbort,engineError=false,preparing,warmGeneration=0;
let dialing=false,ring=null,callClock=null,connectedAt=0,modelErrorText='',freeTalk=false;
const compact=id=>id==='gguf350'||id==='gguf1200';
const hosted=id=>id==='kilo-lightning';
let pairConnecting=false,pairAbort=null,cloudConnecting=false,cloudAbort=null;
let foreground=null,output=null,captureGen=0,micRevision=0,activeSegment=null,speakerEndedAt=0;
let lastPlayback=null,calibration=null,speculation=null,retryAt=0,retryCount=0,speechRepairs=0,dialogueRev=0,progressLabel='',quota='';
const segments=new Map(),audioQueue=[];
const fastMode=()=>$('pace').value!=='regular';
const offline=()=>$('assets').value==='saved';
const policy=()=>$('reasoning').value||'regular';
const creativity=()=>creativityValue($('creativity').value);
function creativeUI(){
  const v=creativity();$('creativity-value').textContent=v+'%';
  const label=!v?'Exact script':v<35?'Mostly the script':v<70?'Uses their words':'Rewrites around the script';
  $('creativity').setAttribute?.('aria-valuetext',v+'% · '+label);
  $('creativity-status').textContent=label+'. Runs in the page. No model to download.';
}
function replyBudget(j){return j.fast?(j.creativity>0&&engine?.ready?5200:3800):(j.creativity>0&&engine?.ready?(j.creativity>=60?15200:10400):7500)}

function status(text,help){$('status').textContent=text;if(help!==undefined)$('hint').textContent=help}
function detail(text){$('audio-detail').textContent=text}
function interim(text=''){const el=$('live-transcript');el.textContent=text?'You · '+text:'';el.hidden=!text}
function phase(){audio.setPhase(output?.scheduled?'speaker':foreground||output?'thinking':'listen')}
// Only a recent live packet from the current input can establish listening.
function inputLive(){return recognizing&&!micMuted&&!paused&&!document.hidden&&audio.inputReady()}
function state(){
  const track=audio.stream?.getAudioTracks?.()[0],v=voice.voiceResources();
  return {context:audio.ctx?.state,track:track?.readyState||'missing',muted:!!track?.muted,userMuted:micMuted,hidden:!!document.hidden,
    queue:audioQueue.length,queueBytes:audioQueue.reduce((s,j)=>s+(j.record?.samples?.byteLength||0),0),
    pcmBytes:v.bytes+(lastPlayback?.pcm?.samples.byteLength||0),generation:warmGeneration,
    workers:Number(!!streaming.worker)+v.workers+backupState().workers+Number(!!engine||!!engineLoading),
    vad:classifier.backend,runtime:streaming.runtime,rate:audio.ctx?.sampleRate,inputLive:inputLive(),asrReady:browserSpeech.listening||streaming.ready||backupState().ready,
    status:!active?'ended':!inputLive()||!browserSpeech.listening&&!streaming.ready&&!backupState().ready?'paused':output?'speaking':foreground?'processing':'listening'};
}
function preflightLive(){return audio.stream?.getAudioTracks?.().some(t=>t.readyState==='live')||false}
function renderMicPreflight(){
  const button=$('enable-mic'),label=$('mic-preflight-state');if(!button||!label)return;
  if(micPreflightState==='ready'&&!preflightLive())micPreflightState='idle';
  const prepared=micPreflightState==='ready';
  button.disabled=active||testing||testingMic||!!micPreflightJob;
  button.textContent=micPreflightJob?'Requesting permission…':prepared?'Microphone enabled':micPreflightState==='denied'?'Retry microphone':'Enable microphone';
  button.setAttribute('aria-pressed',String(prepared));
  label.textContent=micPreflightJob?'Allow access in the browser prompt.':prepared?(speechServiceApproved?'Microphone ready · recognition starts with the call.':'Ready. Nothing is recorded until the call starts.'):micPreflightState==='denied'?'Microphone unavailable. Check site permissions or start the call and type.':(BrowserSpeech.supported()?"Enable before the call. Your browser's speech service may receive your audio.":'Enable before the call. Speech stays on this device.');
}
function releaseMicPreflight(){
  micPreflightTicket++;micPreflightJob=null;micPreflightState='idle';speechServiceApproved=false;audio.stop(false,false);audio.setMicMuted(false);idleMeter();
}
async function enableMicPreflight(){
  if(active||testing||testingMic||micPreflightJob)return;
  if(micPreflightState==='ready'&&preflightLive()){releaseMicPreflight();controls();return}
  const ticket=++micPreflightTicket;
  micPreflightState='idle';audio.setMicMuted(true);
  // Only request permission and create the audio graph. No capture processor,
  // speech recognition or recording is started until begin().
  const job=bounded(audio.openMic(),15000);micPreflightJob=job;controls();
  try{
    await job;if(ticket!==micPreflightTicket)return;
    const track=audio.stream?.getAudioTracks?.()[0];if(!track||track.readyState!=='live')throw Error('No live microphone');
    micPreflightState='ready';speechServiceApproved=BrowserSpeech.supported();
    if(!classifier.neural?.ready&&!classifier.neural?.pending)void classifier.prepare();
    track.addEventListener?.('ended',()=>{if(!active&&ticket===micPreflightTicket){releaseMicPreflight();controls()}},{once:true});
  }catch{
    if(ticket!==micPreflightTicket)return;
    audio.stop(false,false);audio.setMicMuted(false);micPreflightState='denied';speechServiceApproved=false;
  }finally{if(ticket===micPreflightTicket){micPreflightJob=null;controls()}}
}
function controls(){
  if($('voice-quality'))$('voice-quality').disabled=active||voicePrepState==='loading';
  const busy=!!foreground||testing||dialing;$('forget').disabled=active||testing;
  $('call').disabled=($('mode-free')?.getAttribute('aria-pressed')!=='true'&&!graph)||active||busy||!!micPreflightJob;
  renderMicPreflight();
  $('end').disabled=!active&&!testing;
  $('replay').disabled=!lastEmily||busy||!active;
  $('speak').disabled=!active;$('speak').textContent=micMuted?'Unmute':'Mute';
  const speakCaption=$('speak').nextElementSibling;if(speakCaption)speakCaption.textContent=micMuted?'Unmute':'Mute';
  $('speak').setAttribute?.('aria-pressed',String(micMuted));$('speak').setAttribute?.('aria-label',micMuted?'Unmute microphone':'Mute microphone');
  $('reconnect').hidden=!active||micMuted||(!paused&&(opening||recognizing&&audio.inputReady())&&(streaming.ready||backupState().ready||!!streamPrepare||backupState().loading));$('reconnect').disabled=micMuted||!!opening;
  // An intentional typed turn can replace an in-flight voice turn; never drop it because the mic briefly detected noise.
  for(const id of ['typed','send'])$(id).disabled=!active||dialing||testing||!!output?.close;
  for(const id of ['file','restore','model','input-mode','assets','first','prepare','fallback-download','live-voice'])$(id).disabled=active||testing||!!preparing;
  $('overlay').disabled=$('drop-overlay').disabled=active||testing;
  $('review-scenes').hidden=active||testing;
  $('prepare').disabled||=!!engineLoading||$('model').value==='paired'||hosted($('model').value);
  $('pair-settings').hidden=$('model').value!=='paired';
  for(const id of ['pair-url','pair-code','pair-consent','pair-connect','pair-disconnect'])$(id).disabled=active||testing||pairConnecting;
  $('call').disabled||=pairConnecting||cloudConnecting||!voiceAvailable();
  const cs=$('cloud-settings');if(cs)cs.hidden=!hosted($('model').value);
  for(const id of ['cloud-consent','cloud-connect']){const el=$(id);if(el)el.disabled=active||testing||cloudConnecting;}
  const tryCloud=$('try-cloud');if(tryCloud)tryCloud.hidden=active||!!preparing||!!engine?.ready||hosted($('model').value);

  const callLabel=$('call').querySelector?.('span');if(callLabel)callLabel.textContent=hosted($('model').value)&&!engine?.ready&&!active?'Enable hosted AI':'Start call';
  const without=$('without-ai');if(without){without.hidden=true;without.disabled=true}

  if(mobileSafe){$('live-voice').disabled=true;$('fallback-download').disabled=true}
  $('export').disabled=!history.length;
  $('diagnostics').disabled=!startTime;
  $('orb').classList.toggle('active',active);$('lab').classList.toggle('in-call',active);$('lab').classList.toggle('testing',testing);
  for(const id of ['mic-test','audio-test','sample-test'])$(id).disabled=active||busy;
  $('engine-state').textContent=$('model').value==='script'?'Adaptive pathway · no language model':engine?.ready?(engine.backend==='cloud'?'Free hosted AI · ':'Local AI · ')+(engine.modelId||engine.backend):engineLoading?'Preparing local AI · pathway ready':engine?.busy?'Local AI working':engineError||engine?.retired?'AI unavailable · pathway ready':engine?.recovering?'Restoring AI · pathway ready':'Pathway ready · AI on standby';
  creativeUI();
  $('call-engine').textContent=creativity()===0?'Exact script':'In the page · '+creativity()+'%';
  const b=backupState();
  const recognitionLabel=$('recognition-state');
  if(recognitionLabel)recognitionLabel.textContent=browserSpeech.listening?'Enhanced browser recognition ready':streaming.ready?(streaming.loadedModel==='small'?'High-accuracy speech ready':streaming.loadedModel==='tiny-legacy'?'Speech ready · fallback recognizer':'Enhanced speech recognition ready'):streamError?'Speech unavailable · retry or type':streamPrepare?'Preparing speech '+progressLabel:'Preparing speech…';
  $('asr-state').textContent=browserSpeech.listening?'BROWSER SPEECH READY':streaming.ready?(streaming.loadedModel==='small'?'HIGH-ACCURACY SPEECH READY':'REALTIME SPEECH READY'):b.ready?'WHISPER READY · LOCAL BACKUP':streamPrepare?'Preparing speech '+progressLabel:b.loading?'Preparing local backup':streamError?'Speech unavailable · retry or type':'Speech on standby';
  $('voice-state').textContent=sessionVoice?.kind==='device'||(!active&&voicePrepState==='failed'&&premiumVoice())?'Emily · enhanced device voice':humanVoiceState().ready?'Emily · natural local AI voice':voicePrepState==='failed'?'Natural voice unavailable · retry':'Preparing natural voice…';
}
function storageNotice(){
  const id=$('model').value;
  const size=modelPins[id]?.bytes;
  const cost=size?' + '+Math.ceil(size/1e6)+' MB of AI weights':id==='cpu'?' + about 512 MB of AI weights':id==='cpu3'?' + about 618 MB of AI weights':id==='gguf350'?' + 219 MB of AI weights':id==='gguf1200'?' + 696 MB of AI weights':id==='mobile'?' + about 137 MB of optional Lite AI weights':'';
  $('storage').textContent=offline()?'Saved models only · no external model downloads.':
    'First use can download 52 MB of speech files'+(policy()==='fast'&&!creativity()?'':cost)+'. '+quota;
}
navigator.storage?.estimate?.().then(({quota:limit,usage})=>{
  if(Number.isFinite(limit-usage))quota='Estimated available browser storage '+Math.floor((limit-usage)/1e6)+' MB.';
  storageNotice();
}).catch(()=>{});
function ready(note){
  phase();controls();
  if(!active||output||foreground||dialing)return;
  if(micMuted)return status('Microphone muted','Your replies stay private until you unmute. You can type at any time.');
  if(document.hidden)return status('Audio paused',note||'Tap Resume audio or type your reply.');
  if(!audio.stream&&(paused||!inputLive()))return status('Type to answer','Microphone is off. Allow it and tap Resume audio, or keep typing.');
  if(paused)return status('Audio paused',note||'Tap Resume audio or type your reply.');
  if(!inputLive())return status('Connecting microphone…',note||'Allow microphone access or type your reply.');
  if(!browserSpeech.listening&&!streaming.ready&&!backupState().ready)return status(streamPrepare||backupState().loading?'Speech is preparing…':'Speech unavailable',note||'You can type while speech prepares. Use Resume audio to retry.');
  status('Listening…',note||'Speak naturally. You can interrupt Emily or mute at any time.');
}
function bubble(role,content){
  const entry={role,content,time:new Date().toISOString(),node:node?.name||node?.id};
  history.push(entry);
  const el=document.createElement('article');el.className='bubble '+(role==='assistant'?'emily':'user');
  const label=document.createElement('small');label.textContent=role==='assistant'?'Emily':'You';
  const p=document.createElement('p');p.textContent=content;el.append(label,p);
  const log=$('log'),follow=log.scrollHeight-log.scrollTop-log.clientHeight<48||role==='user';
  log.querySelector('.empty')?.remove();log.append(el);
  if(follow||!Number.isFinite(log.clientHeight))log.scrollTop=log.scrollHeight;
  if(log.children.length>150)log.firstElementChild?.remove();
  return {entry,label}
}
function displayPath(n,why){$('route').textContent=n?.name||n?.id||'Ready';trace.push({node:n?.name||n?.id,reason:why})}
function download(data,name){
  const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)
}
const bars=Array.from({length:32},()=>{const el=document.createElement('i');$('spectrum').append(el);return el});
const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)');
let meterAt=0,levelAt=0;
function drawMeter(kind,bands,level){
  const clock=now(),gap=reduce?.matches?300:55;
  const db=Math.max(-90,Math.round(20*Math.log10(Math.max(level,.00003))));
  if(kind==='mic'&&clock-levelAt>=gap){
    levelAt=clock;const live=testingMic?audio.micAnalyser:inputLive();
    $('mic-live').textContent=micMuted?'MIC MUTED':live?'MIC LIVE · '+db+' dBFS':'MIC OFF';
    $('mic-live').className='mic-live '+(live?'on':'');
    $('mic-live-bar').style.width=(live?Math.min(100,Math.sqrt(level)*270):0)+'%';
  }
  const source=audio.playing?'speaker':output?.via==='device'?'native':audio.micAnalyser?'mic':'idle';
  if(clock-meterAt<gap||kind!==(source==='speaker'?'speaker':'mic'))return;
  meterAt=clock;$('spectrum').className='spectrum '+source;
  $('audio-source').textContent=source==='speaker'?(output?.via==='human'||output?.via==='cache'?'Emily · neural audio':'Emily · audio output'):source==='native'?'Device voice':source==='mic'?'Your microphone':'Audio idle';
  $('audio-level').textContent=source==='native'?'Activity only':source==='idle'?'— dB':db+' dBFS';
  for(let i=0;i<bars.length;i++)bars[i].style.height=(source==='native'?12:Math.max(4,Math.min(72,4+bands[i]*68)))+'px';
}
const classifier=new SpeechGate();
void classifier.prepare?.();
const browserSpeech=new BrowserSpeech({onPartial:(text,meta)=>livePartial(text,meta),onState:msg=>{detail(msg);if(active){controls();ready()}}});
const streaming=new IncrementalASR({
  // Prefer the higher-accuracy model on capable devices, including modern
  // touch devices, unless a previous crash or low memory calls for Tiny.
  model:!mobileProfile.recovered&&Number(navigator.hardwareConcurrency||0)>=6&&(!navigator.deviceMemory||navigator.deviceMemory>=8)?'small':'tiny',
  preferSingleThread:mobileSafe,
  onPartial:livePartial,
  onFinal:(text,meta)=>{speechRepairs=0;const j=segments.get(meta?.id);if(j&&text){j.partial=text;j.stable=true}},
  onError:()=>{streamError=true},
  onHealth:ev=>{
    if(ev.kind==='failed'){streamError=true;controls();if(active&&!streamPrepare)repairPrimary()}
    if(ev.kind==='retry')detail('Retrying speech with a single thread.');
  }
});
const audio=new AudioLab({
  onMeter:drawMeter,onRecord:endSegment,onSegmentStart:startSegment,onSegmentAudio:audioSegment,onSegmentCancel:cancelSegment,
  classifySpeech:(data,rate,p,out)=>classifier.classify(data,rate,p,out),
  endpoint:info=>{const j=segments.get(info.id);return endpointMs({...info,text:j?.partial||'',stable:j?.stable,lastChangeAt:j?.lastChangeAt,
    progress:streaming.stats?.(info.id),fast:freeTalk?false:(j?.fast??fastMode()),patient:!!freeTalk,questionExpected:/\?\s*$/.test(lastEmily)})},
  onFrame:({generation})=>{if(active&&!micMuted&&generation===audio.captureId)book.pulse(captureGen)},
  onHealth:audioHealth,onState:msg=>{if(!active||!output)detail(msg)}
});
const book=new TurnBook({state,terminal:retire});
const alive=j=>book.valid(j)&&j.session===book.session;
function make(kind){
  const j=book.start(kind,fastMode());
  Object.assign(j,{...score.snapshot($),mode:policy(),creativity:creativity(),voice:$('output-mode').value,rate:Number($('rate').value)||1,alternate:$('alternate').checked});
  return j;
}
function retire(j,why){
  j.freeSpec?.controller.abort();j.freeSpec=null;
  clearTimeout(j.nativeFallbackTimer);j.voiceAttempt=(j.voiceAttempt||0)+1;
  if(j.segId!=null){
    browserSpeech.cancel(j.segId);segments.delete(j.segId);try{streaming.cancel(j.segId)}catch{}
    if(activeSegment===j){activeSegment=null;interim()}
  }
  if(j.backup){resetBackup();if(active&&!micMuted)recoverSpeech()}
  if(j.generating&&why!=='ok'){voice.releaseVoice();calibration=null}
  const idx=audioQueue.indexOf(j);if(idx>=0)audioQueue.splice(idx,1);
  if(foreground===j)foreground=null;
  const wasSpeaker=output===j;
  if(wasSpeaker){
    output=null;speakerEndedAt=now();
    if(why!=='ok'){audio.stopSpeaker({fade:why==='replaced'&&j.barged===true});if(j.via==='device')try{speech.cancel()}catch{}}
    if(j.message){
      const tag=why==='ok'?'completed':why==='replaced'||j.signalAt?'interrupted':'text only';
      j.message.entry.delivery=tag;
      j.message.label.textContent=tag==='completed'?'Emily':'Emily · '+tag;
    }
    if(why==='ok'&&active)practice=markDelivered(practice,j.line);
  }
  if(!active)return;
  if(j.close&&wasSpeaker&&why!=='end'&&why!=='replaced'){hangup(why==='ok'?'Emily ended the call':'Call ended · last line shown in transcript');return}
  if(['noStart','noEnd','noSignal','unavailable','error','noRoute','noFinal','expired'].includes(why)){
    detail(wasSpeaker?'Natural voice unavailable or interrupted. No robotic backup is used. Replay the response to retry.':'I missed that turn. Please repeat or type your reply.');
  }
  if(wasSpeaker&&why!=='ok'&&!j.signalAt)$('call-voice').textContent='Text only · no audio';
  if(wasSpeaker&&why!=='ok'&&!j.signalAt&&j.endpoint)$('response-timing').textContent='No voice start confirmed · '+Math.round(now()-j.endpoint)+' ms since endpoint';
  if(!activeSegment)interim();
  if(!micMuted&&!paused)queueMicrotask(drain);
  ready();
}
function stopOutput(why='replaced'){if(output)book.finish(output,why)}
function clearInput(reason){
  for(const id of segments.keys())browserSpeech.cancel(id);
  micRevision++;speculation?.abort();speculation=null;
  for(const j of [...book.jobs])if(j!==output&&(j.segId!=null||reason==='end'||reason==='hidden'))book.finish(j,reason);
  activeSegment=null;segments.clear();audioQueue.length=0;classifier.reset?.();interim();audio.duck?.(false);
  captureGen=book.bind();
}
function drain(){
  if(!active||micMuted||paused||foreground)return;
  const j=audioQueue.shift();if(!j)return;
  if(!alive(j)||now()-j.endpoint>3000){book.finish(j,'expired');return}
  void handleRecording(j);
}

function removeUnspokenBubble(message){
  if(!message)return;
  const i=history.indexOf(message.entry);if(i>=0)history.splice(i,1);
  message.label?.parentElement?.remove();
}
function joinThought(...pieces){return pieces.filter(Boolean).join(' ').replace(/\s+/g,' ').trim()}
function startSegment(info){
  if(!active||paused||micMuted||dialing)return;
  const j=make('onset');
  j.browserSpeech=browserSpeech.begin(info.id);
  Object.assign(j,{segId:info.id,dialogueRev,overlap:!!info.overlap,speaker:output,speakerText:lastEmily,partial:'',stable:false,voicedMs:0,
    startedAt:now(),onsetAt:info.onsetAt||now(),elapsedMs:0,barge:false,recognition:true});
  book.phase(j,'state',91000,'expired');
  // A new real speech onset just after an endpoint but before Emily is
  // audible often means the caller was pausing mid-thought. Join it rather
  // than speaking over the continuation and discarding it as stale.
  const prior=foreground||(output&&!output.signalAt?output:null);
  if(freeTalk&&prior&&alive(prior)&&prior.endpoint&&!prior.signalAt&&!prior.close&&
      now()-prior.endpoint<1600&&!info.overlap){
    j.overlap=false;j.speaker=null;
    if(prior.utterance){
      j.prefix=prior.utterance;
      if(output===prior){removeUnspokenBubble(prior.message);prior.message=null;lastEmily=history.filter(x=>x.role==='assistant').at(-1)?.content||''}
      removeUnspokenBubble(prior.userMessage);prior.userMessage=null;
      book.finish(prior,'replaced');
    }else{
      prior.nextContinuation=j;
    }
  }
  activeSegment=j;segments.set(info.id,j);
  if(j.browserSpeech){
    // Browser speech gets the live input first. Keep the actual PCM in
    // AudioLab, but don't run a second live decoder competing for the mic/CPU.
    j.recognition=false;
  }else try{streaming.start(info.id);streaming.push(info.samples,16000,info.id)}catch{j.recognition=false}
  if(!output)interim('…');
}
function maybeFreeSpeculate(j,quietMs,force=false){
  if(!freeTalk||j.browserSpeech||j.final||j.line||(foreground&&foreground!==j)||j.freeSpec||j.freeSpecTried||j.overlap&&!j.barge||j.echoLikely||!j.independentSpeech||j.voicedMs<250)return;
  const partial=joinThought(j.prefix,String(j.partial||'').trim());
  const words=normalized(partial).split(/\s+/).filter(Boolean);
  if(words.length<3||(!j.stable&&!/[?!.]$/.test(partial)))return;
  // Do not guess on a half-finished thought. Begin only when actual
  // microphone VAD has seen a meaningful pause after a complete partial.
  if(!force&&quietMs<280)return;
  if(!force&&endpointMs({text:partial,stable:j.stable,patient:true,voicedMs:j.voicedMs,questionExpected:/\?\s*$/.test(lastEmily)})>1050)return;
  const controller=new AbortController(),h=[...history,{role:'user',content:partial}];
  j.freeSpecTried=true;
  // v30: speculative replies stream too, so the first sentence can be spoken
  // as soon as it arrives once the turn is confirmed.
  let resolveFirst;const firstReady=new Promise(r=>{resolveFirst=r});
  const hooks={stream:true,onFirst:sentence=>resolveFirst(sentence)};
  const result=emilyReply(h,controller.signal,hooks).then(line=>{resolveFirst(null);return {line}},error=>{resolveFirst(null);return {error}});
  j.freeSpec={controller,text:partial,result,firstReady};
}
function audioSegment(info){
  const j=segments.get(info.id);if(!j)return;
  j.voicedMs=info.voicedMs;j.elapsedMs=info.elapsedMs;j.echoLikely=!!info.echoLikely;j.independentSpeech=info.independentSpeech;j.quietMs=info.quietMs;
  if(j.freeSpec&&info.voiced&&info.quietMs===0){
    j.freeSpecResume=(j.freeSpecResume||0)+20;
    if(j.freeSpecResume>=160){j.freeSpec.controller.abort();j.freeSpec=null}
  }else if(!info.voiced)j.freeSpecResume=0;
  // v30: start the reply on a stable partial once the caller has paused for
  // 280 ms, instead of waiting for the end-of-turn decision. If they resume
  // speaking, the speculative request is aborted as before.

  if(j.recognition)try{
    // Keep the logical pause if speech resumes, but don't make ASR decode
    // hundreds of milliseconds of trailing silence after a real endpoint.
    if(freeTalk&&!info.voiced&&info.quietMs>300){(j.silenceTail??=[]).push(info.samples)}
    else{
      if(j.silenceTail?.length){for(const tail of j.silenceTail)streaming.push(tail,16000,info.id);j.silenceTail=[]}
      streaming.push(info.samples,16000,info.id);
    }
  }catch{j.recognition=false}
  // Wait for the final acoustic endpoint before speculating on recognized words.
}
function cancelSegment(id){
  const j=segments.get(id);if(j){
    const prefix=j.prefix;book.finish(j,'noise');
    if(freeTalk&&prefix&&active&&!foreground&&!output){
      const rescue=make('queued');rescue.endpoint=now();rescue.replyBy=rescue.endpoint+replyBudget(rescue);
      void submit(prefix,rescue);
    }
  }
  audio.duck?.(false);
}
function preload(){} // Old recorded-voice preload is intentionally disabled.
function overlap(j,text,partial){
  const s=j.speaker;
  const fraction=s?.signalAt&&s?.duration?Math.min(1,(now()-s.signalAt)/s.duration):null;
  const audibleText=fraction==null?undefined:j.speakerText.slice(0,Math.ceil(j.speakerText.length*fraction));
  return assessOverlap({text,partial,stable:j.stable,overlap:j.overlap,speakerText:j.speakerText,audibleText,
    speakerEndedAt:s===output?0:speakerEndedAt,voicedMs:j.voicedMs,elapsedMs:j.elapsedMs,startedAt:j.startedAt,
    onsetAt:j.onsetAt,echoLikely:j.echoLikely,independentSpeech:!!j.independentSpeech,questionExpected:/\?\s*$/.test(j.speakerText)&&fraction>=.87});
}
function livePartial(text,meta){
  if(sampleSegmentId&&meta?.id===sampleSegmentId){interim(text);return}
  const j=segments.get(meta?.id);if(!j||!active||micMuted||paused||!text||(!j.endpoint&&j!==activeSegment))return;
  if(meta?.backend==='browser')j.nativePartial=true;else if(j.nativePartial)return;
  const prior=j.partial;
  if(!prior)book.mark(j,'partial','primary');
  j.stable=stablePrefix(prior,text);
  if(prior.toLowerCase().replace(/\W/g,'')!==text.toLowerCase().replace(/\W/g,''))j.lastChangeAt=now();
  j.partial=text;
  // Late partials from slow devices are still evidence for this exact
  // segment, but never interrupt a newer turn or overwrite its live display.
  if(j.endpoint){maybeFreeSpeculate(j,j.quietMs||0,true);return}
  interim(text);
  if(!freeTalk&&j.dialogueRev===dialogueRev&&!j.overlap&&j.stable&&!j.speculated&&streaming.stats(j.segId)?.backlogMs<300){
    const selected=fastRoute(graph,node,text,practice);const line=selected?.node&&literalReply(selected.node,vars);
    if(line){j.speculated=true;speculation?.abort();speculation=new AbortController();preload(line,selected.node.name,j.alternate,speculation.signal)}
  }
  if(j.overlap&&j.speaker===output&&output&&!j.barge){
    if(!freeTalk&&window.EmilyStudio?.blockInterrupt?.(node, text)) return;
    const forced=!freeTalk&&window.EmilyStudio?.forceInterrupt?.(text)===true
    if((forced||overlap(j,text,true)==='yield')&&!output.close){
      j.barge=true;output.barged=true;stopOutput();status('Listening…','Go ahead. I heard you interrupt.');
    }else if(j.stable&&j.voicedMs>350&&!j.echoLikely&&$('duck').checked&&!freeTalk)audio.duck?.(true);
  }
}
function endSegment(record){
  audio.duck?.(false);
  const j=segments.get(record.id);
  if(!j||!active||micMuted||paused)return;
  if(activeSegment===j)activeSegment=null;
  Object.assign(j,{record,endpoint:now(),voicedMs:record.voicedMs,elapsedMs:record.elapsedMs,echoLikely:!!record.echoLikely,independentSpeech:!!record.independentSpeech});
  j.quiet=record.quietMs;j.silenceTail=[];j.progress=streaming.stats(j.segId);
  if(!record.heard||!record.samples?.length)return book.finish(j,'noise');
  if(output?.close)return book.finish(j,'end');
  j.replyBy=j.endpoint+replyBudget(j);
  book.phase(j,'endpoint',freeTalk?(streaming.loadedModel==='small'?10200:5800):3150,'noFinal','primary');
  if(foreground){
    const bytes=record.samples.byteLength;
    while(audioQueue.length&&(audioQueue.length>=2||state().queueBytes+bytes>2400000))book.finish(audioQueue[0],'overflow');
    if(bytes>2400000){detail('Please repeat the last point in a shorter phrase.');return book.finish(j,'overflow')}
    audioQueue.push(j);book.mark(j,'queued');
  }
  const cold=freeTalk&&!streaming.ready&&!!streamPrepare;
  const overloaded=freeTalk&&streaming.ready&&record.independentSpeech&&!record.echoLikely&&
    ((j.progress?.backlogMs||0)>1000||(j.progress?.decodeLagMs||0)>1100);
  if(overloaded){
    j.wholeFirst=true;streaming.cancel(j.segId);book.phase(j,'endpoint',streaming.loadedModel==='small'?10500:6500,'noFinal','primary');book.mark(j,'fallback','primary');
    j.result=streaming.transcribeWhole(record.samples,{timeoutMs:streaming.loadedModel==='small'?8500:4500}).then(text=>({text}),error=>({error}));
  }else if(cold&&j.recognition){
    j.coldSpeech=true;book.phase(j,'endpoint',24000,'noFinal','primary');
    j.result=streaming.finish(j.segId,{timeoutMs:22000}).then(text=>({text}),error=>({error}));
  }else j.result=j.recognition?streaming.finish(j.segId,{timeoutMs:freeTalk?(streaming.loadedModel==='small'?8000:3300):1350}).then(text=>({text}),error=>({error})):Promise.resolve({error:true});
  if(j.browserSpeech){
    // A native final wins; if the browser service is unavailable or
    // incomplete, decode the same original full waveform locally.
    book.phase(j,'endpoint',streaming.loadedModel==='small'?12000:7500,'noFinal','primary');
    // v30: if the browser service produced no words at all for this turn,
    // start the local decode now instead of after its 900 ms final wait.
    // A browser transcript that still arrives keeps priority, as before.
    const localFirst=freeTalk&&!j.nativePartial&&streaming.ready&&record.samples?.length
      ? streaming.transcribeWhole(record.samples,{timeoutMs:streaming.loadedModel==='small'?8500:5200}).then(text=>({text}),error=>({error}))
      : null;
    const browserFinal=browserSpeech.finish(j.segId,j.nativePartial?1500:900).then(text=>({text}));
    // Use the local text as soon as it is ready, unless the browser service
    // has already produced words for this turn.
    const earlyLocal=localFirst?localFirst.then(local=>{
      if(!j.nativePartial&&String(local.text||'').trim()){j.wholeFirst=true;book.mark(j,'fallback','primary');return {text:local.text,via:'primary'}}
      return null;
    }):null;
    const chosen=earlyLocal
      ? Promise.race([earlyLocal.then(r=>r||browserFinal),browserFinal.then(r=>r.text?{text:r.text,via:'browser'}:new Promise(()=>{}))])
      : browserFinal;
    j.result=chosen.then(async r0=>{
      if(r0.via)return r0;
      const text=r0.text;
      if(text)return {text,via:'browser'};
      if(localFirst){
        const local=await localFirst;
        if(String(local.text||'').trim()){j.wholeFirst=true;book.mark(j,'fallback','primary');return {text:local.text,via:'primary'}}
      }
      if(!alive(j))return {error:true};
      if(!streaming.ready&&streamPrepare){
        // First-use model files may still be loading. Hold this real audio,
        // never discard it merely because browser recognition was unavailable.
        book.phase(j,'fallback',30000,'noFinal','primary');
        if(!output)status('Preparing local recognition…','Holding your spoken words while the fallback is getting ready.');
        try{await bounded(streamPrepare,22000,j.abort.signal)}catch{}
      }
      if(!alive(j)||!streaming.ready)return {error:true};
      j.wholeFirst=true;book.mark(j,'fallback','primary');
      try{return {text:await streaming.transcribeWhole(record.samples,{timeoutMs:streaming.loadedModel==='small'?8500:5200}),via:'primary'}}
      catch(error){return {error}}
    });
  }
  maybeFreeSpeculate(j,record.quietMs,true);
  if(!foreground)void handleRecording(j);
  else void j.result.then(result=>{
    // A confirmed stop is a call control. It must not wait behind inference,
    // expire as queued speech or be interpreted against a subsequent question.
    const i=audioQueue.indexOf(j);
    if(i<0||!alive(j)||!active||micMuted||paused||output?.close||!isStop(normalized(result.text)))return;
    audioQueue.splice(i,1);
    if(foreground)book.finish(foreground,'replaced');
    for(const older of [...audioQueue])book.finish(older,'stale');
    void handleRecording(j);
  }).catch(()=>book.finish(j,'error'));
}
async function handleRecording(j){
  if(!alive(j))return;
  // A real interruption can become clear in the final ASR result even
  // when its partial was too short. Only discard proven speaker leakage.
  if(freeTalk&&output&&j.overlap&&!j.barge&&j.echoLikely&&!j.independentSpeech)return book.finish(j,'echo');
  foreground=j;phase();controls();
  if(!output)status('Recognizing your words…','Finishing this turn.');
  try{
    const finalBudget=j.browserSpeech?(!streaming.ready&&streamPrepare?31000:streaming.loadedModel==='small'?11500:7000):j.coldSpeech?22200:j.wholeFirst?(streaming.loadedModel==='small'?9000:4700):(freeTalk?(streaming.loadedModel==='small'?8200:3370):1370);
    const r=await bounded(j.result,Math.max(1,finalBudget-(now()-j.endpoint)),j.abort.signal).catch(()=>({error:true}));
    if(!alive(j))return;
    let text=(r.text||'').trim(),via=r.via||'primary';
    const speechEvidence=streaming.evidenceFor(j.segId);
    if(text&&via==='primary'&&!j.wholeFirst&&j.record?.samples?.length&&streaming.ready&&
      speechEvidence&&speechEvidence.confidence<.72&&!j.echoLikely){
      book.mark(j,'fallback','primary');book.phase(j,'fallback',streaming.loadedModel==='small'?9500:5000,'noFinal','primary');
      try{
        const reviewed=await streaming.transcribeWhole(j.record.samples,{timeoutMs:streaming.loadedModel==='small'?8500:4200,detailed:true});
        if(alive(j)&&reviewed.text&&reviewed.confidence!=null&&reviewed.confidence>speechEvidence.confidence+.06)text=reviewed.text;
      }catch{}
    }
    if(!text){
      if(r.error?.name==='TimeoutError'||r.error&&now()-j.endpoint>=(freeTalk?3340:1340))book.mark(j,'timeout','primary','noFinal');
      if(j.record.weak||j.echoLikely||(!r.error&&!j.partial&&j.voicedMs<550))return book.finish(j,'noise');
      const recognized=String(j.partial||'').trim();
      const completePartial=recognized&&(
        (recognized.split(/\s+/).length>=2&&!j.record?.weak&&j.quiet>=400)||
        (/\?\s*$/.test(lastEmily)&&recognized.split(/\s+/).length<=3&&j.voicedMs>=200)
      );
      if(freeTalk&&!streaming.ready&&completePartial&&j.independentSpeech&&!j.echoLikely&&j.voicedMs>=250&&
        (j.progress?.backlogMs??0)<300&&(j.progress?.decodeLagMs??0)<650){
        // Grounded ASR text already observed during actual speech. Do not
        // discard it solely because a slow final callback missed its window.
        text=recognized;via='primary';book.mark(j,'fallback','primary');
      }
      if(!text&&freeTalk&&!j.wholeFirst&&j.independentSpeech&&!j.echoLikely&&!j.record?.weak&&streaming.ready&&j.record?.samples?.length){
        book.mark(j,'fallback','primary');book.phase(j,'fallback',4200,'noFinal','primary');
        try{text=String(await streaming.transcribeWhole(j.record.samples,{timeoutMs:3500})||'').trim()}catch{}
      }
      if(!text&&!backupState().ready){
        if(r.error&&!streaming.ready&&!streamPrepare)repairPrimary();
        if(r.error&&j.voicedMs>300){
          if(freeTalk&&j.nextContinuation&&alive(j.nextContinuation)){
            j.nextContinuation.prefix=joinThought(j.prefix,j.partial);book.finish(j,'replaced');return;
          }
          if(freeTalk&&j.independentSpeech&&!j.echoLikely&&!j.overlap){deliver(j,'Sorry, I didn’t catch those words. Could you say that once more?');return}
          return book.finish(j,'noFinal');
        }
        return book.finish(j,'silent');
      }
      if(!text){via='backup';book.mark(j,'fallback','backup');j.backup=true;
      try{text=String(await transcribe(j.record.samples,undefined,Math.max(1,Math.min(1650,j.endpoint+(freeTalk?4500:3030)-now())))||'').trim()}finally{j.backup=false;if(!backupState().ready&&!streaming.ready){retryAt=0;recoverSpeech()}}}
    }
    if(!alive(j))return;
    if(freeTalk&&j.nextContinuation&&alive(j.nextContinuation)){
      j.nextContinuation.prefix=joinThought(j.prefix,text||(!j.echoLikely?j.partial:''));
      book.finish(j,'replaced');return;
    }
    if(!text&&freeTalk&&j.prefix)text='';
    if(!text&&freeTalk&&j.prefix){await submit(j.prefix,j);return}
    if(!text){
      if(freeTalk&&!j.echoLikely&&j.independentSpeech&&j.voicedMs>=550&&!j.overlap){deliver(j,'Sorry, I didn’t catch those words. Could you say that once more?');return}
      return book.finish(j,'silent');
    }
    j.record=null;j.final=now();book.mark(j,'final',via);j.asr=via;
    if(!activeSegment)interim();
    // Never use a response captured before a new prompt to answer that prompt.
    // A clear request to end the call remains valid across prompt boundaries.
    const stopping=isStop(normalized(text));
    if(!stopping&&j.dialogueRev!==dialogueRev){
      detail('I heard more before the next question. Please repeat that part.');
      return book.finish(j,'stale');
    }
    if(!stopping&&j.overlap&&!j.barge){
      let decision=overlap(j,text,false);
      if(decision==='ambiguous'&&engine?.ready&&j.mode!=='fast'&&!freeTalk){
        try{
          const result=await infer(j,turnContextPrompt(j.speakerText,lastEmily,text),8,0,{choiceCodes:['I','A','U']},j.fast?450:750);
          decision=result==='I'?'yield':result==='A'?'acknowledgment':'ambiguous'
        }catch{}
      }
      if(!alive(j))return;
      if(freeTalk&&decision==='ambiguous'&&j.independentSpeech&&!j.echoLikely&&j.voicedMs>=800&&normalized(text).split(/\s+/).length>=3)decision='yield';
      if(decision!=='yield'){
        if(decision==='ambiguous')detail('I’m unsure whether you wanted to interrupt. Please repeat if needed.');
        return book.finish(j,decision==='ambiguous'?'ambiguous':j.echoLikely?'echo':'feedback');
      }
    }
    await submit(freeTalk?joinThought(j.prefix,text):text,j);
  }catch{if(alive(j))book.finish(j,'error')}
}

function audioHealth(e){
  if(!active)return;
  book.mark(null,e.kind==='repairing'?'repair':'state');
  if(['repairing','interrupted','failed'].includes(e.kind)){
    paused=true;recognizing=false;clearInput('interrupted');
    if(output&&audio.ctx?.state!=='running')stopOutput('interrupted');
    ready('Audio interrupted. Resume if it does not reconnect automatically.');
  }else if(e.kind==='input-ready'&&e.generation===audio.captureId&&!micMuted&&!document.hidden&&audio.duplex){
    paused=false;recognizing=true;ready();return
  }else if(['recovered','resumed'].includes(e.kind)&&!micMuted&&!document.hidden&&audio.duplex){
    paused=false;recognizing=true;captureGen=book.bind();ready()
  }
  if(e.reason)detail(e.reason)
}
async function openDuplex(){
  if(!active||micMuted||document.hidden||opening)return opening;
  const rev=micRevision,session=book.session;
  paused=false;recognizing=false;captureGen=book.bind();
  const p=(async()=>{
    try{
      await bounded(audio.start({record:true,duplex:true}),15000);
      if(!active||session!==book.session||rev!==micRevision||micMuted)return;
      if(!audio.duplex)throw Error('No microphone');
      recognizing=true;paused=false;phase();
    }catch{
      if(!active||session!==book.session||rev!==micRevision)return;
      audio.stop(false,false);paused=true;recognizing=false;
      detail('Microphone unavailable. Check Safari permissions, then tap Resume audio.');
    }
  })();
  opening=p;controls();
  try{await p}finally{if(opening===p){opening=null;ready()}}
}
function prepareStreaming(){
  if(streaming.ready)return Promise.resolve(true);
  if(streamPrepare)return streamPrepare;
  streaming.allowDownload=!offline();streamError=false;progressLabel='';
  const p=Promise.resolve().then(()=>streaming.prepare(p=>{
    const value=Math.min(100,Math.floor(p.progress||0));
    const label=value+'% · '+(p.phase==='cache'?'checking saved files':'loading');
    if(label!==progressLabel){progressLabel=label;controls()}
  })).then(()=>{retryCount=0;return streaming.ready})
    .catch(()=>{streamError=true;return false})
    .finally(()=>{if(streamPrepare===p)streamPrepare=null;controls();ready()});
  streamPrepare=p;controls();return p
}
function repairPrimary(){
  if(!active||streamPrepare||streaming.ready||backupState().ready||backupState().loading)return;
  if(speechRepairs>=1){recoverSpeech();return}
  speechRepairs++;book.mark(null,'retry','primary');
  const session=book.session;
  void prepareStreaming().then(ok=>{if(!ok&&active&&book.session===session)recoverSpeech()});
}
function recoverSpeech(){
  if(mobileSafe){if(!streaming.ready)detail('Speech is unavailable. Resume audio or type; the large backup model is disabled on mobile.');return}
  if(offline()||streamPrepare||backupState().loading||backupState().ready||streaming.ready)return;
  if(now()<retryAt||retryCount>=2)return;
  retryAt=now()+6000;retryCount++;
  const session=book.session;
  const job=prepareTranscription().catch(()=>{streamError=true}).finally(()=>{
    if(active&&book.session===session&&!backupState().ready&&!streaming.ready)streamError=true;
    ready();controls()
  });
  controls();return job
}
function warmAI(id,explicit){
  if(id==='script'||id==='paired'||hosted(id))return;
  if(mobileSafe&&(!explicit||active||!allowedMobileModel(id)))return;
  if(engineLoading)return engineLoading;
  if(engine?.ready&&id===engineId&&(!explicit||id===engine.modelId))return;
  const old=engine;engine=null;engineId=id;engineError=false;modelErrorText='';
  modelAbort?.abort();modelAbort=new AbortController();
  const generation=++warmGeneration,signal=modelAbort.signal;
  runtimeMark('model:'+id);
  $('progress').hidden=false;
  const task=(async()=>{
    if(old)await bounded(old.unload?.(),2500).catch(()=>{});
    if(signal.aborted)return;
    const loaded=await loadWithRecovery(id,{signal,generationTimeoutMs:13000,preferCached:!explicit,allowDownload:!offline(),
      allowFallbackDownload:!mobileSafe&&!offline()&&$('fallback-download').checked,
      onProgress:p=>{if(generation===warmGeneration)$('progressbar').style.width=Math.min(100,Math.max(0,p.progress*100||0))+'%'},
      onStatus:t=>{if(generation===warmGeneration)$('engine-state').textContent=t}});
    if(generation!==warmGeneration){await loaded.unload?.();return}
    engine=loaded;
    if(compact(id)&&mobileSafe){$('pace').value=id==='gguf1200'?'regular':'fast';$('reasoning').value='regular'}
  })().catch(e=>{if(generation===warmGeneration){engineError=true;modelErrorText=String(e?.message||e).slice(0,300)}})
   .finally(()=>{if(generation===warmGeneration){engineLoading=null;$('progress').hidden=true;if(!engine?.ready&&!active)runtimeMark(null);controls()}});
  engineLoading=task;controls();return task
}
function startPreparation(explicit=false){
  const id=$('model').value;
  if(preparing)return preparing;
  if(explicit){retryCount=0;retryAt=0}
  const task=(async()=>{
    const ok=await prepareStreaming();
    if(!ok)await recoverSpeech();
    if($('model').value!==id)return;
    if(!freeTalk&&id!=='script'&&id!=='paired'&&!hosted(id)&&(explicit||!objectiveTrial&&!mobileSafe&&(policy()!=='fast'||creativity()>0)))await warmAI(id,explicit);

  })().catch(()=>detail('An optional model could not start. The natural voice is unchanged.'))
    .finally(()=>{if(preparing===task)preparing=null;controls()});
  preparing=task;controls();return task
}
async function infer(j,messages,max,temperature,opts={},override){
  messages=score.toneFor(j,messages,opts);
  const current=engine;
  if(!alive(j)||!current?.ready)throw Error('Model unavailable');
  const quality=j.mode==='deep'?1.3:j.mode==='fast'?.7:1;
  const budget=Math.min(override??(opts.creative?(j.fast?3200:j.creativity>=60?12000:8000):(j.fast?1450:4200))*quality,j.replyBy-now()-(opts.creative?850:700));
  if(budget<160)throw Error('No inference budget');
  book.mark(j,'model','model');
  const res=await bounded(current.chat.completions.create({messages,max_tokens:Math.ceil(max*quality)+(opts.creative?0:8),temperature,
    ...opts,timeoutMs:Math.floor(budget),signal:j.abort.signal,onFirstToken:()=>book.mark(j,'token','model')}),budget+100,j.abort.signal);
  if(!alive(j)||engine!==current||res.choices?.[0]?.finish_reason==='length')throw Error('Invalid response');
  return String(res.choices?.[0]?.message?.content||'').trim()
}

function timing(j){
  if(!j.endpoint)return;
  const dt=(a,b)=>Math.round(a-b)+' ms';
  $('response-timing').textContent=(j.asr?('Final '+dt(j.final,j.endpoint)+' · '):'')+'Decision '+dt(j.routeAt,j.final||j.endpoint)+
    (j.signalAt?' · '+(j.via==='device'?'Device start':'First signal')+' '+dt(j.signalAt,j.endpoint)+' after endpoint':' · Waiting for voice');
}
function audible(j,at){
  if(!alive(j)||j.signalAt)return;
  j.signalAt=at;timing(j);book.phase(j,j.via==='device'?'nativeStart':'signal',freeTalk?Math.max(8000,j.duration*2.5+4000):j.duration+2500,'noEnd',j.via);
  $('call-voice').textContent=(j.via==='device'?'Device voice':j.via==='generated'?'Emily · generated voice':j.via==='cache'?'Emily · recorded voice':j.via==='human'?'Emily · neural voice':'Natural voice unavailable')+(j.delivery||'');
  status('Emily speaking…',j.via==='device'?'Local device voice. Its waveform is unavailable.':'You can interrupt or speak when she pauses.');
}
function completed(j){
  if(!alive(j))return;
  book.mark(j,'outputEnd',j.via);
  book.finish(j,j.signalAt?'ok':'noSignal');
}
// Keep a single high-quality voice for the entire call. Never synthesize
// conversation content with a formant/diagnostic/compact robotic voice.
function device(j){
  if(!alive(j)||output!==j)return;
  const selected=sessionVoice?.kind==='device'?sessionVoice.voice:null;
  if(!selected||!speech||!window.SpeechSynthesisUtterance)return book.finish(j,'unavailable');
  const u=new SpeechSynthesisUtterance(voice.pronounce(j.line));
  const v=configureNativeUtterance(u,[selected],selected.voiceURI,j.rate);
  if(!v)return book.finish(j,'unavailable');
  const hints=score.planFor(j,node,vars,literalReply);
  if(hints){score.nativeHints(u,hints);j.delivery=' · '+j.preset+' · device hints only'}
  const attempt=j.voiceAttempt=(j.voiceAttempt||0)+1;
  const current=()=>alive(j)&&output===j&&j.voiceAttempt===attempt;
  j.via='device';j.duration=Math.min(240000,Math.max(6500,j.line.length*110/j.rate));
  j.scheduled=true;phase();book.phase(j,'scheduled',5500,'noStart','device');
  u.onstart=()=>{if(current())audible(j,now())};
  u.onend=()=>{if(current())j.signalAt?completed(j):book.finish(j,'unavailable')};
  u.onerror=()=>{if(current())book.finish(j,'unavailable')};
  detail('Enhanced installed voice · '+nativeVoiceLabel(v));
  try{speech.speak(u)}catch{if(current())book.finish(j,'unavailable')}
}
async function playFreeChunk(j,clip){
  const current=()=>alive(j)&&output===j;
  if(!current())return false;
  const samples=clip.samples instanceof Float32Array?clip.samples:Float32Array.from(clip.samples);
  if(!samples.length)return false;
  let sum=0;for(const x of samples)if(Number.isFinite(x))sum+=x*x;
  if(Math.sqrt(sum/samples.length)<.0001)return false;
  const rate=clip.sampleRate||24000,playRate=1,ms=1000*samples.length/rate/playRate;
  j.via='human';j.duration=(j.duration||0)+ms;
  j.scheduled=true;phase();audio.duck?.(false);
  book.phase(j,'scheduled',Math.ceil(ms*2.5+5000),'noEnd','generated');
  let heard=false;
  const played=await new Promise(resolve=>{
    let settled=false;const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);j.abort.signal.removeEventListener('abort',cancel);resolve(value)};
    const cancel=()=>finish(false);
    const timer=setTimeout(()=>finish(false),Math.ceil(ms*2.5+4000));
    j.abort.signal.addEventListener('abort',cancel,{once:true});
    audio.play(samples,rate,()=>finish(heard),playRate,{isCurrent:current,onFirstOutput:({at})=>{heard=true;audible(j,at);
      $('call-voice').textContent='Emily · '+voiceLabel()+' voice';detail('Expressive speech · generated locally');
    }}).then(ok=>{if(!ok)finish(false)}).catch(()=>finish(false));
  });
  return played&&current();
}
// v30: streamed reply. The first sentence is spoken as soon as it arrives;
// the remaining pieces are planned once the full reply is in.
async function speakStreamed(j){
  const current=()=>alive(j)&&output===j,signal=j.abort.signal;
  const prepare=()=>book.phase(j,'prepare',46000,'noStart','generated');
  prepare();status('Preparing Emily’s voice…','Your microphone stays available.');
  try{
    await audio.unlock();
    // v31: streamed replies use the selected voice's own calibrated pace too.
    const pace=voicePace(humanVoiceState().voice==='studio'?PACE_KOKORO:PACE);
    const preset=j.neutral?'original':j.preset;
    const synth=part=>speakHuman(part.text,'af_heart',{signal,timeoutMs:44000,allowWarm:true,speed:part.rate*j.rate});
    const playPiece=async part=>{
      let clip=await part.clip;
      if(part.gain||part.focus.length){
        const plan={ops:{preset:'original',pitchST:0,endST:0,gainDb:part.gain,emphasis:focusHints(clip,part)},why:[]};
        const rendered=await score.processPCM(clip,plan,j,now()+1500,current);if(!current())return false;clip=rendered.p;
      }
      clip=phraseGap(clip,part.pause,part.explicit);
      return playFreeChunk(j,clip);
    };
    const head=deliveryPlan(j.line,{preset,cues:[],pace});if(!head.length)throw Error('Empty voice reply');
    let first=synth(head[0]);first.catch(()=>{});
    const full=await j.streamDone;
    if(!current())return;
    let parts;
    if(full&&full.startsWith(j.line)){
      // Plan the whole reply exactly as v29 would, and keep its first piece,
      // which is what is already being synthesized from the first sentence.
      const all=deliveryPlan(full,{preset,cues:[],pace});
      parts=all.length&&all[0].text===head[0].text?all:null;
      if(!parts){
        // Unexpected split: finish the first sentence, then the rest.
        const tail=full.slice(j.line.length);
        parts=[...head,...(tail.trim()?deliveryPlan(tail,{preset,cues:[],pace}):[])];
      }
      j.line=full;lastEmily=full;
      if(j.message?.entry){j.message.entry.content=full;const p=j.message.label?.parentElement?.querySelector('p');if(p)p.textContent=full}
    }else{
      parts=full?deliveryPlan(full,{preset,cues:[],pace}):head;
      if(full){j.line=full;lastEmily=full}
      first=synth(parts[0]);first.catch(()=>{});
    }
    let upcoming=first.then(clip=>({clip}),error=>({error}));
    for(let i=0;i<parts.length;i++){
      j.scheduled=false;phase();prepare();
      const result=await upcoming;if(!current())return;
      if(result.error)throw result.error;
      if(i+1<parts.length){upcoming=synth(parts[i+1]).then(clip=>({clip}),error=>({error}))}
      if(!await playPiece({...parts[i],clip:result.clip})){if(current())book.finish(j,'unavailable');return}
    }
    if(current())completed(j);
  }catch{if(current()){audio.stopSpeaker();book.finish(j,'unavailable');if(!humanVoiceState().ready){releaseHumanVoice();void warmHumanVoice().then(controls)}}}
}
async function speak(j){
  if(j.streamDone)return speakStreamed(j);
  if(sessionVoice?.kind==='device')return device(j);
  const current=()=>alive(j)&&output===j,signal=j.abort.signal;
  const prepare=()=>book.phase(j,'prepare',46000,'noStart','generated');
  prepare();status('Preparing Emily’s voice…','Your microphone stays available.');
  try{
    await audio.unlock();
    let cues=[];
    if(!freeTalk&&j.interpret&&node&&literalReply(node,vars)===j.line){
      const candidate=j.overlay?.get(node.id)??compile(firstSpan(node.prompt),{vars,spaceTiming:true});
      const rebased=score.rebaseCues(candidate,j.line);if(rebased)cues=rebased.cues;
    }
    const parts=deliveryPlan(j.line,{preset:j.neutral?'original':j.preset,cues,pace:voicePace(humanVoiceState().voice==='studio'?PACE_KOKORO:PACE)});if(!parts.length)throw Error('Empty voice reply');
    const synth=part=>speakHuman(part.text,'af_heart',{signal,timeoutMs:44000,allowWarm:true,speed:part.rate*j.rate});
    // Rendering the next sentence while the first plays avoids waiting for a full reply.
    let upcoming=synth(parts[0]).then(clip=>({clip}),error=>({error}));
    for(let i=0;i<parts.length;i++){
      j.scheduled=false;phase();prepare();
      const result=await upcoming;if(!current())return;
      if(result.error)throw result.error;
      let clip=result.clip;
      if(i+1<parts.length)upcoming=synth(parts[i+1]).then(clip=>({clip}),error=>({error}));
      const part=parts[i];
      // v29: pitch shifting (which also moved formants) is gone; only volume/emphasis shaping remains.
      if(part.gain||part.focus.length){
        const plan={ops:{preset:'original',pitchST:0,endST:0,gainDb:part.gain,emphasis:focusHints(clip,part)},why:[]};
        const rendered=await score.processPCM(clip,plan,j,now()+1500,current);if(!current())return;clip=rendered.p;
      }
      clip=phraseGap(clip,part.pause,part.explicit);
      if(!await playFreeChunk(j,clip)){if(current())book.finish(j,'unavailable');return}
    }
    if(current())completed(j);
  }catch{if(current()){audio.stopSpeaker();book.finish(j,'unavailable');if(!humanVoiceState().ready){releaseHumanVoice();void warmHumanVoice().then(controls)}}}
}
function deliver(j,line,close=false,replay=false){
  if(!alive(j))return;
  if(foreground===j)foreground=null;
  output=j;j.line=line;j.close=close;j.routeAt=now();
  if(!replay){dialogueRev++;lastEmily=line;j.message=bubble('assistant',line)}
  if(lastPlayback?.line===line&&(replay||j.repeat)){j.replayPCM=lastPlayback.pcm;j.delivery=lastPlayback.delivery}
  else lastPlayback=null;
  phase();controls();timing(j);void speak(j).catch(()=>book.finish(j,'error'));
  if(audioQueue.length)queueMicrotask(drain);
}
async function submit(utterance,j){
  if(!active||dialing||!utterance.trim()||output?.close||(!j&&foreground)){
    if(j&&alive(j))book.finish(j,'stale');
    return;
  }
  if(!j){
    clearInput('replaced');audio.duplex?.setMuted(true);audio.duplex?.setMuted(micMuted);
    j=make('typed');j.endpoint=now();j.replyBy=j.endpoint+replyBudget(j);
  }
  if(!alive(j))return;
  if(output&&j.overlap&&output===j.speaker)output.barged=true;
  stopOutput();foreground=j;phase();
  book.phase(j,'route',freeTalk?32000:Math.max(1,j.replyBy-now()-400),'noRoute');
  j.utterance=utterance;j.userMessage=bubble('user',utterance);status('Emily thinking…','Choosing a response within the pathway.');controls();
  if(freeTalk){
    status('Emily thinking…','Answering you. No script.');
    try{
      let line;
      const spec=j.freeSpec;j.freeSpec=null;
      let resolveFirst=null,firstSentence=null;
      const firstReady=new Promise(r=>{resolveFirst=r});
      const hooks={stream:true,onFirst:sentence=>{if(firstSentence===null){firstSentence=sentence;resolveFirst(sentence)}}};
      const specUsed=!!(spec&&normalized(spec.text)===normalized(utterance));
      const reply=specUsed?null:emilyReply(history,j.abort?.signal,hooks);
      if(reply)reply.then(full=>{resolveFirst(null);return full},()=>resolveFirst(null));
      const specStream=specUsed&&spec.firstReady?spec.firstReady:null;
      if(reply||specStream){
        const early=await (reply?firstReady:specStream);
        if(!alive(j))return;
        if(early&&!j.streamDone){
          let settle;const done=new Promise(r=>{settle=r});
          const fullReply=reply||spec.result.then(r=>{if(r.error)throw r.error;return r.line});
          const cancelSpec=()=>spec.controller.abort();
          if(!reply)j.abort.signal.addEventListener('abort',cancelSpec,{once:true});
          fullReply.then(full=>settle(full),()=>settle(null));
          j.streamDone=done;
          $('decision').textContent='Free conversation';
          $('call-words').textContent='Live reply';
          deliver(j,early,false);
          try{line=await fullReply}
          catch(e){
            // Speech already began on the first sentence; finish with it
            // rather than contradicting it with an error line.
            if(!reply){j.abort.signal.removeEventListener('abort',cancelSpec);settle(early);return}
            throw e;
          }
          if(!reply)j.abort.signal.removeEventListener('abort',cancelSpec);
          if(!alive(j))return;
          if(line&&!line.startsWith(early))line=early; // keep what is being spoken consistent
          settle(line);
          return;
        }
      }
      if(spec&&normalized(spec.text)===normalized(utterance)){
        const cancel=()=>spec.controller.abort();j.abort.signal.addEventListener('abort',cancel,{once:true});
        try{const r=await spec.result;if(r.error)throw r.error;line=r.line}
        finally{j.abort.signal.removeEventListener('abort',cancel)}
      }else{
        spec?.controller.abort();
        line=await reply;
      }
      if(!alive(j))return;
      $('decision').textContent='Free conversation';
      $('call-words').textContent='Live reply';
      deliver(j,line,false);
    }catch(e){
      if(!alive(j))return;
      const busy=/429|402|403/.test(String(e?.message||e));
      deliver(j,busy?'The free AI is temporarily busy. Please try again in a moment.':'I didn’t get a reply out. Ask me again.',false);
    }
    return;
  }
  j.distress=/\b(?:passed away|lost my job|bereavement|laid off|grieving)\b/i.test(utterance);
  const input={graph,node,utterance,vars,practice,history,lastEmily,reasoning:j.mode,creativity:j.creativity,strictScript:true,backend:engine?.backend,complete:engine?.ready?(...args)=>infer(j,...args):undefined};
  try{
    let turn;
    if(objectiveTrial){
      if(j.creativity&&engine?.ready)status('Emily thinking…','Checking the objective and your last reply.');
      turn=await goalTurn({...input,signal:j.abort.signal,budgetMs:Math.max(1,j.replyBy-now()-850)});
    }else{
    try{turn=await resolveTurn(input)}
    catch{if(!alive(j))return;turn=fallbackTurn(input);book.mark(j,'fallback','script');j.fallback=true}
    if(!alive(j))return;
    if(j.creativity>0&&engine?.ready)status('Emily composing…','Local AI is personalizing her reply. Your microphone stays open.');
    turn=await composeTurn(input,turn);
    }
    if(!alive(j))return;
    if(!turn.response||!turn.selected?.node)throw Error('Missing route');
    // Routing and all protected words still belong to v11. Style is presentation only.
    j.neutral=!!(turn.stop||turn.selected.returning||turn.selected.repeat||turn.selected.replay||turn.selected.global||turn.selected.line||turn.creativeState==='protected'&&/control|private|boundary|inventory|declined|pause|distress|invalid-input/.test(turn.basis||'')||[5,12,13,35,39,40,41,44,50,51,55,56,60,61].includes(turn.selected.node.index)||(turn.selected.node.index>=14&&turn.selected.node.index<=34)||turn.selected.node.index===42);
    if(['generated','assisted'].includes(turn.creativeState)&&!score.isPlain(turn.response)){const safe=await goalTurn({...input,complete:undefined});turn={...safe,creativeState:'rejected'};j.neutral=true;}
    if(turn.mode.includes('fallback')&&!j.fallback)book.mark(j,'fallback','script');
    practice=turn.practice;node=turn.selected.node;j.repeat=turn.selected.repeat||turn.selected.replay;
    try{window.dispatchEvent(new CustomEvent('emily-turn',{detail:{utterance, from:input.node?.name, to:turn.selected?.node?.name, why:turn.selected?.why||turn.basis, creative:turn.creativeState, held:turn.selected?.node===input.node}}))}catch{}
    displayPath(node,turn.mode);
    const via=turn.mode.startsWith('ai-')?'model':turn.mode==='exact'?'exact':'script';
    book.mark(j,'route',via);
    $('decision').textContent=(j.fast?'Fast':'Regular')+' · '+(via==='model'?'Local AI':turn.mode==='repair'?'Clarification':turn.mode.includes('fallback')?'Pathway fallback':'Authored route');
    if(turn.creativeState==='generated'||turn.creativeState==='assisted'){
      $('decision').textContent=(j.fast?'Fast':'Regular')+' · '+(turn.creativeState==='generated'?'AI-generated':'AI-assisted')+' · '+j.creativity+'%';
      book.mark(j,'route','model');
    }else if(j.creativity>0&&turn.creativeState!=='protected'){
      $('decision').textContent+=(turn.creativeState==='unavailable'?' · AI not ready':turn.creativeState==='timeout'?' · AI timed out':' · AI wording rejected')+'; pathway used';
    }else if(j.creativity>0&&turn.creativeState==='protected')$('decision').textContent+=' · protected wording';
    if(objectiveTrial){
      const source={script:'Script · 0%',generated:'AI-generated',assisted:'AI-assisted',adaptive:'Adaptive · no generated wording',protected:'Grounded pathway',rejected:'Script · guard rejected wording',timeout:'Script · deadline',unavailable:'Script · model unavailable'}[turn.creativeState];
      j.wordsSource=source;$('call-words').textContent=source;
      $('decision').textContent=(j.fast?'Fast':'Regular')+' · '+source+' · '+(turn.stop?'ended':turn.selected.key==='0'?'held':'route '+node.index);
      if(['rejected','timeout','unavailable','adaptive'].includes(turn.creativeState))book.mark(j,'fallback','script');
    }
    deliver(j,turn.response,turn.stop||/end call/i.test(node.type));
  }catch{book.finish(j,'noRoute')}
}
function updateClock(){
  const seconds=Math.max(0,Math.floor((Date.now()-connectedAt)/1000));
  $('call-clock').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
function finishDial(session){
  if(!active||!dialing||session!==book.session||document.hidden)return;
  dialing=false;ring?.cancel();ring=null;connectedAt=Date.now();$('call-clock').hidden=false;updateClock();
  clearInterval(callClock);callClock=setInterval(updateClock,1000);callClock.unref?.();
  const j=make('greeting');$('call-words').textContent=freeTalk?'Live reply':'Greeting';$('call-voice').textContent='';
  deliver(j,freeTalk?'Hello, this is Emily. How can I help you?':scriptedText(node,vars));
}
function begin(){
  const free=$('mode-free')?.getAttribute('aria-pressed')==='true';
  if((!free&&!graph)||active||testing||micPreflightJob)return;
  const selected=humanVoiceState().ready?null:voicePrepState==='failed'?premiumVoice():null;
  if(!selected&&!humanVoiceState().ready){void prepareIdleHumanVoice();return}
  sessionVoice=selected?{kind:'device',voice:selected}:{kind:'neural'};
  if(!free&&hosted($('model').value)&&!engine?.ready){showCloud();return}
  if(testingMic){audio.stop(false,false);testingMic=false;$('mic-test').textContent='Test microphone'}
  runtimeMark('call:'+($('model').value||'script'));
  book.begin();speechRepairs=0;dialogueRev=0;micPreflightTicket++;micPreflightState='idle';active=true;paused=false;micMuted=false;recognizing=false;opening=null;
  classifier.reset?.();audio.setMicMuted(false);
  history=[];trace=[];vars={first_name:$('first').value.trim().replace(/[^\p{L} '’-]/gu,'').slice(0,50)||'Daniel'};
  practice={};lastEmily='';lastPlayback=null;startTime=Date.now();speakerEndedAt=0;freeTalk=free;
  $('response-timing').textContent='Timing starts at the end of each detected turn.';$('decision').textContent=free?'Free conversation':'Greeting';
  $('typed').value='';$('log').replaceChildren();interim();node=graph?.start||null;displayPath(node,free?'Free conversation':'Greeting');
  dialing=true;$('call-clock').hidden=true;status('Connecting…','');controls();
  const session=book.session;
  const unlocked=audio.unlock();if(speechServiceApproved){browserSpeech.setAllowed(true);browserSpeech.start()}void openDuplex();void startPreparation();
  // The large model may download/compile while the page is idle, but
  // never let a cold neural warm-up starve active speech recognition.
  if(free)void warmFreeAI();

  void unlocked.then(async ctx=>{
    if(!active||!dialing||session!==book.session||document.hidden)return;
    if($('ring-tone').checked){ring=connectionTone(ctx);await ring.done}
    finishDial(session);
  }).catch(()=>finishDial(session));
  $('end').focus?.({preventScroll:true});
}
function idleMeter(){
  $('mic-live').textContent='MIC OFF';$('mic-live-bar').style.width='0%';$('audio-source').textContent='Audio idle';
  $('audio-level').textContent='— dB';$('spectrum').className='spectrum';bars.forEach(x=>x.style.height='4px');
}
function hangup(msg='Call ended'){
  browserSpeech.stop();browserSpeech.setAllowed(false);speechServiceApproved=false;

  sessionVoice=null;
  active=false;dialing=false;ring?.cancel();ring=null;clearInterval(callClock);callClock=null;$('call-clock').hidden=true;testing=false;testingMic=false;opening=null;recognizing=false;paused=false;
  if(sampleSegmentId)streaming.cancel(sampleSegmentId);sampleSegmentId=null;
  clearInput('end');book.endAll();stopOutput('end');
  audio.stopSpeaker();audio.stop(false,false);micPreflightTicket++;micPreflightJob=null;micPreflightState='idle';micMuted=false;audio.setMicMuted(false);
  practice={};vars={};lastPlayback=null;idleMeter();voice.clearVoiceCache();
  if(mobileSafe){warmGeneration++;const old=engine;if(!(old?.backend==='gguf'&&old.ready))modelAbort?.abort();if(!['paired','cloud'].includes(old?.backend)&&!(old?.backend==='gguf'&&old.ready)){engine=null;engineId=null;Promise.resolve(old?.unload?.()).catch(()=>{})}engineLoading=null;streaming.close();resetBackup();voice.releaseVoice();calibration=null;runtimeMark(null)}
  else if(!engine?.ready&&!engineLoading)runtimeMark(null);
  $('call-words').textContent='';$('call-voice').textContent='';status(msg,'Call again whenever you’re ready.');detail('Microphone off.');controls();$('call').focus?.({preventScroll:true});warmVoiceAtIdle();
}

$('call').onclick=begin;$('end').onclick=()=>hangup();
$('enable-mic').onclick=enableMicPreflight;
function setTalkMode(free){
  $('mode-free')?.setAttribute('aria-pressed',String(!!free));
  $('mode-script')?.setAttribute('aria-pressed',String(!free));
  const note=$('mode-note');
  if(note)note.textContent=free?'No script. Speak naturally; the free AI service receives practice text, not audio.':'She follows the pathway and says the written lines.';
  document.body.classList.toggle('script-mode',!free);
  if(free)void prepareStreaming();
}
$('mode-free').onclick=()=>setTalkMode(true);
$('mode-script').onclick=()=>setTalkMode(false);
if($('without-ai'))$('without-ai').onclick=()=>{if(active||preparing)return;$('model').value='script';$('model').onchange();begin()};
$('replay').onclick=()=>{if(!active||!lastEmily||foreground||output?.close)return;stopOutput();deliver(make('replay'),lastEmily,false,true)};
$('speak').onclick=()=>{
  if(!active)return;
  micMuted=!micMuted;
  if(micMuted){
    browserSpeech.stop();clearInput('userMute');book.mark(null,'muted');audio.setMicMuted(true);
    if(opening){audio.stop(false,false);opening=null;recognizing=false}
    detail('Muted. No microphone speech is processed.');
  }else{
    audio.setMicMuted(false);if(speechServiceApproved)browserSpeech.start();book.mark(null,'unmuted');detail('Microphone unmuted.');
    if(!audio.duplex||paused)void openDuplex();
  }
  ready();
};
function suspend(){
  browserSpeech.stop();    if(testingMic){audio.stop(false,false);testingMic=false;$('mic-test').textContent='Test microphone';idleMeter()}
  if(!active){if(micPreflightJob||micPreflightState==='ready'){releaseMicPreflight();controls()}return;}
  ring?.cancel();ring=null;
  paused=true;recognizing=false;opening=null;clearInput('hidden');stopOutput('hidden');audio.stop(false,false);
  ready('Return to the call to resume.');
}
async function resume(){
  if(!active||document.hidden)return;
  book.resume();book.mark(null,'state');if(dialing)finishDial(book.session);
  if(!streaming.ready&&!backupState().ready&&!backupState().loading)void startPreparation(false);
  if(micMuted)return ready();

  if(!audio.duplex||paused||!audio.inputReady()){
    if(audio.stream?.getAudioTracks?.()[0]?.muted)audio.stop(false,false);
    void audio.unlock().catch(()=>{});await openDuplex()}
}
$('reconnect').onclick=()=>{if(!active||micMuted)return;retryAt=0;retryCount=0;speechRepairs=0;void resume()};
document.addEventListener?.('visibilitychange',()=>document.hidden?suspend():void resume());
window.addEventListener?.('pageshow',resume);
window.addEventListener?.('pagehide',()=>{suspend();pairAbort?.abort();cloudAbort?.abort();if(['paired','cloud'].includes(engine?.backend)){engine.unload();engine=null;engineId=null}if(mobileSafe){warmGeneration++;modelAbort?.abort();const old=engine;engine=null;engineLoading=null;Promise.resolve(old?.unload?.()).catch(()=>{});streaming.close();resetBackup();voice.releaseVoice();calibration=null}releaseHumanVoice();runtimeMark(null)});

$('form').onsubmit=e=>{e.preventDefault();const v=$('typed').value.trim().slice(0,1500);if(!v||!active||dialing||testing||output?.close)return;if(foreground)book.finish(foreground,'replaced');$('typed').value='';void submit(v)};
$('export').onclick=()=>download({started:new Date(startTime).toISOString(),transcript:history,routeTrace:trace},'emily-private-transcript.json');
$('diagnostics').onclick=()=>download(book.snapshot(),'emily-timing.json');
$('forget').onclick=()=>{
  if(active||testing)return;
  resetDelivery();history=[];trace=[];startTime=0;lastEmily='';$('log').replaceChildren();$('typed').value='';interim();book.begin();
  $('route').textContent='Ready';$('decision').textContent='';$('response-timing').textContent='';controls()
};
function voices(){
 const sel=$('voice'),prev=sel.value,v=rankedNativeVoices(speech?.getVoices()||[]);
 sel.replaceChildren(new Option(v.length?'Auto · best local voice':'No local device voices', ''));
 v.forEach(x=>sel.add(new Option(nativeVoiceLabel(x),x.voiceURI)));
 sel.value=v.some(x=>x.voiceURI===prev)?prev:'';
}
voices();speech?.addEventListener?.('voiceschanged',()=>{voices();controls();warmVoiceAtIdle()});
$('rate').oninput=()=>$('ratevalue').textContent=Number($('rate').value).toFixed(2)+'×';
try{
  $('model').value='script';
  globalThis.localStorage?.setItem('emily.aiModel.v13','script');
}catch{}
if(mobileSafe){
  $('fallback-download').checked=false;$('live-voice').checked=false;
  $('pace').value='fast';$('reasoning').value='fast';
  $('mobile-notice').hidden=true;$('mobile-notice').textContent='';
}
$('model').onchange=()=>{
  if($('model').value!=='script')$('model').value='script';
  pairAbort?.abort();pairConnecting=false;cloudAbort?.abort();cloudConnecting=false;const cc=$('cloud-consent');if(cc)cc.checked=false;const cst=$('cloud-status');if(cst)cst.textContent='Not connected.';$('pair-code').value='';$('pair-status').textContent='Not connected.';
  try{globalThis.localStorage?.setItem('emily.aiModel.v13',['paired','kilo-lightning'].includes($('model').value)?'gguf350':$('model').value)}catch{}
  storageNotice();warmGeneration++;modelAbort?.abort();const old=engine;engine=null;engineId=null;engineError=false;engineLoading=null;
  $('progress').hidden=true;Promise.resolve(old?.unload?.()).catch(()=>{});controls()
};
function showCloud(){
 if(!hosted($('model').value)){$('model').value='kilo-lightning';$('model').onchange()}
 drawerOpen(true);
 const panel=$('cloud-settings');if(panel){const details=panel.closest?.('details');if(details)details.open=true;panel.scrollIntoView?.({behavior:'smooth',block:'center'})}
}
if($('try-cloud'))$('try-cloud').onclick=showCloud;
if($('cloud-consent'))$('cloud-consent').onchange=()=>{if(!$('cloud-consent').checked&&engine?.backend==='cloud'){cloudAbort?.abort();engine.unload();engine=null;engineId=null;controls()}};
if($('cloud-connect'))$('cloud-connect').onclick=async()=>{
 if(active||cloudConnecting||!hosted($('model').value))return;
 if(!$('cloud-consent').checked){$('cloud-status').textContent='Check consent to use the fictional practice service.';return}
 if(offline()){$('cloud-status').textContent='Hosted AI requires online mode.';return}
 cloudConnecting=true;cloudAbort?.abort();cloudAbort=new AbortController();const generation=++warmGeneration;
 $('cloud-status').textContent='Testing a fictional AI reply…';controls();
 try{
  const attached=await connectCloud({approved:true,signal:cloudAbort.signal,onUnavailable:t=>{$('cloud-status').textContent=t;controls()}});
  if(generation!==warmGeneration||!hosted($('model').value)||!$('cloud-consent').checked){attached.unload();return}
  const old=engine;engine=attached;engineId='kilo-lightning';engineError=false;if(old!==attached)await old?.unload?.();
  $('pace').value='regular';$('reasoning').value='regular';$('cloud-status').textContent='Verified free AI reply · '+(attached.probeMs/1000).toFixed(1)+'s test. Provider limits apply.';status('AI ready','Start the call whenever you’re ready.');
 }catch(e){if(generation===warmGeneration){engineError=true;$('cloud-status').textContent='Could not start free hosted AI: '+String(e.message||e).slice(0,200)}}
 finally{if(generation===warmGeneration){cloudConnecting=false;controls()}}
};
$('pair-connect').onclick=async()=>{
  if(active||pairConnecting||$('model').value!=='paired')return;
  if(offline()){$('pair-status').textContent='Change Model files to online to connect your private computer.';return;}
  pairConnecting=true;pairAbort=new AbortController();const generation=++warmGeneration;
  const secret=$('pair-code').value;$('pair-code').value='';
  $('pair-status').textContent='Testing private companion…';controls();
  try{
    const attached=await connectPair({endpoint:$('pair-url').value,token:secret,approved:$('pair-consent').checked,signal:pairAbort.signal});
    if(generation!==warmGeneration||$('model').value!=='paired'){attached.unload();return}
    // Test a real generated answer, not just the host health endpoint, before claiming the model can answer.
    $('pair-status').textContent='Connected · testing one fictional AI reply…';
    const t=now();let probeOK=false;
    try{const probe=await attached.chat.completions.create({messages:[{role:'system',content:'Reply with the single word READY.'},{role:'user',content:'Say READY.'}],max_tokens:12,temperature:0,timeoutMs:10000,signal:pairAbort.signal});probeOK=/^ready[.!]?$/i.test(probe.choices?.[0]?.message?.content?.trim()||'')}catch{}
    if(generation!==warmGeneration||$('model').value!=='paired'){attached.unload();return}
    if(!probeOK){attached.unload();engineError=true;$('pair-status').textContent='Host reached, but AI reply test failed. Retry after checking the computer. Standalone practice still works.';return}
    const old=engine;engine=attached;engineId='paired';engineError=false;if(old!==attached)await old?.unload?.();
    if(mobileSafe){$('pace').value='regular';$('reasoning').value='regular'}
    $('pair-status').textContent='AI reply verified · Qwen3 4B · '+((now()-t)/1000).toFixed(1)+'s test · on your computer';status('AI ready','Start the call whenever you’re ready.');
  }catch(e){if(generation===warmGeneration){engineError=true;$('pair-status').textContent='Connection not established. Verify private HTTPS URL, code, companion and network access.'}}
  finally{if(generation===warmGeneration){pairConnecting=false;controls()}}
};
$('pair-disconnect').onclick=()=>{
 if(active)return;pairAbort?.abort();warmGeneration++;pairConnecting=false;const old=engine;engine=null;engineId=null;old?.unload?.();$('pair-code').value='';$('pair-status').textContent='Disconnected.';controls();
};
$('pair-consent').onchange=()=>{if(!$('pair-consent').checked&&engine?.backend==='paired')$('pair-disconnect').onclick()};
$('pair-url').onchange=()=>{if(engine?.backend==='paired')$('pair-disconnect').onclick()};
$('assets').onchange=()=>{
  storageNotice();if(offline()){resetBackup();if(engine?.backend==='cloud'){cloudAbort?.abort();engine.unload();engine=null;engineId=null;controls()}if(engine?.backend==='paired')$('pair-disconnect').onclick();if(engine?.backend==='cpu')$('model').onchange()}
  controls();
};
$('pace').onchange=controls;
try{
  if(!globalThis.localStorage?.getItem('emily.wordingDefault')){
    $('creativity').value='36';
    globalThis.localStorage?.setItem('emily.creativity','36');
    globalThis.localStorage?.setItem('emily.wordingDefault','script-lean');
  }else{
    const saved=globalThis.localStorage?.getItem('emily.creativity');
    if(saved!==null&&saved!==undefined)$('creativity').value=String(creativityValue(saved));
  }
}catch{}
$('creativity').oninput=()=>{try{globalThis.localStorage?.setItem('emily.creativity',String(creativity()))}catch{};storageNotice();creativeUI()};
$('creativity').onchange=()=>{if(!objectiveTrial&&!mobileSafe&&active&&creativity()>0&&streaming.ready&&!preparing&&$('model').value!=='script')void warmAI($('model').value,false);controls()};

$('reasoning').onchange=()=>{storageNotice();controls();if(!objectiveTrial&&!mobileSafe&&active&&(policy()!=='fast'||creativity()>0)&&streaming.ready&&!preparing)void warmAI($('model').value,false)};
$('output-mode').onchange=controls;
$('live-voice').onchange=()=>{if(!$('live-voice').checked){voice.releaseVoice();calibration=null;controls()}};
$('prepare').onclick=()=>{status('Preparing local models…',mobileSafe?'On mobile, wait until preparation ends before calling.':'You can call while models load.');void startPreparation(true).then(()=>{
  if(!active)status(engine?.ready?'AI ready':$('model').value==='script'?'Practice ready':'AI not ready',engine?.ready?'Start the call whenever you’re ready.':$('model').value==='script'?'No language model selected.':(modelErrorText||'Open Settings to retry or choose another model.'))
})};
$('mic-test').onclick=async()=>{
  if(active||micPreflightJob)return;
  if(micPreflightState==='ready')releaseMicPreflight();
  if(testingMic){testingMic=false;audio.stop(false,false);idleMeter();$('mic-test').textContent='Test microphone';detail('Mic test ended.');return}
  const rev=++micRevision;
  try{testingMic=true;$('mic-test').textContent='Stop mic test';await bounded(audio.start({test:true}),15000);
    if(testingMic&&rev===micRevision)detail('Speak to check the blue microphone meter.')}
  catch{if(testingMic&&rev===micRevision){audio.stop(false,false);testingMic=false;$('mic-test').textContent='Test microphone';detail('Allow microphone access, then try again.')}}
};
$('audio-test').onclick=async()=>{try{await bounded(audio.playTest(),3000);detail('Test tone · check the green meter.')}catch{detail('Sound failed. Check audio output.')}};
$('sample-test').onclick=async()=>{
  if(active||testing)return;
  const session=book.session;
  testing=true;controls();
  const valid=()=>testing&&!active&&session===book.session;
  try{
    const ctx=await bounded(audio.unlock(),2500);
    const buffer=await bounded(fetch('./voice-test.wav').then(r=>r.arrayBuffer()).then(x=>ctx.decodeAudioData(x)),5000);
    status('Preparing speech sample…','This uses a fixed test recording.');
    if(!await prepareStreaming()||!valid())throw Error();
    const id=sampleSegmentId='sample-'+Date.now();
    streaming.start(id);
    const data=buffer.getChannelData(0),pcm=resample16k(data,buffer.sampleRate);
    await audio.play(data,buffer.sampleRate,undefined,1,{isCurrent:valid});
    for(let i=0;valid()&&i<pcm.length;i+=1600){streaming.push(pcm.slice(i,i+1600),16000,id);await new Promise(r=>setTimeout(r,100))}
    if(!valid())return;
    const t=now(),result=await streaming.finish(id);
    if(valid()){interim(result);status(result?'Speech sample recognized':'No speech detected');detail('Final decode only · '+Math.round(now()-t)+' ms.')}
  }catch{if(valid())status('Sample unavailable','Check speech preparation and try again.')}
  finally{if(valid()){if(sampleSegmentId)streaming.cancel(sampleSegmentId);sampleSegmentId=null;testing=false;controls()}}
};
const pathwayHash='cd3bcab3e3718ceb8a9ce5a49e72e639541d0181a37b49c97e3aab051b89fecc';
async function loadGraph(source){
  const data=await bounded((async()=>{
    if(!source.arrayBuffer)return source.json();
    const bytes=await source.arrayBuffer();
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    if(sha!==pathwayHash)throw Error('Select the unchanged Emily export.');
    return JSON.parse(new TextDecoder().decode(bytes));
  })(),7000);
  const checked=normalize(data);if(active)return;
  graph=checked;node=null;$('graphstats').textContent=graph.nodeCount+' nodes · '+graph.edgeCount+' routes';
  $('filename').textContent='Emily · verified original pathway';$('route').textContent='Ready';
  status('Ready to call','Allow microphone access when prompted. Use fictional details for practice.');controls();
  preload(scriptedText(graph.start,{first_name:'Daniel'}),graph.start.name,false);
}
async function restore(){
  try{const r=await bounded(fetch('./emily.json',{cache:'no-cache'}),7000);if(!r.ok)throw Error();await loadGraph(r)}
  catch{status('Unable to verify the pathway','Restore the original export before calling.');controls()}
}
$('file').onchange=async e=>{
 try{const f=e.target.files[0];if(!f||active)return;if(f.size>2e6)throw Error();await loadGraph(f)}
 catch{status('File did not match Emily','Only the original unmodified export is accepted.')}
};
function resetDelivery(){score.clear();$('overlay').value='';$('overlay-state').textContent='No delivery overlay.'}
$('restore').onclick=()=>{resetDelivery();return restore()};
$('drop-overlay').onclick=resetDelivery;
$('overlay').onchange=async e=>{
  const f=e.target.files?.[0];if(!f||active||testing||!graph)return;
  const sourceGraph=graph;
  try{const result=await score.loadVariant(f,graph,{first_name:$('first').value.trim()||'Daniel'},literalReply,()=>!active&&!testing&&graph===sourceGraph);
    $('delivery-cues').checked=true;$('overlay-state').textContent=result.n+' of '+result.all+' matching spans accepted for delivery. Other lines and all routes remain unchanged.';
  }catch{$('overlay-state').textContent='No change. Check the format and words, or use separate scene preview.'}
  e.target.value='';
};
$('delivery-style').onchange=controls;
$('delivery-cues').onchange=controls;
function drawerOpen(open){
  $('drawer').hidden=!open;
  for(const id of ['settings-toggle','options-toggle'])$(id).setAttribute?.('aria-expanded',String(open));
  if(open){$('drawer').scrollIntoView?.({behavior:'smooth',block:'nearest'});$('settings-close').focus?.({preventScroll:true})}
  else $('settings-toggle').focus?.({preventScroll:true});
}
$('settings-toggle').onclick=$('options-toggle').onclick=()=>drawerOpen($('drawer').hidden);
$('settings-close').onclick=()=>drawerOpen(false);
$('transcript-toggle').onclick=()=>{
  const el=$('conversation');el.hidden=!el.hidden;
  $('transcript-toggle').setAttribute?.('aria-expanded',String(!el.hidden));
  if(!el.hidden){el.scrollIntoView?.({behavior:'smooth',block:'nearest'});$('log').scrollTop=$('log').scrollHeight}
};
document.addEventListener?.('keydown',e=>{if(e.key==='Escape'&&!$('drawer').hidden)drawerOpen(false)});
try{const saved=globalThis.localStorage?.getItem('emily.ringTone');if(saved!==null&&saved!==undefined)$('ring-tone').checked=saved!=='off'}catch{}
$('ring-tone').onchange=()=>{try{globalThis.localStorage?.setItem('emily.ringTone',$('ring-tone').checked?'on':'off')}catch{}};
let voicePrepJob=null;
function prepareIdleHumanVoice(){
  if(active||voicePrepJob)return voicePrepJob;
  selectHumanVoice(Object.hasOwn(VOICE_CHOICES,$('voice-quality')?.value)?$('voice-quality').value:'live');
  const btn=$('prepare-human-voice');
  if(humanVoiceState().ready){voicePrepState='ready';if(btn){btn.disabled=true;btn.textContent='Natural voice ready'}controls();return Promise.resolve(true)}
  voicePrepState='loading';if(btn){btn.disabled=true;btn.textContent='Preparing natural voice…'}controls();
  const p=warmHumanVoice(message=>{if(btn&&!active)btn.textContent=message}).then(ok=>{
    voicePrepState=ok?'ready':'failed';if(btn){btn.disabled=!!ok;btn.textContent=ok?'Natural voice ready':'Retry natural voice'}controls();return ok;
  }).catch(()=>{voicePrepState='failed';if(btn){btn.disabled=false;btn.textContent='Retry natural voice'}controls();return false})
    .finally(()=>{if(voicePrepJob===p)voicePrepJob=null});
  voicePrepJob=p;return p;
}
function warmVoiceAtIdle(){if(!active&&!voicePrepJob&&voicePrepState!=='failed')void prepareIdleHumanVoice()}
try{const saved=localStorage.getItem('emily.voiceQuality');if(Object.hasOwn(VOICE_CHOICES,saved))$('voice-quality').value=saved;else if($('voice-quality'))$('voice-quality').value='live';}catch{}
$('voice-quality')?.addEventListener('change',()=>{if(!active&&!voicePrepJob){const selected=$('voice-quality').value;try{localStorage.setItem('emily.voiceQuality',selected)}catch{}selectHumanVoice(selected);voicePrepState='idle';void prepareIdleHumanVoice();}});
$('prepare-human-voice')?.addEventListener('click',()=>{if(!active)void prepareIdleHumanVoice()});
storageNotice();controls();void restore();void prepareIdleHumanVoice().finally(()=>prepareStreaming());
