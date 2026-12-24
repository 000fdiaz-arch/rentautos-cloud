import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadDotEnv} from '../scripts/migration-common.mjs';

const env=loadDotEnv('.env');
const host=new URL(env.VITE_SUPABASE_URL).hostname;
const match=host.match(/^([a-z]{20})\.supabase\.co$/);
assert.ok(match,'Authenticated read-only test needs an explicit Supabase project');
const args=['--yes','supabase@3.4.0','db','query',`--remote=${match[1]}`,'--file','tests/payment-history-summary-authenticated-readonly.sql','--yes','--output','json'];
// Only a validated alphabetic project ref enters this fixed Windows command.
const result=process.platform==='win32'
  ? spawnSync('cmd.exe',['/d','/s','/c','npx '+args.join(' ')],{encoding:'utf8',windowsHide:true,timeout:90000})
  : spawnSync('npx',args,{encoding:'utf8',timeout:90000});
if(result.status!==0)throw new Error(result.stderr||result.error?.message||'Authenticated summary test failed');
const report=JSON.parse(result.stdout.replace(/^\uFEFF/,''));
const data=report.rows?.[0]?.result;
assert.equal(data?.passed,true);assert.equal(data.readOnly,true);assert.equal(data.statementTimeoutMs,3000);
assert.ok(data.actors.some(actor=>actor.role==='admin'&&actor.active));
assert.ok(data.actors.some(actor=>actor.role==='operador'&&actor.active));
assert.ok(data.actors.every(actor=>actor.passed&&actor.ms<3000));
fs.mkdirSync('tmp/payment-history-summary-fix',{recursive:true});
fs.writeFileSync('tmp/payment-history-summary-fix/authenticated-results.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:true,realAuthenticatedRoles:true,readOnly:true,actorsTested:data.actors.length,
  maxSummaryMs:Math.max(...data.actors.map(actor=>actor.ms)),statementTimeoutMs:3000,summaryMatchesDirectRows:data.summaryMatchesDirectRows}));
