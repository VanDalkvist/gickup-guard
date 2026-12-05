'use strict';
const {homedir}=require('node:os'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
const {createStore,seed,inspect}=require('./state.cjs');
function createLocalBackup({home=homedir(),env=process.env}={}){
 const directory=path.join(home,'.local','state','gickup-guard','.gickup-guard');
 const configFile=env.BACKUP_CONFIG??path.join(home,'Projects','space_backup','github-backup','config.json');
 const store=createStore(directory);
 async function execute(full){
  if(!path.isAbsolute(configFile))return {status:'blocked',reason:'invalid_config'};
  const missing=['GH_SOURCE_TOKEN','GITLAB_TOKEN','GITLAB_BACKUP_GROUP'].filter(k=>!env[k]?.trim());
  if(missing.length)return {status:'blocked',reason:'credentials_missing',missing};
  if(process.versions.node.split('.')[0]<24)return {status:'blocked',reason:'node_24_required'};
  const childEnv=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS','GH_SOURCE_TOKEN','GITLAB_TOKEN','GITLAB_BACKUP_GROUP'].filter(k=>env[k]!==undefined).map(k=>[k,env[k]]));
  const code=await new Promise(resolve=>{
   const child=spawn(process.execPath,[path.join(__dirname,'worker.cjs'),directory,configFile,full?'full':'incremental'],{env:childEnv,stdio:'ignore',shell:false});
   child.once('error',()=>resolve(1));child.once('close',(code)=>resolve(code??1));
  });
  if(code===4)return {status:'busy',reason:'lock_present'};
  const s=inspect(store);
  const expected=({0:'complete',2:'review',3:'blocked',1:'failed'})[code];
  return s.status===expected?s:{status:'failed',reason:'worker_outcome_unconfirmed',last:s};
 }
 return Object.freeze({run:()=>execute(false),reconcile:()=>execute(true),status:()=>inspect(store),seed:()=>{
  const incoming=path.join(path.dirname(directory),'import');
  return seed(store,JSON.parse(fs.readFileSync(path.join(incoming,'pending.json'),'utf8')),JSON.parse(fs.readFileSync(path.join(incoming,'plan.json'),'utf8')));
 }});
}
module.exports={createLocalBackup};
