'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {validatePending}=require('../dist/policy.js');
const {validateVerified}=require('../dist/checkpoint.js');
const {sanitizeDiagnostic}=require('../dist/receipt-diagnostics.js');
const {readProgress,readLastOutcome}=require('./receipt-progress.cjs');
const natural=x=>Number.isSafeInteger(x)&&x>=0;
const safeTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const stateDirectory=home=>path.join(home,'.local','state','gickup-guard','.gickup-guard');
function createStore(directory){
 if(!path.isAbsolute(directory))throw Error('invalid_state_directory');
 function prepare(){
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const s=fs.lstatSync(directory);
  if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o077)!==0)throw Error('unsafe_state_directory');
 }
 const file=name=>path.join(directory,name);
 function read(name){
  try{
   const p=file(name),s=fs.lstatSync(p);
   if(!s.isFile()||s.uid!==process.getuid()||(s.mode&0o077)!==0||s.size>32*1024*1024)throw Error('unsafe_state_file');
   return JSON.parse(fs.readFileSync(p,'utf8'));
  }catch(e){if(e.code==='ENOENT')return null;throw e;}
 }
 function write(name,value){
  prepare();const dest=file(name),temp=file('.'+randomUUID()+'.tmp');
  let fd;
  try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,dest);const dir=fs.openSync(directory,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
 function acquire(){
  prepare();const p=file('run.lock');let fd;
  try{fd=fs.openSync(p,'wx',0o600);}catch(e){if(e.code==='EEXIST')return null;throw e;}
  try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  return ()=>fs.unlinkSync(p);
 }
 function locked(){try{fs.lstatSync(file('run.lock'));return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
 return {read,write,acquire,locked,directory};
}
function seed(store,raw,plan,now=Date.now()){
 const release=store.acquire();if(!release)return {status:'busy',reason:'lock_present'};
 try{
  if(store.read('pending.json')||store.read('baseline.json'))return {status:'blocked',reason:'already_initialized'};
  const names=[...validatePending(raw)].sort();
  if(plan?.version!==1||!safeTime(plan.startedAt)||Date.parse(plan.startedAt)>now||!Array.isArray(plan.queued)||!Array.isArray(plan.errors))throw Error('invalid_migration_plan');
  // The downloaded queue can be postflight or the conservative preflight queue.
  const candidates=validatePending({version:1,names:[...plan.queued,...plan.errors].map(x=>x?.name)});
  if(names.some(n=>!candidates.has(n)))throw Error('migration_artifact_mismatch');
  store.write('pending.json',{version:1,names,verified:validateVerified(raw.verified)});
  store.write('baseline.json',{version:1,startedAt:plan.startedAt});
  return {status:'seeded',pending:names.length};
 }finally{release();}
}
function inspect(store){
 try{
  const pending=store.read('pending.json'),baseline=store.read('baseline.json'),receipt=store.read('receipt.json');
  const count=pending?[...validatePending(pending)].length:null;
  const locked=store.locked();
  const valid=baseline?.version===1&&safeTime(baseline.startedAt);
  const states=['running','complete','review','failed','blocked'];
  const reasons=['verified','pending_repositories','provider_or_state_failure','discovery_gap','seed_required','credentials_missing','lock_present','invalid_config','transport_unavailable'];
  const counts={};for(const k of ['examined','matched','cached','empty','queued','verified','pending'])if(natural(receipt?.counts?.[k]))counts[k]=receipt.counts[k];
  const diagnostic=receipt?.status==='failed'?sanitizeDiagnostic(receipt.diagnostic):undefined;
  const progress=locked&&receipt?.status==='running'?readProgress(receipt.progress):null;
  const lastOutcome=readLastOutcome(receipt?.lastOutcome,Date.parse(receipt?.startedAt??''));
  return {...(diagnostic?{diagnostic}:{}),...(progress?{progress}:{}),...(lastOutcome?{lastOutcome}:{}),runId:typeof receipt?.runId==='string'&&/^[a-f0-9-]{36}$/.test(receipt.runId)?receipt.runId:null,status:locked?'locked':!valid||pending===null?'uninitialized':states.includes(receipt?.status)?(receipt.status==='running'?'interrupted':receipt.status):'ready',lockPresent:locked,pending:count,
    baselineAt:valid?baseline.startedAt:null,startedAt:safeTime(receipt?.startedAt)?receipt.startedAt:null,finishedAt:safeTime(receipt?.finishedAt)?receipt.finishedAt:null,
    phase: ['preflight','transfer_verify','finished'].includes(receipt?.phase)?receipt.phase:null,reason:reasons.includes(receipt?.reason)?receipt.reason:null,counts};
 }catch{return {status:'blocked',reason:'state_unavailable',lockPresent:null,pending:null,counts:{}};}
}
module.exports={stateDirectory,createStore,seed,inspect};
