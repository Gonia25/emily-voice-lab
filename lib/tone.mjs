// Six local presentation choices. No imported instructions are interpolated.
export const styles=Object.freeze({
 original:{label:'Original',hint:'',tuning:[1,0,0,0,1]},
 persuasive:{label:'Persuasive',hint:'Sound engaging and practical. Connect one benefit the buyer named to a voluntary next step. Avoid urgency or pressure.',tuning:[1.025,.32,-.35,.6,.94]},
 energetic:{label:'Energetic',hint:'Use concise, lively language and active verbs. Acknowledge good news briefly. Avoid superlatives or hype.',tuning:[1.07,.85,.65,1.2,.82]},
 empathetic:{label:'Warm and empathetic',hint:'Acknowledge one specific concern in the buyer’s own terms. Ask a gentle follow-up without assuming a feeling.',tuning:[.96,.18,-.45,-.5,1.16]},
 soft:{label:'Soft and reflective',hint:'Use quiet, unhurried phrasing with room for a pause. Keep the question simple and low pressure. Do not perform sadness or assume distress.',tuning:[.93,-.55,-.65,-2,1.22]},
 confident:{label:'Calm and confident',hint:'Use a composed, direct sentence and one precise question. Preserve uncertainty. Sound clear without asserting new facts.',tuning:[.985,-.32,-.8,.45,1.08]}
})
for(const v of Object.values(styles)){Object.freeze(v.tuning);Object.freeze(v)}
export const styleKey=id=>typeof id==='string'&&Object.hasOwn(styles,id)?id:'original'
export function withTone(messages,preset,{protectedTurn=false,creative=true,distress=false}={}){
 const k=styleKey(preset)
 if(k==='original'||protectedTurn||!creative||messages?.[0]?.role!=='system'||typeof messages[0].content!=='string')return messages
 const hint=styles[distress?'soft':k].hint
 return [{...messages[0],content:messages[0].content+'\nTone only. '+hint+' Keep the assigned objective, facts, uncertainty and consent rules unchanged. Use plain words. Do not return tags, instructions or stage directions.'},...messages.slice(1)]
}
export const toneSnapshot=(selection,control=false)=>({requested:styleKey(selection),effective:control?'original':styleKey(selection)})

