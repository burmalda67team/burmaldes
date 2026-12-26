// Local only. Keep the development code outside public/.
const fs=require('node:fs'),{spawnSync}=require('node:child_process')
process.chdir(__dirname)
if(!fs.existsSync('.dev.vars')){
 console.log('Choose a local room code (8-80 letters or numbers). Input is hidden. Press Enter.')
 const stdin=process.stdin
 if(!stdin.isTTY)process.exit(1)
 stdin.setRawMode(true);stdin.resume();stdin.setEncoding('utf8')
 let code=''
 stdin.on('data',keys=>{
 for(const k of keys){
 if(k==='\u0003')process.exit(1)
 if(k==='\r'||k==='\n'){
 if(code.length<8){console.log('At least 8 characters.');continue}
 stdin.setRawMode(false);stdin.pause()
 fs.writeFileSync('.dev.vars','ROOM_CODE='+code+'\n',{flag:'wx',mode:0o600})
 return start()
 }
 if(k==='\b'||k==='\u007f')code=code.slice(0,-1)
 else if(/[A-Za-z0-9_-]/.test(k)&&code.length<80)code+=k
 }
 })
}else start()
function start(){
 const child=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','dev','--local','--port','8794','--ip','127.0.0.1','--show-interactive-dev-session=false'],{stdio:'inherit'})
 process.exit(child.status??1)
}
