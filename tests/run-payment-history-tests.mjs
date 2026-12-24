import {spawnSync} from 'node:child_process';
import fs from 'node:fs';

const live=process.argv.includes('--live');
const tests=live ? [
  'tests/payment-history-multiclient-authenticated-test.mjs',
  'tests/payment-history-multiclient-browser-test.mjs',
  'tests/payment-history-filters-authenticated-test.mjs',
  'tests/payment-history-summary-authenticated-test.mjs',
  'tests/payment-history-live-readonly-test.mjs',
  'tests/payment-history-live-browser-test.mjs',
  'tests/payment-history-deployment-test.mjs'
] : [
  'tests/payment-history-pagination-db-test.mjs',
  'tests/payment-history-pagination-ui-test.mjs',
  'tests/payment-history-mobile-share-ui-test.mjs',
  'tests/supabase-read-queue-test.cjs'
];
const results=[];
for(const test of tests){
  const started=performance.now();
  const result=spawnSync(process.execPath,[test],{stdio:'inherit',windowsHide:true});
  results.push({test,passed:result.status===0,ms:Math.round(performance.now()-started)});
  if(result.error)console.error(result.error.message);
  if(result.status!==0)break;
}
const report={passed:results.length===tests.length&&results.every(r=>r.passed),live,results};
fs.mkdirSync('tmp/payment-history-release',{recursive:true});
fs.writeFileSync(`tmp/payment-history-release/${live?'live':'local'}-test-suite.json`,JSON.stringify(report,null,2));
if(!report.passed)process.exitCode=1;
