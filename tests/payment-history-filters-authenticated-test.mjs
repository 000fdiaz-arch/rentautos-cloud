import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadDotEnv} from '../scripts/migration-common.mjs';

const host=new URL(loadDotEnv('.env').VITE_SUPABASE_URL).hostname;
const match=host.match(/^([a-z]{20})\.supabase\.co$/);assert.ok(match,'Explicit Supabase project required');
const args=['--yes','supabase@3.4.0','db','query',`--remote=${match[1]}`,'--file','tests/payment-history-filters-authenticated-readonly.sql','--yes','--output','json'];
const result=process.platform==='win32'
  ? spawnSync('cmd.exe',['/d','/s','/c','npx '+args.join(' ')],{encoding:'utf8',windowsHide:true,timeout:180000})
  : spawnSync('npx',args,{encoding:'utf8',timeout:180000});
if(result.status!==0)throw new Error(result.stderr||result.error?.message||'Authenticated filter regression failed');
const report=JSON.parse(result.stdout.replace(/^\uFEFF/,''));const data=report.rows?.[0]?.result;
assert.equal(data?.passed,true);assert.equal(data.readOnly,true);assert.equal(data.countsAndOriginalFieldsVerified,true);
assert.ok(data.casesPerActor>=30&&data.checks>=data.casesPerActor);
assert.ok(data.results.every(row=>row.passed&&row.ms<3000));
fs.mkdirSync('tmp/payment-history-filter-fix',{recursive:true});
fs.writeFileSync('tmp/payment-history-filter-fix/authenticated-filter-results.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:true,realAuthenticatedRoles:true,readOnly:true,checks:data.checks,
  casesPerActor:data.casesPerActor,maxRpcMs:Math.max(...data.results.map(row=>row.ms)),countsAndOriginalFieldsVerified:true}));
