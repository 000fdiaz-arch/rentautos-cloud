import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createDraftHarness} from './fixtures/cxc-drafts-harness.mjs';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/pages/receivablesV21/receivablesPageRules.ts'],bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.env':'{}'}});
const {parseCollectionStatusMapFromStorage:parse}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

// Matches the GPS-only shape found in B38. Use the real guarded merge to
// reproduce how a record with no collection status keeps that shape on save.
const fixture=await createDraftHarness({realManagement:true}),browser=await chromium.launch();
const date='2026-12-23',stamp=date+'T14:00:00Z';
fixture.state.records.B01={updatedAt:stamp,operationalReviewedAt:stamp,operationalReviewStatus:'activo',
 operationalReviewChecks:{unitId:'B01',status:'activo',gpsReviewed:true,whatsAppBalancesReviewed:true,billingGroupAbsent:false,updatedAt:stamp}};
fixture.state.records.B02={updatedAt:stamp};
const gpsRecord=fixture.state.records.B01;
assert.equal(parse(JSON.stringify({B01:gpsRecord})).B01.status,'unassigned');
assert.equal(parse(JSON.stringify({B01:{...gpsRecord,status:'invalid'}})).B01,undefined,'An explicit invalid status must still be rejected');
assert.equal(parse(JSON.stringify({B01:{updatedAt:stamp}})).B01,undefined,'A partial record without valid GPS checks must still be rejected');
for(const [actionType,status]of [['cobrar','reminder'],['quitarOCobrar','call_later']])assert.equal(parse(JSON.stringify({B01:{...gpsRecord,actionType}})).B01.status,status,'Legacy actions retain their collection status');
try{
 for(const width of [390,1366]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Panama'});await fixture.attach(context);
  const page=await context.newPage();page.setDefaultTimeout(8000);await page.clock.install({time:new Date(stamp)});
  const unit=id=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await unit('B02'); // A saved GPS-only B01 must already be out of Mañana.
  await page.getByRole('checkbox',{name:'Saldos revisados en el grupo de WhatsApp de B02',exact:true}).click();
  await page.clock.runFor(800);await unit('B03');
  assert.equal(fixture.state.records.B02.operationalReviewChecks.whatsAppBalancesReviewed,true);
  await page.reload();await unit('B03');
  // Realtime has the same parser as initial loading; neither may resurrect B01/B02.
  await page.evaluate(record=>{for(const listener of window.fixtureSignals??[])if(listener.table==='street_management_items_cloud')listener.callback({eventType:'UPDATE',new:{client_id:'B02',data:record}})},fixture.state.records.B02);
  await unit('B03');
  await context.close();
  // Repeat the fresh write at the other screen size.
  fixture.state.records.B02={updatedAt:stamp};fixture.state.drafts.clear();fixture.state.preferences.clear();
 }
 assert.deepEqual(fixture.state.errors,[]);assert.deepEqual(fixture.state.forbidden,[]);
 console.log('PASS Review-only records: WhatsApp review retained, real protected save advances once, reload and realtime retain completion, mobile and desktop, no remote requests.');
}finally{await browser.close()}
