import {renderFastVoice} from '../fast-voice.js';
self.postMessage({ready:true});
self.onmessage=({data})=>{
 const {id,text,rate}=data;
 try{const wav=renderFastVoice(text,rate);self.postMessage({id,wav},[wav])}
 catch(e){self.postMessage({id,error:String(e?.message||e)})}
};
