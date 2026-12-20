'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {FileState} = require('../dist/state.js');
const {preflight} = require('../dist/pipeline.js');
const {fingerprintRefs} = require('../dist/checkpoint.js');
const {createLocalSourceReader} = require('../dist/transport.js');

const now = new Date('2027-01-01T04:00:00Z');
const refs = {'refs/heads/main':'a'.repeat(40),'refs/tags/v1':'b'.repeat(40),'refs/tags/v1^{}':'c'.repeat(40)};
const config = {version:1,source:{github:{owners:[{name:'example',kind:'user',minVisible:6}],exclude:[],excludeForks:true}},
  destination:{gitlab:{visibility:'private'}},sync:{activityHours:48}};
const dir = t => {const d=fs.mkdtempSync(path.join(os.tmpdir(),'guard-ref-window-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const remote = name => 'https://github.com/example/'+name+'.git';

async function observe(t, {window, audit=false, timing=false}) {
  const d=dir(t), state=new FileState(d), names=['a','b','c','d','e','f'];
  const repos=names.map((name,i)=>({name,id:i+100,owner:{login:'example'},full_name:'example/'+name,fork:false,
    pushed_at:now.toISOString(),clone_url:remote(name)})).reverse();
  state.write('pending.json',{version:1,names:['example/d'],verified:{100:{target:'mirror/a',fingerprint:fingerprintRefs(refs),verifiedAt:now.toISOString()}}});
  let active=0, peak=0; const starts=[], finishes=[], gitlab=[], progress=[];
  const source=async url=>{
    const i=repos.findIndex(r=>r.clone_url===url),name=repos[i].name;
    starts.push(name);active++;peak=Math.max(active,peak);
    try {
      await delay(timing?40:(name==='a'?34:5));
      if(name==='b') throw Error('local fixture auth failure');
      return name==='c'?{}:refs;
    }finally{active--;finishes.push(name);}
  };
  const provider={rootGroup:'isolated',githubRepositories:async()=>repos,githubUser:async()=>'example',
    gitlabUser:async()=>'mirror',verifyRootGroup:async()=>1,githubRefs:source,
    gitlabRefs:async target=>{gitlab.push(target);return target==='mirror/d'?null:refs;}};
  const started=performance.now();
  const plan=await preflight({config,state,provider,audit,sourceReader:window?source:undefined,progress:p=>progress.push(p)},now);
  assert.equal(active,0);
  return {plan,elapsed:performance.now()-started,starts,finishes,gitlab,peak,progress,pending:[...state.getPending()],verified:state.getVerified()};
}
test('local source-only window is bounded and keeps plan/checkpoint/progress order',async t=>{
  const serial=await observe(t,{}), faster=await observe(t,{window:true}), audit=await observe(t,{window:true,audit:true});
  for(const key of ['plan','pending','verified','starts','gitlab','progress'])assert.deepEqual(faster[key],serial[key],key);
  assert.equal(faster.peak,3); assert.equal(serial.peak,1); assert.equal(audit.peak,1);
  assert.notDeepEqual(faster.starts,faster.finishes);
  assert.deepEqual(faster.gitlab,['mirror/d','mirror/e','mirror/f']);
  assert.deepEqual(faster.pending,['example/b','example/d']);
  assert.equal(faster.plan.cached,1);
  assert.equal(faster.plan.empty,1);
  assert.equal(faster.plan.queued[0].refs['refs/tags/v1^{}'],'c'.repeat(40));
  assert.deepEqual(faster.progress.map(x=>x.checked),[0,1,2,3,4,5,6]);
});
test('synthetic fixed-latency experiment reports wall time without a CI timing threshold',async t=>{
  const a=await observe(t,{timing:true}), b=await observe(t,{window:true,timing:true});
  assert.equal(a.peak,1);assert.equal(b.peak,3);
  assert.deepEqual(a.plan,b.plan);
  t.diagnostic('serial='+a.elapsed.toFixed(1)+'ms window='+b.elapsed.toFixed(1)+'ms (synthetic)');
});
test('terminal explicit 429 imposes a shared retry gate on following source reads',async()=>{
  let clock=0, n=0;
  const times=[];
  const read=createLocalSourceReader({
    clock:()=>clock, wait:async ms=>{clock+=ms;},
    attempt:async url=>{
      times.push([url,clock]);
      if(url===remote('a') && ++n<=4) return{status:128,stderr:'remote: limited\nfatal: The requested URL returned error: 429\n'};
      return{status:0,stdout:'a\trefs/heads/main\nb\trefs/tags/v1\nc\trefs/tags/v1^{}\n'};
    }});
  await assert.rejects(read(remote('a'),{}),/inspection failed/);
  const x=await read(remote('b'),{});
  assert.deepEqual(times.map(r=>r[1]),[0,60000,120000,180000,240000]);
  assert.deepEqual(x,{'refs/heads/main':'a','refs/tags/v1':'b','refs/tags/v1^{}':'c'});
});
test('read transport runs actual Git child command with exact URL, same bounded output and no credentials in args',async t=>{
  const d=dir(t), git=path.join(d,'git');
  const source=remote('test');
  fs.writeFileSync(git, '#!'+process.execPath+'\n'+
    'if(JSON.stringify(process.argv.slice(2))!==JSON.stringify(["ls-remote",'+JSON.stringify(source)+'])||process.env.GIT_CONFIG_VALUE_0!=="fixture-only") process.exit(20);\n'+
    'if(process.env.TEST_OVERFLOW) process.stdout.write("x".repeat(9*1024*1024)); else process.stdout.write("a\\trefs/heads/main\\nb\\trefs/tags/v1\\nc\\trefs/tags/v1^{}\\n");\n',
    {mode:0o700});
  const read=createLocalSourceReader();
  const env={PATH:d,GIT_CONFIG_VALUE_0:'fixture-only',GIT_TERMINAL_PROMPT:'0'};
  assert.deepEqual(await read(source,env),{'refs/heads/main':'a','refs/tags/v1':'b','refs/tags/v1^{}':'c'});
  await assert.rejects(read(source,{...env,TEST_OVERFLOW:'1'}),/limit exceeded/);
});

test('native read uses the existing timeout without retrying a parent-enforced deadline or accepting partial stdout',async t=>{
  const child=require('node:child_process'),attempts=[],sleeps=[];let stdinClosed=0;
  t.mock.method(child,'execFile',(cmd,args,options,callback)=>{
    attempts.push({cmd,args,options});
    queueMicrotask(()=>callback({killed:true},'partial\trefs/heads/main\n',''));
    return {stdin:{end(){stdinClosed++;}}};
  });
  const read=createLocalSourceReader({wait:async ms=>sleeps.push(ms)});
  await assert.rejects(read(remote('timeout'),{}),/inspection failed: git ls-remote timeout/);
  assert.deepEqual(sleeps,[]); assert.equal(attempts.length,1); assert.equal(stdinClosed,1);
  for(const x of attempts){
    assert.equal(x.options.timeout,90000);assert.equal(x.options.killSignal,'SIGKILL');assert.equal(x.options.shell,false);
  }
});

test('concurrent 503 retry waits out the shared 429 deadline from another source',async()=>{
  let now=0; const sleeps=[], calls=[];
  const pause=ms=>new Promise(resolve=>sleeps.push({until:now+ms,resolve}));
  async function advance(to){
    now=to;
    for(const s of sleeps.splice(0)) if(s.until<=now)s.resolve();else sleeps.push(s);
    for(let i=0;i<8;i++)await Promise.resolve();
  }
  const read=createLocalSourceReader({clock:()=>now,wait:pause,attempt:async url=>{
    const retry=calls.some(c=>c[0]===url);calls.push([url,now]);
    if(retry)return {status:0,stdout:'a\trefs/heads/main\n'};
    if(url===remote('a'))return {status:128,stderr:'fatal: The requested URL returned error: 429\n'};
    return {status:128,stderr:'fatal: The requested URL returned error: 503\n'};
  }});
  const all=Promise.all([read(remote('a'),{}),read(remote('b'),{})]);
  await advance(0);assert.equal(calls.length,2);
  await advance(5000);assert.equal(calls.length,2);
  await advance(60000);await all;
  assert.deepEqual(calls.map(c=>c[1]),[0,0,60000,60000]);
});
