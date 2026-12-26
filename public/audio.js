class Capture extends AudioWorkletProcessor {
 constructor(){
  super()
  this.frame=new Float32Array(1920)
  this.n=0
  this.active=false
  this.port.onmessage=({data})=>{this.active=data;this.n=0}
 }
 process(inputs){
  if(!this.active)return true
  const [a,b=a]=inputs[0]
  if(a)for(let i=0;i<a.length;i++){
   this.frame[this.n++]=a[i]
   this.frame[this.n++]=b[i]
   if(this.n===1920){this.port.postMessage(this.frame);this.n=0}
  }
  return true
 }
}
registerProcessor('capture',Capture)
