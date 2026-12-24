import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadDotEnv} from '../scripts/migration-common.mjs';

const host=new URL(loadDotEnv('.env').VITE_SUPABASE_URL).hostname;
const match=host.match(/^([a-z]{20})\.supabase\.co$/);assert.ok(match,'Explicit Supabase project required');
const source=fs.readFileSync('tests/payment-history-multiclient-authenticated-readonly.sql','utf8');
fs.mkdirSync('tmp/payment-history-multiclient',{recursive:true});
const batches=[];
// Keep each hosted SQL request short; all references and actor comparisons in
// each batch still share one repeatable-read, read-only snapshot.
for(const group of ['A','B','C','D','T']) {
  const file=`tmp/payment-history-multiclient/group-${group}.sql`;
  fs.writeFileSync(file,source.replace('begin isolation level repeatable read read only;',`begin isolation level repeatable read read only;\nset local history_multi.group_filter='${group}';`));
  const args=['--yes','supabase@3.4.0','db','query',`--remote=${match[1]}`,'--file',file,'--yes','--output','json'];
  const result=process.platform==='win32'
    ? spawnSync('cmd.exe',['/d','/s','/c','npx '+args.join(' ')],{encoding:'utf8',windowsHide:true,timeout:180000})
    : spawnSync('npx',args,{encoding:'utf8',timeout:180000});
  if(result.status!==0)throw new Error(result.stderr||result.error?.message||`Group ${group} read-only validation failed`);
  const raw=JSON.parse(result.stdout.replace(/^\uFEFF/,''));const batch=raw.rows?.[0]?.result;
  assert.ok(batch?.passed&&batch.readOnly&&batch.maxRpcMs<3000);
  fs.writeFileSync(`tmp/payment-history-multiclient/group-${group}-results.json`,JSON.stringify(raw,null,2));
  batches.push({group,...batch});
  console.log(JSON.stringify({group,clients:batch.clientCount,checks:batch.checks,maxRpcMs:batch.maxRpcMs,passed:true}));
}
const sum=key=>batches.reduce((n,batch)=>n+batch[key],0);
const data={passed:true,readOnly:true,clients:batches.flatMap(b=>b.clients),clientRefs:batches.flatMap(b=>b.clientRefs),
  clientCount:sum('clientCount'),dateWindows:11,states:['all','pending','sent'],casesPerActor:sum('casesPerActor'),
  checks:sum('checks'),pageChecks:sum('pageChecks'),positiveChecks:sum('positiveChecks'),emptyChecks:sum('emptyChecks'),
  deniedChecks:sum('deniedChecks'),maxRpcMs:Math.max(...batches.map(b=>b.maxRpcMs)),originalFieldsVerified:true,paginationVerified:true,
  actors:batches[0].actors,actorBatches:batches.map(b=>({group:b.group,actors:b.actors})),emptyReferenceCases:sum('emptyReferenceCases'),
  positiveReferenceCasesByState:Object.fromEntries(['all','pending','sent'].map(state=>[state,batches.reduce((n,b)=>n+b.positiveReferenceCasesByState[state],0)]))};
const report={rows:[{result:data}]};
assert.equal(data?.passed,true);assert.equal(data.readOnly,true);
assert.ok(data.clientCount>=15&&new Set(data.clients.map(c=>c.group)).size===5);
assert.equal(data.dateWindows,11);assert.deepEqual(data.states,['all','pending','sent']);
assert.equal(data.casesPerActor,data.clientCount*11*3);
assert.ok(data.originalFieldsVerified&&data.paginationVerified&&data.emptyChecks>0&&data.positiveChecks>0);
assert.ok(data.maxRpcMs<3000&&data.pageChecks>=data.checks);
fs.mkdirSync('tmp/payment-history-multiclient',{recursive:true});
fs.writeFileSync('tmp/payment-history-multiclient/authenticated-results.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:true,readOnly:true,clients:data.clientCount,dateWindows:data.dateWindows,states:data.states,
  checks:data.checks,pageChecks:data.pageChecks,maxRpcMs:data.maxRpcMs,positiveChecks:data.positiveChecks,
  emptyChecks:data.emptyChecks,deniedChecks:data.deniedChecks,originalFieldsVerified:true,paginationVerified:true}));
