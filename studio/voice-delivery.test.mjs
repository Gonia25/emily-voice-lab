import assert from 'node:assert/strict';
import {deliveryPlan,phraseGap} from './voice-delivery.js';
const raw='Well... really? That is fantastic news! Take your time. No rush at all.';
const p=deliveryPlan(raw);assert.equal(p.map(x=>x.text).join(' '),raw);assert(p.some(x=>x.pause>=160));assert(p.some(x=>new Set(p.map(x=>x.rate)).size>1));assert(p.some(x=>x.rate<1.45*.98));
const long=Array.from({length:200},(_,i)=>'word'+i).join(' ')+'.';assert.equal(deliveryPlan(long).map(x=>x.text).join(' '),long);
const focused=deliveryPlan('Now please wait a moment.',{cues:[{kind:'pause',a:3,b:3,value:{ms:500,fixed:true}},{kind:'focus',a:4,b:15,value:2}]});assert.equal(focused.map(x=>x.text).join(' '),'Now please wait a moment.');assert.equal(focused[0].pause,500);assert(focused.some(x=>x.focus.some(q=>q.gain>0)));
const samples=new Float32Array(24000).fill(.1,0,21600);const out=phraseGap({samples,sampleRate:24000},300,true);assert(out.samples.length>samples.length);assert.equal(out.samples[20000],samples[20000]);
console.log('Punctuation, varied speed, scoped emphasis, exact pauses and full text verified.');
