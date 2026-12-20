'use strict';
const {validatePending}=require('../dist/policy.js');
const {validateVerified}=require('../dist/checkpoint.js');
const {inspectProvider,failureDiagnostic,BackupFailure}=require('../dist/receipt-diagnostics.js');
const {readProgress,readLastOutcome}=require('./receipt-progress.cjs');
async function runLocal({store,provider,config,pipeline,ports,workspace,githubToken,gitlabToken,full=false,runId=null,sourceReader}){
 const release=store.acquire();if(!release)return {status:'busy',reason:'lock_present'};
 let receipt=null,lastOutcome=null,lastProgressAt=-Infinity,lastProgress=null;
 const withLast=()=>lastOutcome?{lastOutcome}:{};
 const save=()=>store.write('receipt.json',receipt);
 const progress=value=>{
  const next=readProgress(value),at=ports.clock(),previous=lastProgress;
  if(!next)return;
  const edge=next.stage!==previous?.stage||next.pass!==previous?.pass||next.checked===next.total&&previous?.checked!==next.checked;
  if(!edge&&at-lastProgressAt<1000&&at>=lastProgressAt)return;
  lastProgress=next;lastProgressAt=at;
  try{store.write('receipt.json',{...receipt,progress:next});receipt.progress=next;}catch{/* Progress is not a storage prerequisite for backup. */}
 };
 const block=reason=>{receipt={runId,status:'blocked',phase:'finished',reason,startedAt:new Date(ports.clock()).toISOString(),finishedAt:new Date(ports.clock()).toISOString(),counts:{},...withLast()};save();return {status:'blocked',reason};};
 try{
  try{const before=store.read('receipt.json');lastOutcome=readLastOutcome(before,ports.clock())||readLastOutcome(before?.lastOutcome,ports.clock());}catch{}
  const raw=store.read('pending.json'),baseline=store.read('baseline.json');
  if(!raw||baseline?.version!==1||!Number.isFinite(Date.parse(baseline.startedAt)))return block('seed_required');
  const prior=validatePending(raw);
  const age=ports.clock()-Date.parse(baseline.startedAt);
  if(age<0||(!full&&age>config.sync.activityHours*3600000))return block('discovery_gap');
  receipt={runId,status:'running',phase:'preflight',startedAt:new Date(ports.clock()).toISOString(),counts:{pending:prior.size},...withLast()};save();
  let plan,result,baselinePending=false,diagnostic;
  const write=(name,value)=>{
   try{store.write(name,value);}catch(e){throw new BackupFailure({stage:'local_state',code:'failed'},'Backup state write failed',e);}
  };
  const state={
   getPending:()=>new Set(prior),
   getVerified:()=>validateVerified(store.read('pending.json')?.verified),
   writePlan(value){plan=value;write('plan.json',value);baselinePending=true;},
   setPending(names,verified=state.getVerified()){
    const values=[...validatePending({version:1,names:[...names]})].sort();
    write('pending.json',{version:1,names:values,verified:validateVerified(verified)});
    if(baselinePending){
     write('baseline.json',{version:1,startedAt:plan.startedAt});baselinePending=false;
     receipt.phase='transfer_verify';delete receipt.progress;Object.assign(receipt.counts,{examined:plan.examined,matched:plan.matched,cached:plan.cached??0,empty:plan.empty,queued:plan.queued.length,pending:values.length});save();
    }else{receipt.counts.pending=values.length;save();}
   },
   writeResult(value){result=value;write('result.json',value);receipt.counts.verified=value.verified.length;receipt.counts.pending=value.pending.length;save();}
  };
  // Explicit reconciliation expands the existing prior queue to all visible eligible
  // sources; the original preflight still verifies owner, visibility and prior coverage.
  if(full){
   const all=await inspectProvider('reconcile_inventory',()=>provider.githubRepositories());
   const owners=new Set(config.source.github.owners.map(x=>x.name.toLowerCase()));
   const exclusions=new Set(config.source.github.exclude.map(x=>x.toLowerCase()));
   for(const repo of all)if(owners.has(repo.owner.login.toLowerCase())&&!repo.fork&&!exclusions.has(repo.full_name.toLowerCase()))prior.add(repo.full_name.toLowerCase());
  }
  let completed=false;
  try{await pipeline({provider,state,config,workspace,githubToken,gitlabToken,audit:full,progress,sourceReader},ports);completed=true;}catch(error){diagnostic=failureDiagnostic(error,receipt.phase);}
  const pending=validatePending(store.read('pending.json')).size;
  const proved=result&&result.pending.length===pending;
  receipt.status=completed&&proved&&pending===0?'complete':proved&&pending>0?'review':'failed';
  receipt.reason=receipt.status==='complete'?'verified':receipt.status==='review'?'pending_repositories':'provider_or_state_failure';
  if(receipt.status==='failed'&&diagnostic)receipt.diagnostic=diagnostic;
  delete receipt.progress;receipt.phase='finished';receipt.finishedAt=new Date(ports.clock()).toISOString();receipt.counts.pending=pending;save();
  return {status:receipt.status,reason:receipt.reason,counts:receipt.counts};
 }catch(error){
  if(receipt){receipt.status='failed';receipt.diagnostic=failureDiagnostic(error,receipt.phase);delete receipt.progress;receipt.phase='finished';receipt.reason='provider_or_state_failure';receipt.finishedAt=new Date(ports.clock()).toISOString();save();}
  return {status:'failed',reason:'provider_or_state_failure'};
 }finally{release();}
}
module.exports={runLocal};
