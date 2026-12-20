'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {runPipeline}=require('../dist/pipeline.js'),{runLocal}=require('../local/run.cjs'),{createStore,seed,inspect}=require('../local/state.cjs');
const {readLastOutcome,readProgress}=require('../local/receipt-progress.cjs');
const at=Date.parse('2026-12-20T20:51:25Z'),iso=n=>new Date(n).toISOString();
const config={source:{github:{owners:[{name:'fixture',kind:'user',minVisible:0}],exclude:[],excludeForks:true}},
 destination:{gitlab:{visibility:'private'}},sync:{activityHours:48}};
const refs={'refs/heads/main':'a'.repeat(40)};
test('only actual completed inspection moves progress; sending precedes independently verified refs',async()=>{
 const log=[];let copied=false;
 const repos=['one','two'].map((name,id)=>({id:id+1,full_name:'fixture/'+name,name,clone_url:'https://github.com/fixture/'+name+'.git',owner:{login:'fixture'},pushed_at:iso(at),fork:false}));
 const provider={githubRepositories:async()=>repos,githubUser:async()=> 'fixture',gitlabUser:async()=> 'fixture',verifyRootGroup:async()=>1,
  githubRefs:async()=>refs,rootGroup:'fixtures',
  gitlabRefs:async target=>target.endsWith('/one')||copied?refs:null};
 const state={getPending:()=>new Set(),getVerified:()=>({}),writePlan:plan=>log.push({plan:plan.queued.length}),setPending:()=>{},writeResult:()=>{}};
 await runPipeline({provider,state,config,progress:v=>log.push(v)},{clock:()=>at,sleep:async()=>{},transfer:()=>{copied=true;return {failed:false,rateLimited:[]};}});
 assert.deepEqual(log,[
  {stage:'checking',checked:0,total:2},{stage:'checking',checked:1,total:2},{stage:'checking',checked:2,total:2},{plan:1},
  {stage:'sending',queued:1,pass:'initial'},{stage:'verifying',checked:0,total:1,confirmed:0,pass:'initial'},
  {stage:'verifying',checked:1,total:1,confirmed:1,pass:'initial'}]);
});
test('local receipt retains only last outcome and survives lost telemetry writes without altering checkpoints',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'backup-progress-fixture-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const disk=createStore(directory),plan={version:1,startedAt:iso(at-1000),queued:[],errors:[],examined:2,matched:2,empty:0};
 seed(disk,{version:1,names:[]},plan,at);
 disk.write('receipt.json',{status:'review',phase:'finished',finishedAt:iso(at-1000),counts:{queued:34,verified:31,pending:3,secret:'fixture-secret'},runId:'past-private-run'});
 let clk=at,seen=0;
 const store={...disk,write:(name,value)=>{if(name==='receipt.json'&&value.progress?.stage==='verifying'){seen++;throw Error('fixture progress write lost');}disk.write(name,value);}};
 const pipeline=async({state,progress})=>{
  const last={status:'review',finishedAt:iso(at-1000),counts:{queued:34,verified:31,pending:3}};
  assert.deepEqual(inspect(disk).lastOutcome,last);
  progress({stage:'checking',checked:0,total:3,secret:'fixture-secret'});
  assert.deepEqual(inspect(disk).progress,{stage:'checking',checked:0,total:3});
  progress({stage:'checking',checked:1,total:3});
  assert.equal(inspect(disk).progress.checked,0);
  clk+=1100;progress({stage:'checking',checked:2,total:3});
  assert.equal(inspect(disk).progress.checked,2);assert.equal(inspect(disk).baselineAt,plan.startedAt);
  progress({stage:'checking',checked:3,total:3});
  assert.equal(inspect(disk).progress.checked,3);
  state.writePlan({...plan,startedAt:iso(clk)});state.setPending([]);
  assert.equal(inspect(disk).phase,'transfer_verify');
  progress({stage:'verifying',checked:0,total:0,confirmed:0,pass:'initial'});
  state.writeResult({pending:[],verified:[]});
 };
 const res=await runLocal({store,provider:{},config,pipeline,ports:{clock:()=>clk},runId:'00000000-0000-4000-8000-000000000001'});
 assert.equal(res.status,'complete');assert.equal(seen,1);
 const receipt=disk.read('receipt.json');
 assert.equal(receipt.progress,undefined);assert.equal(inspect(disk).lastOutcome.counts.verified,31);
 assert.ok(!JSON.stringify(receipt).includes('fixture-secret'));assert.ok(!JSON.stringify(receipt).includes('past-private-run'));
 assert.equal(inspect(disk).lockPresent,false);
});
test('zero work is honest; inconsistent or future snapshots are never published',()=>{
 assert.deepEqual(readProgress({stage:'checking',checked:0,total:0}),{stage:'checking',checked:0,total:0});
 assert.equal(readProgress({stage:'checking',checked:2,total:1}),null);
 assert.equal(readProgress({stage:'verifying',checked:1,total:3,confirmed:2,pass:'initial'}),null);
 assert.equal(readLastOutcome({status:'review',finishedAt:iso(at+1),counts:{}},at),null);
 assert.equal(readLastOutcome({status:'complete',phase:'finished',reason:'failed',finishedAt:iso(at),counts:{pending:0}},at),null);
});

test('an interrupted observation does not erase the previous terminal outcome or create nested history',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'backup-progress-restart-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const store=createStore(directory),plan={version:1,startedAt:iso(at-1000),queued:[],errors:[],examined:0,matched:0,empty:0};
 seed(store,{version:1,names:[]},plan,at);
 const lastOutcome={status:'review',finishedAt:iso(at-1000),counts:{queued:5,verified:4,pending:1}};
 store.write('receipt.json',{status:'running',phase:'preflight',startedAt:iso(at),lastOutcome});
 const pipeline=async({state})=>{assert.deepEqual(inspect(store).lastOutcome,lastOutcome);state.writePlan(plan);state.setPending([]);state.writeResult({pending:[],verified:[]});};
 const res=await runLocal({store,provider:{},config,pipeline,ports:{clock:()=>at+1000}});
 assert.equal(res.status,'complete');assert.deepEqual(store.read('receipt.json').lastOutcome,lastOutcome);
});
