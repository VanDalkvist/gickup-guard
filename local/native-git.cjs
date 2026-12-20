'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {gitEnv}=require('../dist/transport.js');

const refspecs=['refs/heads/*:refs/heads/*','refs/tags/*:refs/tags/*'];
const names=/^[\w.-]+(?:\/[\w.-]+)+$/;
const safePath=(value)=>typeof value==='string'&&names.test(value)&&!value.split('/').some(part=>part==='.'||part==='..');
const gitOptions=['-c','core.hooksPath=/dev/null','-c','credential.helper=','-c','http.followRedirects=false',
 '-c','protocol.allow=never','-c','protocol.https.allow=always'];

function matchesPlan(stdout,expected){
 if(!expected||typeof expected!=='object'||Array.isArray(expected))return false;
 const seen=new Map();
 for(const line of stdout.trim().split('\n')){
  const match=/^((?:[0-9a-f]{40}|[0-9a-f]{64})) (refs\/(?:heads|tags)\/\S+)$/.exec(line);
  if(!match||seen.has(match[2]))return false;
  seen.set(match[2],match[1]);
 }
 const plan=Object.entries(expected);
 return plan.length===seen.size&&plan.every(([ref,oid])=>seen.get(ref)===oid);
}

function createNativeTransfer(provider,{spawn=spawnSync,clock=()=>performance.now()}={}){
 return async (owner,namespace,repos,_exclusions,_workspace,githubToken,gitlabToken,timeoutMs,items)=>{
  if(!Array.isArray(items)||items.length!==repos.length||items.some((item,index)=>
   !item||item.repo!==repos[index]||item.name!==owner+'/'+item.repo||item.target!==namespace+'/'+item.repo||
   !safePath(item.name)||!safePath(item.target)))return {failed:true,rateLimited:[]};
  const env=gitEnv(githubToken,gitlabToken);
  const deadline=clock()+timeoutMs;
  let failed=false;
  const rateLimited=[];
  for(const item of items){
   if(clock()>=deadline){failed=true;break;}
   let cwd;
   try{
    cwd=fs.mkdtempSync(path.join(os.tmpdir(),'gickup-native-'));
    const git=(args)=>{
     const timeout=Math.floor(deadline-clock());
     if(timeout<1)throw Error('native_transfer_timeout');
     const result=spawn('git',[...gitOptions,...args],{cwd,env,timeout,killSignal:'SIGKILL',
      encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
     if(result.status!==0){
      if(args[0]==='push'&&/\b(?:requested URL returned error: |HTTP(?:\/\S+)? )429\b/i.test(result.stderr||'')){
       rateLimited.push(item.name);
      }
      throw Error('native_git_failed');
     }
     return result.stdout;
    };
    git(['init','--bare','--template=','.']);
    git(['fetch','--no-tags','--no-recurse-submodules','--','https://github.com/'+item.name+'.git',...refspecs]);
    if(!matchesPlan(git(['show-ref','--dereference']),item.refs))throw Error('native_source_changed');
    if(clock()>=deadline)throw Error('native_transfer_timeout');
    const remote=await provider.preparePrivateProject(item.target,deadline);
    if(typeof remote!=='string'||remote.toLowerCase()!==('https://gitlab.com/'+item.target+'.git').toLowerCase())throw Error('native_destination_mismatch');
    git(['push','--atomic','--',remote,...refspecs]);
   }catch(_){failed=true;}
   finally{if(cwd)fs.rmSync(cwd,{recursive:true,force:true});}
  }
  return {failed,rateLimited};
 };
}

module.exports={createNativeTransfer,matchesPlan};
