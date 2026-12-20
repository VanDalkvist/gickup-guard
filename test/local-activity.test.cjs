'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {parseWorker,createLocalBackupActivity}=require('../local/activity.cjs');
const {stateDirectory}=require('../local/state.cjs');
const id='11111111-2222-4333-8444-555555555555',other='11111111-2222-4333-8444-666666666666';
const home='/fixture/home',directory=stateDirectory(home),at=Date.parse('2026-12-20T20:51:25Z');
const iso=t=>new Date(t).toISOString();
const args=(idValue=id)=>'/usr/bin/node /fixture/gickup-guard/local/worker.cjs '+directory+' /private/config.json full '+idValue;
const check={uid:501,directory,runId:id,lockedAt:at};
test('worker proof rejects different owner, stale/reused PID time, different run and wrong argv',()=>{
 assert.equal(parseWorker('501 Sun Dec 20 20:51:24 2026 '+args(),check),'full');
 assert.equal(parseWorker('501 Sun Dec 20 20:51:24 2026 '+args().replace(' full ',' incremental '),check),'incremental');
 for(const line of ['99 Sun Dec 20 20:51:24 2026 '+args(),'501 Sun Dec 20 20:45:00 2026 '+args(),
  '501 Sun Dec 20 20:51:24 2026 '+args(other),'501 Sun Dec 20 20:51:24 2026 '+args().replace('/local/worker.cjs','/else.cjs'),
  '501 Sun Dec 20 20:51:24 2026 '+args().replace(directory,'/another/private/state')]){
  assert.equal(parseWorker(line,check),null);
 }
});
test('recent start is unverified until probe, same running receipt follows phases, dead old process is hidden',async()=>{
 let now=at,mode='full',lock={pid:1001,startedAt:iso(at-1000)},receipt={runId:id,status:'running',phase:'preflight',startedAt:iso(at),finishedAt:null,counts:{pending:0,token:'private token'}};
 const a=createLocalBackupActivity({home,uid:501,now:()=>now,read:()=>({receipt,lock}),probe:async()=>mode});
 const flushed=()=>new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(a.snapshot(),{state:'unverified',phase:'preflight',counts:{pending:0}});
 await flushed();now+=2000;
 assert.deepEqual(a.snapshot(),{state:'running',phase:'preflight',mode:'full',counts:{pending:0}});
 receipt={...receipt,phase:'transfer_verify',counts:{examined:11,matched:7,queued:4,pending:4},secret:'raw'};
 now+=2000;await flushed();const transfer=a.snapshot();
 assert.deepEqual(transfer,{state:'running',phase:'transfer_verify',mode:'full',counts:{examined:11,matched:7,queued:4,pending:4}});
 assert.equal(JSON.stringify(transfer).includes(id),false);
 mode=null;now+=180000;await flushed();assert.equal(a.snapshot(),null);
 await flushed();now+=2000;assert.equal(a.snapshot(),null);
 lock=null;receipt={...receipt,status:'complete',reason:'verified',phase:'finished',finishedAt:iso(now),counts:{pending:0,verified:4}};
 now+=2000;assert.deepEqual(a.snapshot(),{state:'complete',phase:'finished',finishedAt:receipt.finishedAt,counts:{pending:0,verified:4}});
 now+=301000;assert.deepEqual(a.snapshot(),{state:'complete',phase:'historical',finishedAt:receipt.finishedAt,counts:{pending:0,verified:4}});
});
test('invalid, future or different receipt timestamps are never active',()=>{
 const make=(delta,lock)=>createLocalBackupActivity({home,uid:501,now:()=>at,
  read:()=>({receipt:{runId:id,status:'running',phase:'preflight',startedAt:iso(at+delta),finishedAt:null},lock}),probe:async()=>{throw Error('must not probe');}}).snapshot();
 assert.equal(make(1000,{pid:1,startedAt:iso(at)}),null);
 assert.equal(make(0,{pid:1,startedAt:iso(at+1000)}),null);
 assert.equal(make(0,{pid:1,startedAt:iso(at-61000)}),null);
 assert.equal(make(0,{pid:{},startedAt:iso(at-1000)}),null);
});
test('bad receipt symlink and nonprivate folder fail closed',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'backup-view-fixture-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const directory=stateDirectory(home);
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const target=path.join(home,'fixture.json');
 fs.writeFileSync(target,JSON.stringify({runId:id,status:'complete',reason:'verified',phase:'finished',startedAt:iso(at),finishedAt:iso(at),counts:{pending:0}}),{mode:0o600});
 fs.symlinkSync(target,path.join(directory,'receipt.json'));
 const a=()=>createLocalBackupActivity({home,now:()=>at}).snapshot();
 assert.equal(a(),null);
 fs.unlinkSync(path.join(directory,'receipt.json'));
 fs.copyFileSync(target,path.join(directory,'receipt.json'));
 fs.chmodSync(directory,0o755);
 assert.equal(a(),null);
});

test('native ps attests one synthetic running worker without exposing the process identity',{skip:process.platform==='win32'},async t=>{
 const {spawn}=require('node:child_process'),{once}=require('node:events');
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'backup-probe-fixture-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const directory=stateDirectory(home), script=path.join(home,'gickup-guard/local/worker.cjs');
 fs.mkdirSync(path.dirname(script),{recursive:true});fs.writeFileSync(script,'setTimeout(()=>{},10000);');
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const child=spawn(process.execPath,[script,directory,'/fixture/config.json','full',id],{stdio:'ignore'});
 t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill();});
 await once(child,'spawn');
 const startedAt=new Date().toISOString();
 fs.writeFileSync(path.join(directory,'run.lock'),JSON.stringify({pid:child.pid,startedAt}),{mode:0o600});
 fs.writeFileSync(path.join(directory,'receipt.json'),JSON.stringify({runId:id,status:'running',phase:'preflight',startedAt,finishedAt:null,counts:{pending:0}}),{mode:0o600});
 const a=createLocalBackupActivity({home});
 assert.equal(a.snapshot().state,'unverified');
 await new Promise(resolve=>setTimeout(resolve,2100));
 assert.deepEqual(a.snapshot(),{state:'running',phase:'preflight',counts:{pending:0},mode:'full'});
});

test('while owner cannot be confirmed, retain previous result separately without showing stale progress',()=>{
 const lastOutcome={status:'review',finishedAt:iso(at-86400000),counts:{queued:6,verified:4,pending:2}};
 const receipt={runId:id,status:'running',phase:'preflight',startedAt:iso(at-180000),finishedAt:null,lastOutcome,progress:{stage:'checking',checked:2,total:8}};
 const view=createLocalBackupActivity({home,now:()=>at,uid:501,read:()=>({receipt,lock:null})}).snapshot();
 assert.deepEqual(view,{state:'review',phase:'previous_result',finishedAt:lastOutcome.finishedAt,counts:lastOutcome.counts});
 assert.equal(view.progress,undefined);
});
