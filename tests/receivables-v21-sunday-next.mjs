import assert from 'node:assert/strict';import fs from 'node:fs';import{chromium}from'playwright';
import{createDraftHarness,draftActors}from'./fixtures/cxc-drafts-harness.mjs';
const harness=await createDraftHarness({sundayReservations:true,allDue:true,freeReview:true}),{state}=harness;
for(const record of Object.values(state.records))record.status='pending';
const browser=await chromium.launch(),contexts=[],pages=[];
const poll=async predicate=>{const until=Date.now()+12_000;while(!predicate()){assert.ok(Date.now()<until,'Sunday advance timed out');await new Promise(r=>setTimeout(r,20));}};
const unit=page=>page.locator('.ar-essential-unit').innerText();
const waitUnit=(page,id)=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
const panel=(page,id)=>page.getByRole('region',{name:'Reserva de '+id,exact:true});
const navigate=async(page,id)=>{
 const previous=page.getByRole('button',{name:'Anterior',exact:true});while(await previous.isEnabled())await previous.click();
 for(let i=0;await unit(page)!==id;i++){assert.ok(i<20);await page.getByRole('button',{name:'Siguiente',exact:true}).click();}await waitUnit(page,id);
};
const claim=async(page,id)=>{await panel(page,id).getByRole('button',{name:'Reservar y trabajar',exact:true}).click();await panel(page,id).getByText('Estás trabajando '+id,{exact:true}).waitFor();};
const prepare=async(page,id)=>{await page.getByRole('textbox',{name:'Notas de '+id,exact:true}).click();await poll(()=>state.sessions.get(state.leases.get(id)?.session_id)?.active===true);};
const check=async(page,id)=>{await prepare(page,id);await page.getByRole('checkbox',{name:'Mañana: contactado con '+id,exact:true}).click();await poll(()=>state.heldContacts.length>0);};
const acknowledge=async()=>{
 const {p,route}=state.heldContacts.shift(),row={userId:'owner',clientId:p.clientId,contactDate:p.date,shift:p.shift,result:p.result,updatedAt:'2026-12-20T15:00:00Z'};
 state.contactRows.set(p.clientId+p.date+p.shift,row);await route.fulfill({json:row});
};
try{
 for(const [index,actor]of ['ambar','jose','yomira'].entries()){
  const context=await browser.newContext({viewport:{width:1366,height:844},timezoneId:'America/Panama'});contexts.push(context);await harness.attach(context);
  const page=await context.newPage();pages.push(page);page.setDefaultTimeout(12_000);await page.clock.install({time:new Date('2026-12-20T15:00:00Z')});
  await page.goto('http://127.0.0.1:5174/draft-test?actor='+actor);await page.getByRole('button',{name:'Gestionar toda la cartera',exact:true}).click();
  if(index===0){await page.getByRole('button',{name:/^Contacto por la mañana:/}).click();await navigate(page,'B04');}
  else {await page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill(index===1?'B05':'B06');await page.getByRole('button',{name:'Buscar',exact:true}).click();await waitUnit(page,index===1?'B05':'B06');}
  await claim(page,['B04','B05','B06'][index]);
 }
 const [ambar,jose,yomira]=pages;
 state.holdContacts=true;state.holdAdvance=true;
 await check(ambar,'B04');assert.equal(state.advanceCalls.length,0);assert.equal(await unit(ambar),'B04');
 const failed=state.heldContacts.shift();await failed.route.fulfill({status:503,json:{code:'offline',message:'No se confirmó el check'}});
 await ambar.getByText('Error al guardar. Intenta otra vez.',{exact:true}).waitFor();assert.equal(state.advanceCalls.length,0);assert.equal(state.leases.get('B04').actor_id,draftActors.ambar);
 await check(ambar,'B04');await acknowledge();await poll(()=>state.heldAdvance.length===1);
 assert.equal(await unit(ambar),'B04','Confirmed save alone cannot move before the next reservation is acknowledged');
 assert.equal(state.heldAdvance[0].result.reservation.client_id,'B07','The server skips José B05 and Yomira B06');
 const first=state.heldAdvance.shift();state.holdAdvance=false;await first.route.fulfill({json:first.result});
 await waitUnit(ambar,'B07');await panel(ambar,'B07').getByText('Estás trabajando B07',{exact:true}).waitFor();
 assert.equal(state.leases.has('B04'),false);assert.equal(state.leases.get('B05').actor_id,draftActors.jose);assert.equal(state.leases.get('B06').actor_id,draftActors.yomira);
 await ambar.clock.runFor(900);assert.equal(state.advanceCalls.length,1,'One confirmed completion advances exactly once');
 // A successor becomes occupied after the browser's availability snapshot.
 await panel(yomira,'B06').getByRole('button',{name:'Liberar auto',exact:true}).click();
 await yomira.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill('B08');await yomira.getByRole('button',{name:'Buscar',exact:true}).click();await waitUnit(yomira,'B08');await claim(yomira,'B08');
 state.loseAdvanceResponse=true;await check(ambar,'B07');await acknowledge();
 await ambar.getByText('No se pudo confirmar el avance. Tu gestión guardada se conserva.',{exact:true}).waitFor();assert.equal(await unit(ambar),'B07');
 const recovered=state.leases.get('B09').lease_id;
 await ambar.getByRole('button',{name:'Buscar siguiente disponible',exact:true}).click();await waitUnit(ambar,'B09');
 assert.equal(state.leases.get('B09').lease_id,recovered,'A lost-response retry restores the already reserved successor instead of skipping twice');
 await check(ambar,'B09');await acknowledge();await ambar.getByText('Llegaste al último auto de esta lista.',{exact:true}).waitFor();
 assert.equal(await unit(ambar),'B09');assert.equal(state.leases.has('B09'),false);assert.equal(state.leases.has('A01'),false,'The round never wraps to an earlier unit');
 await navigate(ambar,'B06');await claim(ambar,'B06');await check(ambar,'B06');await acknowledge();
 await ambar.getByText('No hay otro auto disponible: los siguientes están reservados.',{exact:true}).waitFor();assert.equal(await unit(ambar),'B06');assert.equal(state.leases.has('B06'),false);
 await panel(yomira,'B08').getByRole('button',{name:'Liberar auto',exact:true}).click();
 await ambar.getByRole('button',{name:'Buscar siguiente disponible',exact:true}).click();await waitUnit(ambar,'B08');await panel(ambar,'B08').getByText('Estás trabajando B08',{exact:true}).waitFor();
 // Completing all required operational review checks uses the same safe handoff.
 await panel(ambar,'B08').getByRole('button',{name:'Liberar auto',exact:true}).click();await navigate(ambar,'B03');await claim(ambar,'B03');await prepare(ambar,'B03');
 state.holdManagement=true;await ambar.getByRole('checkbox',{name:'GPS revisado de B03',exact:true}).click();await ambar.clock.runFor(900);await poll(()=>state.heldManagement.length===1);
 const respond=async()=>{const h=state.heldManagement.shift();for(const[id,value]of Object.entries(h.p.next))if(JSON.stringify(value)!==JSON.stringify(h.p.previous[id]))state.records[id]=value;await h.route.fulfill({json:Object.fromEntries(Object.keys(h.p.next).map(id=>[id,state.records[id]??null]))});};
 await respond();await ambar.clock.runFor(500);assert.equal(await unit(ambar),'B03','Partial review cannot advance');
 await ambar.getByRole('checkbox',{name:'Sin grupo de facturación de B03',exact:true}).click();await ambar.clock.runFor(900);await poll(()=>state.heldManagement.length===1);
 assert.equal(await unit(ambar),'B03');await respond();await ambar.clock.runFor(500);
 assert.equal(await unit(ambar),'B03','Workshop confirmation is still required');
 await ambar.getByRole('checkbox',{name:'Confirmo que el auto B03 está en el taller',exact:true}).click();await ambar.clock.runFor(900);await poll(()=>state.heldManagement.length===1);
 state.holdManagement=false;await respond();await waitUnit(ambar,'B08');
 await ambar.setViewportSize({width:390,height:844});assert.equal(await ambar.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 fs.mkdirSync('artifacts',{recursive:true});await ambar.screenshot({path:'artifacts/sunday-next-mobile.png',fullPage:true});
 // A late handoff must not move a collector who has changed the search.
 await panel(ambar,'B08').getByRole('button',{name:'Liberar auto',exact:true}).click();await navigate(ambar,'B02');await claim(ambar,'B02');
 state.holdAdvance=true;await check(ambar,'B02');await acknowledge();await poll(()=>state.heldAdvance.length===1);
 const cancelled=state.heldAdvance.shift(),reserved=cancelled.result.reservation.client_id;
 await ambar.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill('A');await ambar.getByRole('button',{name:'Buscar',exact:true}).click();await waitUnit(ambar,'A01');
 state.holdAdvance=false;await cancelled.route.fulfill({json:cancelled.result});await poll(()=>!state.leases.has(reserved));
 assert.equal(await unit(ambar),'A01','Late response cannot override a changed search or leave an invisible reservation');
 assert.deepEqual(state.errors,[]);assert.deepEqual(state.forbidden,[]);
 console.log('PASS Sunday automatic next: wait for save and lease acknowledgements, skip both collectors and stale availability, idempotent lost-response retry, retained completed pending row, all-busy retry, final no-wrap, both operational checks, changed-search cancellation and mobile. No production requests.');
}catch(error){console.error(JSON.stringify({message:error.message,advances:state.advanceCalls.slice(-3),leases:[...state.leases.values()].map(r=>({client:r.client_id,name:r.collector_name})),body:pages[0]?(await pages[0].locator('body').innerText()).slice(-2200):'',errors:state.errors}));throw error;}
finally{for(const context of contexts)await context.close();await browser.close();}
