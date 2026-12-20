'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {stateDirectory}=require('./state.cjs');
const {readProgress,readLastOutcome}=require('./receipt-progress.cjs');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const terminal=new Set(['complete','review','failed','blocked']);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const time=x=>typeof x==='string'?Date.parse(x):NaN;

function readPrivateJson(file,uid,limit){
 const b=Buffer.alloc(limit+1);
 let fd;
 try{
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const s=fs.fstatSync(fd);
  if(!s.isFile()||s.uid!==uid||(s.mode&0o077)!==0||s.size<1||s.size>limit)return null;
  const n=fs.readSync(fd,b,0,b.length,0);
  return n===s.size?JSON.parse(b.toString('utf8',0,n)):null;
 }catch{return null;}finally{if(fd!==undefined)fs.closeSync(fd);}
}

function sampleFiles(directory,uid){
 if(!Number.isSafeInteger(uid))return {};
 try{
  const owner=fs.lstatSync(directory);
  if(!owner.isDirectory()||owner.uid!==uid||(owner.mode&0o077)!==0)return {};
 }catch{return {};}
 return {receipt:readPrivateJson(path.join(directory,'receipt.json'),uid,16384),lock:readPrivateJson(path.join(directory,'run.lock'),uid,512)};
}

function parseWorker(stdout,{uid,directory,runId,lockedAt}){
 const row=/^\s*(\d+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)\s+(full|incremental)\s+([a-f0-9-]+)\s*$/.exec(stdout);
 if(!row||Number(row[1])!==uid||row[5]!==runId)return null;
 const started=Date.parse(row[2]+' GMT');
 if(!Number.isFinite(started)||started>lockedAt+1000||lockedAt-started>60000)return null;
 if(!row[3].includes('/gickup-guard/local/worker.cjs '+directory+' '))return null;
 return row[4];
}

function probeWorker(input){
 return new Promise(resolve=>{
  try{execFile('/bin/ps',['-ww','-p',String(input.pid),'-o','uid=','-o','lstart=','-o','command='],
   {env:{LC_ALL:'C',TZ:'UTC'},encoding:'utf8',timeout:750,killSignal:'SIGKILL',maxBuffer:8192,shell:false},
   (error,stdout)=>resolve(error?null:parseWorker(stdout,input))).stdin?.end();
  }catch{resolve(null);}
 });
}

const countsOf=receipt=>Object.fromEntries(['examined','matched','queued','pending','verified']
 .filter(key=>Number.isSafeInteger(receipt?.counts?.[key])&&receipt.counts[key]>=0).map(key=>[key,receipt.counts[key]]));

function createLocalBackupActivity({home,uid=process.getuid?.(),now=Date.now,read=sampleFiles,probe=probeWorker}){
 if(typeof home!=='string'||!path.isAbsolute(home))throw Error('invalid_activity_home');
 const directory=stateDirectory(home);
 let cached=null,last=-Infinity,pending=false,owner=null,currentIdentity=null;
 return {
  snapshot(){
   const at=now();
   if(at-last<2000&&at>=last)return cached;
   last=at;
   const {receipt,lock}=read(directory,uid);
   cached=null;currentIdentity=null;
   if(!receipt||typeof receipt.runId!=='string'||!uuid.test(receipt.runId))return null;
   const startedAt=time(receipt.startedAt),finishedAt=time(receipt.finishedAt),lockedAt=time(lock?.startedAt);
   if(!Number.isFinite(startedAt)||startedAt>at)return null;
   if(terminal.has(receipt.status)&&(receipt.status!=='complete'||receipt.reason==='verified'&&receipt.counts?.pending===0)&&receipt.phase==='finished'&&finishedAt>=startedAt&&finishedAt<=at){
    cached={state:receipt.status,phase:at-finishedAt<=300000?'finished':'historical',finishedAt:new Date(finishedAt).toISOString(),counts:countsOf(receipt)};return cached;
   }
   const lastOutcome=readLastOutcome(receipt.lastOutcome,startedAt);
   const historical=()=>lastOutcome?{state:lastOutcome.status,phase:'previous_result',finishedAt:lastOutcome.finishedAt,counts:lastOutcome.counts}:null;
   if(receipt.status!=='running'||receipt.finishedAt!==null||!['preflight','transfer_verify'].includes(receipt.phase))return null;
   if(!positive(lock?.pid)||!Number.isFinite(lockedAt)||lockedAt>startedAt||startedAt-lockedAt>60000){cached=historical();return cached;}
   const identity=JSON.stringify([receipt.runId,lock.pid,lockedAt]);currentIdentity=identity;
   const operation=owner?.identity===identity&&at-owner.at<=3500&&at>=owner.at?owner.mode:null;
   if(!pending){
    pending=true;
    Promise.resolve().then(()=>probe({pid:lock.pid,uid,directory,runId:receipt.runId,lockedAt})).then(mode=>{
     if(currentIdentity===identity)owner={identity,at:now(),mode:['full','incremental'].includes(mode)?mode:null};
    },()=>{if(currentIdentity===identity)owner=null;}).finally(()=>{pending=false;});
   }
   const progress=operation?readProgress(receipt.progress):null;
   if(operation||at-startedAt<=120000)cached={state:operation?'running':'unverified',phase:receipt.phase,counts:countsOf(receipt),
    ...(operation?{mode:operation}:{}),...(progress?{progress}:{}),...(lastOutcome?{lastOutcome}:{})};
   else cached=historical();
   return cached;
  }
 };
}
module.exports={createLocalBackupActivity,parseWorker};
