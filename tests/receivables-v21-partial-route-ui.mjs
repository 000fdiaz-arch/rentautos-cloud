import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createDraftHarness} from './fixtures/cxc-drafts-harness.mjs';

const browser=await chromium.launch();
const stamp='2026-12-25T14:00:00Z';
const drive=async(page,condition,message)=>{for(let i=0;i<80;i++){if(await condition())return;await page.clock.runFor(200);await new Promise(resolve=>setTimeout(resolve,25));}assert.fail(message);};
try{
 for(const [actor,group]of [['ambar','A'],['jose','B'],['yomira','C']]){
  const fixture=await createDraftHarness({realManagement:true,sundayReservations:true,allPortfolios:true,allDue:true}),{state}=fixture;
  const id=group+'04',tagged=group+'05';
  const preparation={updatedAt:stamp,routeUrgency:'very_urgent',isRouteTagged:true,routeTaggedAt:stamp,managementType:'cobrar_o_quitar',routeAssignment:'PTY',managementAmount:44,managementComment:'',routeReleaseAmount:44,managementUpdatedAt:stamp,routeReleaseUpdatedAt:stamp,routeUrgencyUpdatedAt:stamp,routeAssignmentUpdatedAt:stamp};
  const existing={clientId:tagged,unitId:tagged,clientName:'Cliente '+tagged,releaseAmount:44,routeAssignment:'PTY',managementType:'cobrar_o_quitar',urgency:'very_urgent',publishedAt:stamp,routeStartedAt:stamp};
  for(const width of [390,1366]){
   state.records[id]={updatedAt:stamp,routeUrgency:'normal',isRouteTagged:false,contactOutcomes:[],managementComment:'',supportNoteUpdatedAt:stamp};
   state.records[tagged]=structuredClone(preparation);state.routeRows=[structuredClone(existing)];state.drafts.clear();state.preferences.clear();state.sessions.clear();state.leases.clear();state.lifecycle.clear();
   const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Panama',isMobile:width===390,hasTouch:width===390});
   await fixture.attach(context);const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.clock.install({time:new Date('2026-12-26T15:00:00Z')});
   const search=async unit=>{await page.getByRole('searchbox').fill(unit);await page.getByRole('button',{name:'Buscar',exact:true}).click();await page.waitForFunction(unit=>document.querySelector('.ar-essential-unit')?.textContent===unit,unit);};
   await page.goto('http://127.0.0.1:5174/draft-test?actor='+actor);await page.locator('.ar-essential-unit').waitFor();
   await search(tagged);
   await page.getByRole('button',{name:'Ver en ruta',exact:true}).waitFor();
   const before=state.publications.length;
   await page.evaluate(({id,record})=>{for(const s of window.fixtureSignals??[])if(s.table==='street_management_items_cloud')s.callback({eventType:'UPDATE',new:{user_id:'owner',client_id:id,data:record}});},{id:tagged,record:preparation});
   await page.clock.runFor(1000);assert.equal(await page.getByRole('button',{name:'Ver en ruta',exact:true}).count(),1,'An active route without status remains visible after realtime');
   await search(id);await page.getByRole('button',{name:'Enviar a ruta',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:id+' · Cliente '+id,exact:true});
   await dialog.getByLabel('Monto a cobrar',{exact:true}).fill('74');await dialog.getByLabel(/^Ruta/).selectOption('PTY');
   await dialog.getByLabel(/^Urgencia/).selectOption('very_urgent');
   await dialog.getByRole('button',{name:'Listo',exact:true}).click();await dialog.waitFor({state:'detached'});
   await drive(page,()=>state.publications.length===before+1,'First confirmation did not publish the partial record');
   await page.getByText(id+' · Enviada a ruta.',{exact:true}).waitFor();
   assert.equal(state.records[id].status,'pending');assert.equal(state.records[id].isRouteTagged,true);
   assert.equal(state.records[id].routeReleaseAmount,74);assert.equal(state.records[id].routeUrgency,'very_urgent');
   const published=state.publications.at(-1).p_item;state.routeRows.push(structuredClone(published));
   await page.clock.runFor(6000);assert.equal(await page.getByRole('button',{name:'Enviar a ruta',exact:true}).count(),0,'The confirmed route must not revert');
   await page.reload();await page.locator('.ar-essential-unit').waitFor();await search(id);await page.getByRole('button',{name:'Ver en ruta',exact:true}).waitFor();
   await search(tagged);await page.getByRole('button',{name:'Ver en ruta',exact:true}).waitFor();
   assert.equal(state.publications.length,before+1,'Reload cannot duplicate either route');
   assert.deepEqual(state.routeRows.find(row=>row.clientId===tagged),existing,'Existing publication and amount remain unchanged');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await context.close();
   console.log(`PASS ${actor} ${width}px: partial route sent once, no reversal, reload/realtime retain active route, existing publication preserved`);
  }
  assert.deepEqual(state.errors,[]);assert.deepEqual(state.forbidden,[]);
 }
}finally{await browser.close()}
