'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateConfig}=require('../dist/config');
const {runPipeline,preflight}=require('../dist/pipeline');
test('immutable ID isolates reused name, retains old target and ordinary route',async()=>{
 const config=validateConfig({version:1,source:{github:{owners:[{name:'example',kind:'user',minVisible:1}],excludeForks:true,exclude:[]}},destination:{gitlab:{visibility:'private',isolatedRepositoryIds:[123]}},sync:{activityHours:48}});
 const now=Date.parse('2026-12-05T00:00:00Z'),ref={'refs/heads/main':'a'.repeat(40)},old={'refs/heads/main':'b'.repeat(40)};
 const repos=[{id:123,name:'reused',full_name:'example/reused',owner:{login:'example'},pushed_at:'2020-01-01T00:00:00Z',fork:false,clone_url:'https://github.com/example/reused.git'},{id:124,name:'normal',full_name:'example/normal',owner:{login:'example'},pushed_at:new Date(now-1000).toISOString(),fork:false,clone_url:'https://github.com/example/normal.git'}];
 let pending=new Set(),result,verified={};const calls=[],reads=[],groups=[],targets=new Map([['mirror/reused',old]]);
 const state={getPending:()=>new Set(pending),getVerified:()=>structuredClone(verified),writePlan(){},setPending:(n,v=verified)=>{pending=new Set(n);verified=v},writeResult:r=>result=r};
 const provider={rootGroup:'backup',githubRepositories:async()=>repos,githubUser:async()=>'example',gitlabUser:async()=>'mirror',verifyRootGroup:async()=>1,githubRefs:async()=>ref,gitlabRefs:async t=>{reads.push(t);return targets.get(t)??null},ensurePrivateSubgroup:async slug=>{groups.push(slug);return 'backup/'+slug}};
 const services={provider,state,config,workspace:'fixture',githubToken:'fake',gitlabToken:'fake'};
 await runPipeline(services,{clock:()=>now,sleep:async()=>assert.fail('unexpected retry'),transfer:(owner,namespace,names)=>{calls.push([owner,namespace,names]);for(const n of names)targets.set(namespace+'/'+n,ref);return {failed:false,rateLimited:[]}}});
 assert.deepEqual(calls.sort((a,b)=>a[1].localeCompare(b[1])),[['example','backup/github-123',['reused']],['example','mirror',['normal']]]);assert.deepEqual(groups,['github-123']);assert.deepEqual([...pending],[]);assert.deepEqual(result.verified.sort(),['example/normal','example/reused']);assert.ok(!reads.includes('mirror/reused'));assert.deepEqual(targets.get('mirror/reused'),old);
 await assert.rejects(preflight({...services,config:{...config,destination:{gitlab:{visibility:'private',isolatedRepositoryIds:[999]}}}},new Date(now)),/source ID missing/);
 for(const ids of [[0],[123,123],['123'],'123'])assert.throws(()=>validateConfig({...config,destination:{gitlab:{visibility:'private',isolatedRepositoryIds:ids}}}),/Invalid isolated/);
});
