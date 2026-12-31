import assert from 'node:assert/strict';import fs from 'node:fs';import{chromium}from'playwright';import{createDraftHarness}from'./fixtures/cxc-drafts-harness.mjs';
const browser=await chromium.launch(),results=[];
async function eventually(page,check,label){for(let i=0;i<80;i++){await page.clock.runFor(150);if(await check())return;await new Promise(r=>setTimeout(r,25));}assert.fail(label);}
try{
 for(const width of[390,1366]){
  const fixture=await createDraftHarness({sundayReservations:true,allPortfolios:true,allDue:true,dailyStart:true});const{state}=fixture;
  let date='2026-12-31',startsOn='2027-01-01',clearedDate=null,reads=0,holdReads=false,failReads=false;
  const heldReads=[],starts=[],contexts=[];let pending;
  const status=()=>({date,startsOn,serverNow:date+'T15:00:00Z',required:date>=startsOn&&clearedDate!==date,exempt:false,portfolioId:'yomira',portfolioName:'Yomira',revision:1,clearedDate,clearedAt:clearedDate?clearedDate+'T15:00:00Z':null});
  const make=async(suffix='')=>{
   const context=await browser.newContext({viewport:{width,height:900},timezoneId:'America/Panama'});contexts.push(context);await fixture.attach(context);
   await context.route('**/fixture/rpc/read_cxc_v21_daily_start',route=>{reads++;if(holdReads){heldReads.push(route);return;}return route.fulfill({status:failReads?503:200,json:failReads?{message:'Conexión interrumpida'}:status()});});
   await context.route('**/fixture/rpc/start_cxc_v21_collection_day',route=>{starts.push(route.request().postDataJSON());pending=route;});
   const page=await context.newPage();page.setDefaultTimeout(10000);await page.clock.install({time:new Date('2026-12-31T15:00:00Z')});await page.goto('http://127.0.0.1:5174/draft-test?actor=yomira'+suffix);return page;
  };
  const unit=page=>page.locator('.ar-essential-unit');
  const begin=page=>page.getByRole('button',{name:'Limpiar gestión e iniciar el día',exact:true});
  const commit=()=>{clearedDate=date;state.generation.scope++;for(const[id,record]of Object.entries(state.records))if(['C','E'].includes(id[0]))state.records[id]={status:'unassigned',comment:'',supportNote:record.supportNote,updatedAt:date+'T15:00:00Z'};};
  try{
   const beforeActivation=await make();await unit(beforeActivation).waitFor();assert.equal(starts.length,0,'Activation must not force a cleanup today');await beforeActivation.close();
   startsOn=date;holdReads=true;const page=await make();await page.getByRole('heading',{name:'Antes de comenzar',exact:true}).waitFor();
   assert.equal(await unit(page).count(),0);assert.equal(await page.getByRole('searchbox').count(),0);assert.equal(starts.length,0);
   await eventually(page,()=>heldReads.length>0,'Initial daily status read must arrive');holdReads=false;for(const route of heldReads.splice(0))await route.fulfill({status:503,json:{message:'No se pudo consultar el inicio del día.'}});
   await page.getByRole('button',{name:'Volver a comprobar',exact:true}).waitFor();assert.equal(await unit(page).count(),0);assert.equal(starts.length,0);
   await page.getByRole('button',{name:'Volver a comprobar',exact:true}).click();
   await begin(page).waitFor();assert(await begin(page).isDisabled());
   assert.equal(await page.getByRole('checkbox').count(),0,'No checklist is available before daily start');assert.equal(state.managementWrites.length,0);assert.equal(state.publications.length,0);
   await page.getByRole('textbox',{name:'Confirmar limpieza para iniciar el día'}).fill('LIMPIAR GESTION');await begin(page).click();
   await eventually(page,()=>starts.length===1,'Explicit daily clear must reach the fixture');assert.equal(starts[0].p_portfolio,'yomira');assert.equal(starts[0].p_date,date);assert.equal(starts[0].p_confirmation,'LIMPIAR GESTION');
   assert.equal(await unit(page).count(),0,'Clicking cannot unlock before confirmation');
   await pending.fulfill({status:409,json:{code:'55P03',message:'Hay una gestión en curso en otro equipo.'}});
   await page.getByRole('alert').getByText('Hay una gestión en curso en otro equipo.',{exact:true}).waitFor();assert.equal(await unit(page).count(),0);
   await page.screenshot({path:`artifacts/cxc-daily-start-error-${width}.png`,fullPage:true});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   const otherRecords=Object.fromEntries(Object.entries(state.records).filter(([id])=>!['C','E'].includes(id[0])));
   await begin(page).click();await eventually(page,()=>starts.length===2,'Retry must arrive');commit();await pending.fulfill({json:status()});await unit(page).waitFor();
   assert.equal(state.records.E02.status,'unassigned');assert.deepEqual(Object.fromEntries(Object.entries(state.records).filter(([id])=>!['C','E'].includes(id[0]))),otherRecords);
   await page.reload();await unit(page).waitFor();assert.equal(starts.length,2,'Reload cannot clear again');
   const second=await make();await unit(second).waitFor();assert.equal(starts.length,2,'Another device uses the same daily confirmation');
   failReads=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.clock.runFor(500);await unit(page).waitFor();failReads=false;
   state.holdManagement=true;
   await page.getByRole('textbox',{name:'Notas de C01',exact:true}).fill('Nota pendiente conservada al cambiar de día');
   await eventually(page,()=>state.heldManagement.length>0,'Pending note must reach the isolated save queue');
   // Server date wins even on a second device that still believes it is yesterday.
   date='2027-01-01';await second.evaluate(()=>window.dispatchEvent(new Event('focus')));await second.getByRole('heading',{name:'Antes de comenzar',exact:true}).waitFor();assert.equal(await unit(second).count(),0);
   await page.clock.setFixedTime(new Date('2027-01-01T15:00:00Z'));await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await begin(page).waitFor();assert.equal(await unit(page).count(),0);assert.equal(starts.length,2,'A new day blocks but must not clear automatically');
   assert(await page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('cxc.v21.draft.v1:')&&(localStorage.getItem(key)??'').includes('Nota pendiente conservada al cambiar de día'))),'A midnight block must retain the pending note backup');
   state.holdManagement=false;for(const held of state.heldManagement.splice(0))await held.route.fulfill({status:409,json:{code:'40001',message:'La gestión se reinició en otro equipo.'}});
   await page.getByRole('textbox',{name:'Confirmar limpieza para iniciar el día'}).fill('LIMPIAR GESTION');await begin(page).click();await eventually(page,()=>starts.length===3,'Next-day explicit clear must arrive');
   // The server commits, but the response is lost. Only a fresh read unlocks.
   commit();holdReads=true;await pending.abort();await page.getByRole('alert').waitFor();assert.equal(await unit(page).count(),0);
   await eventually(page,()=>heldReads.length>0,'Lost acknowledgement must recheck without issuing another clear');holdReads=false;for(const route of heldReads.splice(0))await route.fulfill({json:status()});await unit(page).waitFor();assert.equal(starts.length,3);
   const readCount=reads;const admin=await make('&admin');await unit(admin).waitFor();assert.equal(reads,readCount,'ADMIN is exempt');
   const readOnly=await make('&readonly');await unit(readOnly).waitFor();assert.equal(reads,readCount,'Read-only users cannot be forced to clear');
   assert.equal(starts.length,3);assert.deepEqual(state.forbidden,[]);assert.deepEqual(state.errors,[]);
   results.push({width,initiallyBlocked:true,explicitConfirmation:true,errorRemainsBlocked:true,confirmedStartUnlocks:true,reloadAndOtherDeviceDoNotClearAgain:true,serverDayBlocksAgain:true,pendingNoteBackedUpAtDayChange:true,lostAcknowledgementRecoveredByRead:true,adminAndReadOnlyExempt:true,noProductionWrites:true});
  }finally{for(const context of contexts)await context.close();}
 }
 fs.writeFileSync('artifacts/cxc-daily-start-ui-validation.json',JSON.stringify({passed:true,results},null,2));console.log(JSON.stringify({passed:true,results},null,2));
}finally{await browser.close();}
