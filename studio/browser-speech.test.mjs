import assert from 'node:assert/strict';
import {BrowserSpeech} from '../browser-speech.js';
let fake;
const b=new BrowserSpeech({factory:()=>fake={start(){this.onstart?.()},abort(){}}});
assert.equal(b.start(),false);
b.setAllowed(true);assert.equal(b.start(),true);
assert.equal(b.begin(1),true);
function event(text,final,idx=0){const r=[{transcript:text,confidence:.9}];r.isFinal=final;fake.onresult({resultIndex:idx,results:Array.from({length:idx},()=>[]).concat([r])})}
event('Hey can you come',false);
const p=b.finish(1,1000);
event('Hey, can you come tell me a joke?',true);
assert.equal(await p,'Hey, can you come tell me a joke?');
assert.equal(b.begin(2),true);const p2=b.finish(2,15);assert.equal(await p2,'');
assert.equal(b.begin(3),true);b.stop();assert.equal(b.running,false);
console.log('Native speech adapter: consent gate, interim revision, final result, no-result fallback and stop passed');
