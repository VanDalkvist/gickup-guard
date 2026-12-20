'use strict';
const terminal=new Set(['complete','review','failed','blocked']);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const pass=p=>p==='initial'||p==='retry';
function readProgress(p){
 if(!p||typeof p!=='object')return null;
 const {stage,checked,total,confirmed,queued}=p;
 if(stage==='checking'&&count(checked)&&count(total)&&checked<=total)return {stage,checked,total};
 if((stage==='sending'||stage==='retry_wait')&&count(queued)&&pass(p.pass))return {stage,queued,pass:p.pass};
 if(stage==='verifying'&&count(checked)&&count(total)&&count(confirmed)&&confirmed<=checked&&checked<=total&&pass(p.pass)){
  return {stage,checked,total,confirmed,pass:p.pass};
 }
 return null;
}
function readLastOutcome(value,notAfter){
 if(!value||!terminal.has(value.status)||typeof value.finishedAt!=='string')return null;
 if(value.phase!==undefined&&(value.phase!=='finished'||value.status==='complete'&&value.reason!=='verified'))return null;
 const finishedAt=Date.parse(value.finishedAt);
 if(!Number.isFinite(finishedAt)||!Number.isFinite(notAfter)||finishedAt>notAfter)return null;
 const counts=Object.fromEntries(['examined','matched','queued','verified','pending']
  .filter(key=>count(value.counts?.[key])).map(key=>[key,value.counts[key]]));
 if(value.status==='complete'&&counts.pending!==0)return null;
 return {status:value.status,finishedAt:new Date(finishedAt).toISOString(),counts};
}
module.exports={readProgress,readLastOutcome};
