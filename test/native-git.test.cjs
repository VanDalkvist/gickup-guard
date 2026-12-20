'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const cp=require('node:child_process');
const test=require('node:test');
const {createNativeTransfer,matchesPlan}=require('../local/native-git.cjs');
const {Providers}=require('../dist/api.js');

const source='https://github.com/alice/demo.git';
const target='https://gitlab.com/private-backup/alice/demo.git';
const clean={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
const git=(cwd,...args)=>cp.execFileSync('git',args,{cwd,env:clean,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const refs=(cwd)=>Object.fromEntries(git(cwd,'show-ref','--dereference').split('\n').map(l=>l.split(' ').reverse()));
const request=(args)=>({ok:true,status:200,json:async()=>args});
test('native transfer keeps annotated tags, refuses divergence or changed source, and cleans private stage',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'native-fixture-'));
 try{
  const src=path.join(root,'src'),dst=path.join(root,'dst'),div=path.join(root,'div');
  for(const d of [src,div]){fs.mkdirSync(d);git(d,'init','--initial-branch=main');}
  fs.mkdirSync(dst);git(dst,'init','--bare','--initial-branch=main');
  const commit=(where,body)=>{fs.writeFileSync(path.join(where,'fixture.txt'),body);git(where,'add','fixture.txt');git(where,'-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m',body);};
  commit(src,'original');
  git(src,'-c','user.name=Fixture','-c','user.email=fixture@example.test','tag','-a','v1','-m','annotated');
  const expected=refs(src), attempted=[], temp=new Set();let granted=0;
  const provider={preparePrivateProject:async(t)=>{assert.equal(t,'private-backup/alice/demo');granted++;return target;}};
  const go=createNativeTransfer(provider,{spawn:(bin,args,opts)=>{
   assert.equal(bin,'git');assert.ok(!args.some(a=>a.includes('fixture-test-credential')));
   assert.equal(opts.env.GIT_TERMINAL_PROMPT,'0');
   assert.equal(opts.env.GIT_CONFIG_KEY_0,'http.https://github.com/.extraheader');
   assert.equal(opts.env.GIT_CONFIG_KEY_1,'http.https://gitlab.com/.extraheader');
   assert.equal(fs.statSync(opts.cwd).mode&0o077,0);temp.add(opts.cwd);
   attempted.push(args.join(' '));
   return cp.spawnSync(bin,args.map(a=>a===source?src:a===target?dst:a==='protocol.https.allow=always'?'protocol.file.allow=always':a),opts);
  }});
  const run=(r=expected,t='private-backup/alice/demo')=>go('alice','private-backup/alice',['demo'],[],root,'fixture-test-credential-gh','fixture-test-credential-gl',5000,[{repo:'demo',name:'alice/demo',target:t,refs:r}]);
  assert.deepEqual(await run(),{failed:false,rateLimited:[]});
  assert.deepEqual(refs(dst),expected);assert.ok('refs/tags/v1^{}' in refs(dst));
  assert.equal(granted,1);
  const push=attempted.find(x=>x.includes('push --atomic'));
  assert.ok(push);assert.doesNotMatch(push, /--force|--delete|--mirror|--prune/);
  assert.ok(!(await run(expected,'outside/demo')).rateLimited.length);assert.equal(granted,1);
  commit(src,'changed');assert.equal((await run()).failed,true);assert.equal(granted,1);assert.deepEqual(refs(dst),expected);
  commit(div,'divergent');git(div,'push','--force',dst,'main');
  const before=refs(dst);git(src,'branch','new');assert.equal((await run(refs(src))).failed,true);
  assert.deepEqual(refs(dst),before);assert.equal(granted,2);
  assert.ok([...temp].every(d=>!fs.existsSync(d)));
  assert.equal(matchesPlan('junk',{}),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('GitLab destination creation is private and exact; off-path URL rejected', async(t)=>{
 const calls=[];let created=false, wrong=false;const original=global.fetch;
 t.after(()=>{global.fetch=original;});
 global.fetch=async(url,{method,body,redirect,signal})=>{
  assert.equal(redirect,'error');assert.ok(signal instanceof AbortSignal);
  calls.push([url,method,body&&JSON.parse(body)]);
  if(url.endsWith('/user'))return request({username:'my-user'});
  if(url.endsWith('/groups/private-backup%2Falice'))return request({id:42,full_path:'private-backup/alice',visibility:'private'});
  if(url.endsWith('/projects')&&method==='POST'){created=true;return request({id:1});}
  if(!created)return {status:404};
  return request({path_with_namespace:'private-backup/alice/demo',visibility:'private',http_url_to_repo:wrong?'https://gitlab.com/other/demo.git':target});
 };
 const provider=new Providers('fixture-gh','fixture-gl','private-backup',true);
 assert.equal(await provider.preparePrivateProject('private-backup/alice/demo',performance.now()+5000),target);
 assert.deepEqual(calls.find(c=>c[1]==='POST')[2],{name:'demo',path:'demo',visibility:'private',initialize_with_readme:false,namespace_id:42});
 wrong=true;await assert.rejects(provider.preparePrivateProject('private-backup/alice/demo',performance.now()+5000),/identity\/privacy/);
 await assert.rejects(provider.preparePrivateProject('unrelated/demo',performance.now()+5000),/allowed namespaces/);
 const count=calls.length;
 await assert.rejects(provider.preparePrivateProject('private-backup/alice/demo',performance.now()-1),/transfer budget/);
 assert.equal(calls.length,count);
});
test('native GitLab Retry-After beyond the remaining budget is not shortened or retried',async(t)=>{
 const original=global.fetch;let calls=0;
 t.after(()=>{global.fetch=original;});
 global.fetch=async()=>{calls++;return {status:429,headers:{get:()=> '60'}};};
 const provider=new Providers('fixture-gh','fixture-gl','private-backup',true);
 await assert.rejects(provider.preparePrivateProject('private-backup/alice/demo',performance.now()+10000),/transfer budget/);
 assert.equal(calls,1);
});
