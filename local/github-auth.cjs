'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const savedArgs=['auth','token','--hostname','github.com','--no-refresh'];
function resolveGitHubSource(mode,home,env,spawn=spawnSync){
 if(mode==='token')return env.GH_SOURCE_TOKEN?.trim()||null;
 if(mode!=='gh'||!path.isAbsolute(home)||!env.PATH)return null;
 const isolated={...Object.fromEntries(['PATH','TMPDIR','LANG','LC_ALL'].filter(k=>env[k]!==undefined).map(k=>[k,env[k]])),HOME:home,
  GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_NO_EXTENSION_UPDATE_NOTIFIER:'1'};
 try{
  const result=spawn('gh',savedArgs,{env:isolated,cwd:home,stdio:['ignore','pipe','ignore'],shell:false,
   timeout:10000,killSignal:'SIGKILL',maxBuffer:8192,encoding:'utf8'});
  if(result.error||result.signal||result.status!==0)return null;
  const token=result.stdout?.trim();
  return /^[A-Za-z0-9._-]{16,8192}$/.test(token||'')?token:null;
 }catch{return null;}
}
module.exports={resolveGitHubSource};
