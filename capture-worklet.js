// No speaker loopback. Stamp each transferable block at capture, not arrival.
class EmilyCapture extends AudioWorkletProcessor {
 constructor(){
  super();
  this.buf=new Float32Array(1024);
  this.at=0;
  this.epoch=0;
  this.port.onmessage=({data})=>{
   this.epoch=data.epoch;
   this.at=0; // discard any pre-mute tail
   this.buf.fill(0);
  };
 }
 process(inputs){
  const c=inputs[0]?.[0];
  if(c)for(let i=0;i<c.length;i++){
   if(!this.at)this.first=currentFrame+i;
   this.buf[this.at++]=c[i];
   if(this.at===this.buf.length){
    const samples=this.buf;
    this.port.postMessage({samples,frame:this.first,epoch:this.epoch},[samples.buffer]);
    this.buf=new Float32Array(1024);this.at=0;
   }
  }
  return true;
 }
}
registerProcessor('emily-capture',EmilyCapture);
