'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createStore}=require('./state.cjs');
const {runLocal}=require('./run.cjs');
const {validateConfig}=require('../dist/config.js'),{Providers}=require('../dist/api.js'),{runPipeline}=require('../dist/pipeline.js');
const {createNativeTransfer}=require('./native-git.cjs');
const {createLocalSourceReader}=require('../dist/transport.js');
async function main(){
 const [directory,configFile,mode,runId]=process.argv.slice(2);
 const githubToken=process.env.GH_SOURCE_TOKEN,gitlabToken=process.env.GITLAB_TOKEN,group=process.env.GITLAB_BACKUP_GROUP;
 if(!githubToken||!gitlabToken||!group||!/^[\w.-]+(?:\/[\w.-]+)*$/.test(group))return 3;
 const config=validateConfig(JSON.parse(fs.readFileSync(configFile,'utf8')));
 const store=createStore(directory);
 const provider=new Providers(githubToken,gitlabToken,group,true);
 const readSourceRefs=createLocalSourceReader();
 const result=await runLocal({store,provider,config,pipeline:runPipeline,
  sourceReader:url=>provider.githubRefs(url,readSourceRefs),
  ports:{transfer:createNativeTransfer(provider),clock:Date.now,sleep:ms=>new Promise(r=>setTimeout(r,ms))},workspace:path.dirname(directory),githubToken,gitlabToken,full:mode==='full',runId});
 return ({complete:0,review:2,blocked:3,busy:4,failed:1})[result.status]??1;
}
main().then(code=>{process.exitCode=code;},()=>{process.exitCode=1;});
