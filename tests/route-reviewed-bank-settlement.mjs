import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const output=await build({entryPoints:['src/routeReviewRules.ts'],bundle:true,write:false,platform:'node',format:'cjs'});
const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const rules=module.exports;
const day='2026-12-14',pub=day+'T12:52:49Z',visual=day+'T14:30:30Z',decision=day+'T14:36:48Z',settled=day+'T16:27:42Z';
const item={clientId:'c34',unitId:'C34',clientName:'Cliente',releaseAmount:53,publishedAt:pub,routeStartedAt:pub,
  partialDecisionAt:decision,partialDecisionRentAmount:36};
const report={id:'bank-c34',client_id:'c34',published_at:pub,status:'confirmed',cash_amount:0,confirmed_cash_amount:0,
  bank_amount:36.34,confirmed_bank_amount:36.34,confirmed_bank_received_amount:36.34,bank_confirmed_visually_at:visual,confirmed_at:visual,
  bank_settled_at:settled,bank_settled_payment_id:'receipt-c34'};
const receipt={id:'receipt-c34',clientId:'c34',clientUnit:'C34',dateApplied:day,createdAt:day+'T16:27:40Z',
  paymentMethod:'ACH Xpress',amountReceived:36.34,appliedToRent:34,centavosAhorro:.34,otherChargesApplied:[{amount:2,label:'COLISION'}]};
const run=(payments=[receipt],reports=[report],route=item)=>{
  const index=rules.buildRouteReviewIndex(payments,reports);
  return {rent:rules.routeRentAmountForDay(payments,route,day,index),
    pending:rules.hasPendingPartialRouteDecision(payments,route,day,index),
    acknowledged:rules.hasAcknowledgedPartialRouteDecision(payments,route,day,index),
    work:rules.getRouteWorkItems([route],payments,day,reports,index).length,
    review:rules.getActiveRouteReviewItems([route],payments,day,reports,index).length,
    alerts:rules.getRouteMenuAlertCounts([route],payments,day,reports).review};
};
const original=JSON.stringify({item,report,receipt});
assert.deepEqual(run(),{rent:34,pending:false,acknowledged:true,work:1,review:0,alerts:0},
 'C34: the same reviewed transfer settles with $2 in other charges; preserve the decision and $19 remaining');
assert.equal(item.releaseAmount-run().rent,19);
assert.equal(run([{...receipt,appliedToRent:0}]).work,1,'Even a receipt entirely applied to other charges stays in Work after the decision');
assert.equal(run([{...receipt,appliedToRent:35.5}]).acknowledged,true,'Preserve actual fractional receipt allocations');
assert.equal(run([], [{...report,bank_settled_at:null,bank_settled_payment_id:null}]).acknowledged,true,'Before settlement, the original visual amount remains acknowledged');
for(const amount of [1,2,10]){
 const extra={...receipt,id:'new-payment',amountReceived:amount,appliedToRent:amount,createdAt:day+'T17:00:00Z'};
 const changed=run([receipt,extra]);
 assert.equal(changed.pending,true,'A real new payment must reopen the decision, even if rent becomes the old saved $36');
 assert.equal(changed.work,0);assert.equal(changed.alerts,1);
}
const otherChargesOnly={...receipt,id:'new-other-charges',amountReceived:2,appliedToRent:0,centavosAhorro:0,createdAt:day+'T17:00:00Z'};
assert.equal(run([receipt,otherChargesOnly]).pending,true,'A new payment applied only to other charges must reopen review');
assert.equal(run([receipt,{...otherChargesOnly,dateApplied:'2026-12-13'}]).pending,true,'The receipt creation event, not its rent application date, opens the review');
assert.equal(run([receipt,{...otherChargesOnly,paymentMethod:'Descuento'}]).pending,false,'Discounts are not money received');
assert.equal(run([receipt,{...otherChargesOnly,clientId:'another-client'}]).pending,false);
assert.equal(run([receipt,{...otherChargesOnly,clientUnit:'B47'}]).pending,false);
assert.equal(run([receipt,otherChargesOnly],[report],{...item,partialDecisionAt:day+'T17:01:00Z',partialDecisionRentAmount:34}).acknowledged,true,
 'Reviewing the zero-rent payment clears it without changing rent');
const savingsOnly={...report,id:'new-savings',amount:.34,bank_amount:.34,confirmed_bank_amount:.34,confirmed_bank_received_amount:.34,
 bank_confirmed_visually_at:day+'T17:00:00Z',confirmed_at:day+'T17:00:00Z',bank_settled_payment_id:null,bank_settled_at:null};
assert.equal(run([receipt],[report,savingsOnly]).pending,true,'A new confirmed transfer entirely applied to savings is still a new payment');
assert.equal(run([receipt],[{...report,bank_confirmed_visually_at:day+'T15:00:00Z'}]).pending,true,'A report confirmed after the decision is a new event');
assert.equal(run([receipt],[{...report,bank_settled_at:day+'T14:35:00Z'}]).pending,true,'Do not replace a receipt allocation that was already settled before the decision');
assert.equal(run([receipt],[{...report,bank_settled_payment_id:'another-receipt'}]).pending,true,'Require the actual receipt identity');
assert.equal(run([receipt],[{...report,published_at:day+'T12:00:00Z'}]).pending,true,'Another publication cannot acknowledge this route');
assert.equal(run([{...receipt,amountReceived:40.34}]).pending,true,'An altered gross receipt amount must not be silently acknowledged');
assert.equal(run([receipt],[{...report,confirmed_bank_amount:40.34,confirmed_bank_received_amount:40.34}]).pending,true);
assert.equal(run([receipt],[report],{...item,partialDecisionAt:undefined}).pending,true,'Legacy decisions without a valid timestamp retain the conservative amount comparison');
assert.equal(run([receipt],[report],{...item,partialDecisionAt:day+'T17:00:00Z',partialDecisionRentAmount:34}).acknowledged,true,'A decision made after settlement uses the actual rent');
assert.equal(run([receipt],[report],{...item,removedAt:day+'T17:00:00Z'}).work,0);
assert.equal(run([receipt],[report],{...item,inCustody:true}).work,0);
assert.equal(JSON.stringify({item,report,receipt}),original,'Classification must not modify payments, route amounts, reports or saved decisions');
console.log('PASS C34: same reviewed bank transfer / actual rent $34 / remaining $19 / Work; real new payments still reopen review, no financial changes.');
