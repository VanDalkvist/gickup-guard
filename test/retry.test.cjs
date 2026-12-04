'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FileState } = require('../dist/state');
const { rateLimitedRepos, runGickup } = require('../dist/transport');
const { runPipeline } = require('../dist/pipeline');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const child = require('node:child_process');
const now = Date.parse('2026-11-21T20:00:00Z');
const ref = {'refs/heads/main':'a'.repeat(40)};
const old = {'refs/heads/main':'b'.repeat(40)};
const line = (name, code=429, owner='example-user') => `\x1b[31mERR\x1b[0m unexpected requesting "https://gitlab.com/mirror-user/${name}.git/info/refs?service=git-receive-pack" status code: ${code} git=push stage=gitlab url=https://github.com/${owner}/${name}.git`;
function fixture(t, opts={}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-retry-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const state = new FileState(dir), calls=[], sleeps=[], targets=new Map(), checks=new Map();
  const names = opts.names || ['alpha','beta'];
  const repos = names.map(name=>({full_name:'example-user/'+name,name,owner:{login:'example-user'},fork:false,pushed_at:new Date(now-1000).toISOString(),clone_url:'https://github.com/example-user/'+name+'.git'}));
  let time=now;
  const provider={rootGroup:'safe-backups',githubRepositories:async()=>repos,githubUser:async()=> 'example-user',gitlabUser:async()=> 'mirror-user',verifyRootGroup:async()=>1,githubRefs:async()=>ref,gitlabRefs:async target=>{
    const name=target.split('/').at(-1),n=(checks.get(name)||0)+1;checks.set(name,n);
    if(opts.readError===name && n>1 || opts.preflightError===name)throw Error('inspection unavailable');
    return targets.get(name)||old;
  }};
  const config={version:1,source:{github:{owners:[{name:'example-user',kind:'user',minVisible:1}],excludeForks:true,exclude:[]}},destination:{gitlab:{visibility:'private'}},sync:{activityHours:48}};
  const services={provider,state,config,workspace:dir,githubToken:'fake-source',gitlabToken:'fake-target'};
  const ports={clock:()=>time,sleep:async ms=>{sleeps.push(ms);time+=opts.expire?300001:ms;},transfer:(owner,namespace,selected,excludes,workspace,gh,gl,timeout)=>{
    calls.push({selected:[...selected],timeout});
    assert.ok(selected.every(name=>state.getPending().has('example-user/'+name)),'pending must be durable before every push');
    return opts.transfer({selected,attempt:calls.length,targets});
  }};
  return {state,calls,sleeps,checks,run:()=>runPipeline(services,ports)};
}

test('only exact included GitLab push 429 errors qualify; conflicting or foreign evidence excluded',()=>{
  assert.deepEqual(rateLimitedRepos([line('alpha'),line('beta',422),line('gamma'),line('gamma',422),line('alpha',429,'other'),line('outside'),line('delta').replace('git=push','git=clone')].join('\n'),'example-user',['alpha','beta','gamma','delta']),['example-user/alpha']);
});
test('one workflow recovers targeted 429, retains original snapshot and accumulated SHA verification',async t=>{
  const f=fixture(t,{transfer:({attempt,targets})=>{
    if(attempt===1){targets.set('beta',ref);return {failed:true,rateLimited:['example-user/alpha','example-user/beta','other/outside']};}
    targets.set('alpha',ref);return {failed:false,rateLimited:[]};
  }});
  await f.run();assert.deepEqual(f.calls.map(x=>x.selected),[['alpha','beta'],['alpha']]);assert.deepEqual(f.sleeps,[60000]);assert.equal(f.calls[1].timeout,240000);assert.deepEqual([...f.state.getPending()],[]);assert.deepEqual(f.state.read('result.json').verified.sort(),['example-user/alpha','example-user/beta']);assert.equal(f.state.read('plan.json').queued.length,2);assert.equal(f.checks.get('beta'),2);
});
test('persistent 429 is bounded to one retry and survives in a new FileState',async t=>{
  const f=fixture(t,{names:['alpha'],transfer:()=>({failed:true,rateLimited:['example-user/alpha']})});await assert.rejects(f.run(),/1 repositories still require/);assert.equal(f.calls.length,2);assert.deepEqual([...new FileState(path.dirname(f.state.directory)).getPending()],['example-user/alpha']);
});
test('permanent/unknown error and failed verification remain pending; never replayed',async t=>{
  const f=fixture(t,{names:['alpha','beta','gamma'],readError:'beta',transfer:({attempt,targets})=>{
    if(attempt===2){targets.set('alpha',ref);return {failed:false,rateLimited:[]};}
    return {failed:true,rateLimited:['example-user/alpha','example-user/beta']};
  }});await assert.rejects(f.run(),/2 repositories still require/);assert.deepEqual(f.calls.map(x=>x.selected),[['alpha','beta','gamma'],['alpha']]);assert.deepEqual([...f.state.getPending()],['example-user/beta','example-user/gamma']);assert.deepEqual(f.state.read('result.json').verified,['example-user/alpha']);
});
test('preflight errors cannot enter retry transfer; unresolved error retained',async t=>{
  const f=fixture(t,{preflightError:'beta',transfer:({targets})=>{targets.set('alpha',ref);return {failed:true,rateLimited:['example-user/beta']};}});await assert.rejects(f.run(),/1 repositories still require/);assert.deepEqual(f.calls.map(x=>x.selected),[['alpha']]);assert.deepEqual(f.sleeps,[]);assert.deepEqual([...f.state.getPending()],['example-user/beta']);
});
test('expired retry deadline leaves existing pending artifact untouched',async t=>{
  const f=fixture(t,{names:['alpha'],expire:true,transfer:()=>({failed:true,rateLimited:['example-user/alpha']})});await assert.rejects(f.run(),/1 repositories still require/);assert.equal(f.calls.length,1);assert.deepEqual([...f.state.getPending()],['example-user/alpha']);assert.equal(f.checks.get('alpha'),2);
});
test('transport captures exact rate limit only for completed subprocess and keeps private non-forced config',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gg-transport-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let mode='failure';t.mock.method(child,'spawnSync',(_cmd,args,opts)=>{assert.equal(opts.timeout,240000);assert.equal(opts.env.GH_SOURCE_TOKEN,'fake-source');assert.ok(!args.join(' ').includes('fake-source'));const cfg=fs.readFileSync(path.join(dir,'.gickup-guard/gickup-example-user.yml'),'utf8');assert.match(cfg,/repositories: private/);assert.match(cfg,/force: false/);return {status:mode==='success'?0:1,stderr:line('alpha'),...(mode==='timeout'?{error:Error('timeout')}:{} )};});
  const run=()=>runGickup('example-user','mirror-user',['alpha'],[],dir,'fake-source','fake-target',240000);
  assert.deepEqual(run(),{failed:true,rateLimited:['example-user/alpha']});mode='timeout';assert.deepEqual(run(),{failed:true,rateLimited:[]});mode='success';assert.deepEqual(run(),{failed:false,rateLimited:[]});assert.deepEqual(fs.readdirSync(path.join(dir,'.gickup-guard')),[]);
});
