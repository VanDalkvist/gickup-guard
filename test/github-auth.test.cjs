'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {resolveGitHubSource}=require('../local/github-auth.cjs');
const {createLocalBackup}=require('../local/index.cjs');
const {createStore,seed}=require('../local/state.cjs');

const home='/fixture/home', PAT='fixture-local-pat-1234', saved='fixture-saved-gh-5678';
const env={PATH:'/fixture/bin',HOME:'/wrong',GH_SOURCE_TOKEN:PAT,GH_TOKEN:'shell-gh',GITHUB_TOKEN:'shell-github',
 GH_CONFIG_DIR:'/wrong',GH_HOST:'wrong.example',GH_DEBUG:'api',NODE_OPTIONS:'-wrong',XDG_CONFIG_HOME:'/wrong'};
test('default PAT stays local and does not invoke gh; explicit saved GitHub mode strips env and never refreshes',()=>{
 const never=()=>assert.fail('gh should not run');
 assert.equal(resolveGitHubSource('token',home,env,never),PAT);
 assert.equal(resolveGitHubSource('token',home,{PATH:env.PATH},never),null);
 assert.equal(resolveGitHubSource('gh',home,env,(bin,args,opts)=>{
  assert.equal(bin,'gh');assert.deepEqual(args,['auth','token','--hostname','github.com','--no-refresh']);
  assert.deepEqual(opts.env,{PATH:env.PATH,HOME:home,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_NO_EXTENSION_UPDATE_NOTIFIER:'1'});
  assert.deepEqual(opts.stdio,['ignore','pipe','ignore']);assert.equal(opts.cwd,home);
  assert.equal(opts.timeout,10000);assert.equal(opts.killSignal,'SIGKILL');assert.equal(opts.shell,false);
  return {status:0,stdout:saved+'\n'};
 }),saved);
 for(const result of [{status:1,stdout:saved},{status:null,error:{code:'ETIMEDOUT'},stdout:saved},{status:null,signal:'SIGKILL',stdout:saved},
  {status:0,stdout:''},{status:0,stdout:saved+'\n'+saved},{status:0,stdout:'a'.repeat(8193)}]){
  assert.equal(resolveGitHubSource('gh',home,env,()=>result),null);
 }
 assert.equal(resolveGitHubSource('auto',home,env,never),null);
});
test('local entry point requires explicit mode and does not fallback to PAT or bypass an existing lock',async t=>{
 const h=fs.mkdtempSync(path.join(os.tmpdir(),'gh-mode-fixture-'));
 t.after(()=>fs.rmSync(h,{force:true,recursive:true}));
 const directory=path.join(h,'.local','state','gickup-guard','.gickup-guard');
 const s=createStore(directory),now=Date.now();
 seed(s,{version:1,names:[]},{version:1,startedAt:new Date(now).toISOString(),queued:[],errors:[]},now);
 const gitlab={GITLAB_TOKEN:'fixture-token',GITLAB_BACKUP_GROUP:'fixture'};
 assert.deepEqual(await createLocalBackup({home:h,env:gitlab}).run(),{status:'blocked',reason:'credentials_missing',missing:['GH_SOURCE_TOKEN']});
 assert.deepEqual(await createLocalBackup({home:h,env:{...gitlab,BACKUP_GITHUB_AUTH:'gh',GH_SOURCE_TOKEN:PAT}}).run(),{status:'blocked',reason:'github_saved_login_unavailable'});
 assert.deepEqual(await createLocalBackup({home:h,env:{...gitlab,BACKUP_GITHUB_AUTH:'auto',GH_SOURCE_TOKEN:PAT}}).run(),{status:'blocked',reason:'invalid_config'});
 const release=s.acquire();
 try{assert.deepEqual(await createLocalBackup({home:h,env:{...gitlab,BACKUP_GITHUB_AUTH:'gh'}}).run(),{status:'busy',reason:'lock_present'});}
 finally{release();}
});

test('saved login still cannot bypass configured GitHub identity or roster floor',async()=>{
 const {preflight}=require('../dist/pipeline.js');
 const cfg={source:{github:{owners:[{name:'fixture',kind:'user',minVisible:1}],exclude:[]}},destination:{gitlab:{}},sync:{activityHours:48}};
 const state={getPending:()=>new Set(),getVerified:()=>({})};
 const provider={githubRepositories:async()=>[],githubUser:async()=> 'wrong',gitlabUser:async()=> 'fixture',verifyRootGroup:async()=>1};
 await assert.rejects(preflight({config:cfg,state,provider}),e=>e.diagnostic?.stage==='github_account'&&e.diagnostic.code==='account_mismatch');
 provider.githubUser=async()=> 'fixture';
 await assert.rejects(preflight({config:cfg,state,provider}),e=>e.diagnostic?.stage==='source_visibility'&&e.diagnostic.code==='visibility_below_minimum');
});
