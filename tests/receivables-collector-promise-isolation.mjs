import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {build} from 'esbuild';import {createRequire} from 'node:module';
const code=await build({stdin:{contents:'export {promiseFollowup} from "./src/pages/receivablesV2/promiseFollowup";export {orderedPendingPromises} from "./src/pages/receivablesV2/PendingPromises";export {unansweredUnits} from "./src/pages/receivablesV2/UnansweredUnits";export {firstContactSummary} from "./src/pages/receivablesV2/FirstContactSummary";',resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',packages:'external',jsx:'automatic',write:false,loader:{'.css':'empty'}});
const m={exports:{}};vm.runInNewContext(code.outputFiles[0].text,{module:m,exports:m.exports,require:createRequire(import.meta.url),Date,Intl});
const {promiseFollowup,orderedPendingPromises,unansweredUnits,firstContactSummary}=m.exports;

const now=new Date('2026-11-25T20:00:00Z'),today='2026-11-25';
const source=fs.readFileSync('src/pages/ReceivablesV2Page.tsx','utf8');const gate=source.match(/const mustAttendOverduePromises = ([^;]+);/)[1];
const accessBuild=await build({entryPoints:['src/receivablesV2CollectorAccess.ts'],bundle:true,platform:'node',format:'cjs',write:false,define:{'import.meta.env':'{}'}});const access={exports:{}};vm.runInNewContext(accessBuild.outputFiles[0].text,{module:access,exports:access.exports,require:createRequire(import.meta.url),Date,Intl});
const allRows=['C01','D01'].map(id=>({id,unitId:id}));
const promise=(collector,time)=>({collector,date:today,at:'2026-11-25T12:00:00Z',result:'promise',promiseDate:today,promiseTime:time,promiseAmount:20,comment:'Historial '+collector});
function state(records,collector,payments=[]){const rows=allRows.filter(row=>access.exports.receivablesCollectorForUnit(row.unitId)===collector);const firstContactEntries=firstContactSummary({rows,records,collector,today,reviews:{}}).entries;const pendingPromiseItems=orderedPendingPromises(rows.map(row=>({row,followup:promiseFollowup(records[row.id],collector,payments.filter(p=>p.clientId===row.id),now)})),now);return {blocked:vm.runInNewContext(gate,{firstContactEntries,pendingPromiseItems}),pending:pendingPromiseItems.map(i=>i.row.id),unanswered:unansweredUnits(rows,records,collector,today).map(i=>i.row.id)};}
for(const [blockedCollector,blockedUnit,otherCollector,otherUnit]of[['collector-1','C01','collector-2','D01'],['collector-2','D01','collector-1','C01']]){
 const records={[blockedUnit]:{contactOutcomes:[promise(blockedCollector,'14:00')]},[otherUnit]:{contactOutcomes:[promise(otherCollector,'18:00')]}};
 const before=JSON.stringify(records),otherHistory=JSON.stringify(records[otherUnit]);
 for(let reload=0;reload<2;reload++){const restored=JSON.parse(JSON.stringify(records));assert.equal(state(restored,blockedCollector).blocked,true);assert.equal(state(restored,otherCollector).blocked,false);assert.equal(JSON.stringify(records),before);}
 records[blockedUnit].contactOutcomes.push({collector:blockedCollector,date:today,at:'2026-11-25T20:00:00Z',result:'no_answer',followupOf:records[blockedUnit].contactOutcomes[0].at,comment:'Mensaje dejado'});
 assert.equal(state(records,blockedCollector).blocked,false);assert.equal(state(records,otherCollector).blocked,false);assert.equal(state(records,blockedCollector).unanswered[0],blockedUnit);assert.equal(state(records,otherCollector).unanswered.length,0);assert.equal(JSON.stringify(records[otherUnit]),otherHistory);
 assert.equal(records[blockedUnit].contactOutcomes.length,2);assert.equal(records[blockedUnit].contactOutcomes[0].comment,'Historial '+blockedCollector);
 records[otherUnit].contactOutcomes.push({...promise(otherCollector,'14:00'),at:'2026-11-25T13:00:00Z'});assert.equal(state(records,otherCollector).blocked,true);assert.equal(state(records,blockedCollector).blocked,false);
}
const mixed={contactOutcomes:[promise('collector-1','14:00'),{...promise('collector-2','18:00'),at:'2026-11-25T13:00:00Z'}]};assert.equal(promiseFollowup(mixed,'collector-1',[],now).overdue,true);assert.equal(promiseFollowup(mixed,'collector-2',[],now).overdue,false);
console.log('PASS independent C/D blocking in both directions, reload, collector-scoped history, no-answer transfer and mixed historical collectors');

const paidRecords={C01:{contactOutcomes:[promise('collector-1','14:00')]},D01:{contactOutcomes:[promise('collector-2','14:00')]}};const historyBefore=JSON.stringify(paidRecords);const paidPayments=['C01','D01'].map(id=>({id:'pay-'+id,clientId:id,amountReceived:20,createdAt:'2026-11-25T19:00:00Z'}));
for(const[unit,collector,otherCollector]of[['C01','collector-1','collector-2'],['D01','collector-2','collector-1']]){assert.equal(state(paidRecords,collector,paidPayments).blocked,false);const afterVoid=paidPayments.filter(p=>p.clientId!==unit);assert.equal(state(paidRecords,collector,afterVoid).blocked,true);assert.equal(state(paidRecords,otherCollector,afterVoid).blocked,false);assert.equal(JSON.stringify(paidRecords),historyBefore);assert.equal(paidRecords[unit].contactOutcomes.length,1);}
console.log('PASS voiding C or D payment blocks only its collector; all original histories remain byte-for-byte unchanged and no extra outcomes are created');

for(const[unit,collector,otherCollector]of[['C01','collector-1','collector-2'],['D01','collector-2','collector-1']]){
 const payment={id:'replacement-'+unit,clientId:unit,amountReceived:20,createdAt:'2026-11-25T19:30:00Z'};
 assert.equal(state(paidRecords,collector,[]).blocked,true);assert.equal(state(paidRecords,otherCollector,[]).blocked,true);
 assert.equal(state(paidRecords,collector,[payment]).blocked,false);assert.equal(state(paidRecords,otherCollector,[payment]).blocked,true);
 assert.equal(state(paidRecords,collector,[payment,payment]).blocked,false);assert.equal(state(paidRecords,otherCollector,[payment,payment]).blocked,true);
 assert.equal(JSON.stringify(paidRecords),historyBefore);assert.equal(paidRecords[unit].contactOutcomes.length,1);
}
console.log('PASS replacement payment unlocks only its collector in both directions; other overdue portfolio stays locked; duplicate delivery preserves history and counts');

for(const[unit,collector,otherUnit,otherCollector]of[['C01','collector-1','D01','collector-2'],['D01','collector-2','C01','collector-1']]){
 const otherPaid={id:'other-paid',clientId:otherUnit,amountReceived:20,createdAt:'2026-11-25T19:00:00Z'};
 const valid={id:'valid-part',clientId:unit,amountReceived:5,createdAt:'2026-11-25T19:00:00Z'};
 const replacement={id:'replacement-part',clientId:unit,amountReceived:6,createdAt:'2026-11-25T19:30:00Z'};
 const current=[otherPaid,valid,replacement,replacement];
 assert.equal(state(paidRecords,collector,current).blocked,true);assert.equal(state(paidRecords,otherCollector,current).blocked,false);
 const followup=promiseFollowup(paidRecords[unit],collector,current.filter(p=>p.clientId===unit),now);
 assert.equal(followup.paid,11);assert.equal(followup.remaining,9);assert.equal(followup.overdue,true);
 assert.equal(JSON.stringify(paidRecords),historyBefore);assert.equal(paidRecords[unit].contactOutcomes.length,1);
}
console.log('PASS replacement partial keeps only affected collector blocked; duplicate id counted once; $9 remains; both histories unchanged');

for(const[unit,collector,otherCollector]of[['C01','collector-1','collector-2'],['D01','collector-2','collector-1']]){
 const parts=[{id:'valid-five',clientId:unit,amountReceived:5,createdAt:'2026-11-25T19:00:00Z'},{id:'replacement-six',clientId:unit,amountReceived:6,createdAt:'2026-11-25T19:10:00Z'}];
 assert.equal(state(paidRecords,collector,parts).blocked,true);
 const final={id:'final-nine',clientId:unit,amountReceived:9,createdAt:'2026-11-25T19:30:00Z'};
 const completed=[...parts,final,final];
 assert.equal(state(paidRecords,collector,completed).blocked,false);assert.equal(state(paidRecords,otherCollector,completed).blocked,true);
 const followup=promiseFollowup(paidRecords[unit],collector,completed,now);assert.equal(followup.paid,20);assert.equal(followup.remaining,0);assert.equal(followup.overdue,false);
 assert.equal(JSON.stringify(paidRecords),historyBefore);assert.equal(paidRecords[unit].contactOutcomes.length,1);
}
console.log('PASS final $9 unlocks only its collector in both directions; repeated id totals exactly $20, remaining $0, all histories unchanged');

for(const[unit,collector,otherCollector]of[['C01','collector-1','collector-2'],['D01','collector-2','collector-1']]){
 const snapshot=JSON.stringify({records:paidRecords,payments:[{id:'five',clientId:unit,amountReceived:5,createdAt:'2026-11-25T19:00:00Z'},{id:'six',clientId:unit,amountReceived:6,createdAt:'2026-11-25T19:10:00Z'},{id:'nine',clientId:unit,amountReceived:9,createdAt:'2026-11-25T19:20:00Z'}]});
 for(let entry=0;entry<3;entry++){const restored=JSON.parse(snapshot);assert.equal(state(restored.records,collector,restored.payments).blocked,false);assert.equal(state(restored.records,otherCollector,restored.payments).blocked,true);assert.equal(JSON.stringify(restored.records),historyBefore);assert.equal(restored.payments.length,3);assert.equal(restored.payments.reduce((n,p)=>n+p.amountReceived,0),20);}
}
console.log('PASS fresh persisted snapshots keep only paid collector unlocked in both directions, other overdue collector locked, histories and payment counts unchanged');
