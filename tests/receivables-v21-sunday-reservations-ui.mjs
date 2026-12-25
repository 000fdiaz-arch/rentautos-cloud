import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';
import {createDraftHarness,draftActors} from './fixtures/cxc-drafts-harness.mjs';
const harness=await createDraftHarness({sundayReservations:true}),{state}=harness;
const browser=await chromium.launch(),contexts=[],pages=[];
const signal=async()=>{for(const page of pages)await page.evaluate(()=>{for(const listener of window.fixtureSignals??[])if(listener.table==='cxc_sunday_unit_reservations')listener.callback({});});};
const poll=async condition=>{const until=Date.now()+12_000;while(!condition()){assert.ok(Date.now()<until,'Timed out waiting for reservation/save');await new Promise(resolve=>setTimeout(resolve,20));}};
const panel=page=>page.getByRole('region',{name:'Reserva de B04',exact:true});
const note=page=>page.getByRole('textbox',{name:'Notas de B04',exact:true});
const fillNote=async(page,value)=>{await note(page).click();await poll(()=>state.sessions.get(state.leases.get('B04')?.session_id)?.active===true);await note(page).fill(value);assert.equal(await note(page).inputValue(),value);};
const search=async(page,value)=>{await page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill(value);await page.getByRole('button',{name:'Buscar',exact:true}).click();await page.waitForFunction(value=>document.querySelector('.ar-essential-unit')?.textContent===value,value);};
try{
 for(const actor of ['ambar','jose','yomira']){
  const context=await browser.newContext({viewport:{width:1366,height:844},timezoneId:'America/Panama'});contexts.push(context);await harness.attach(context);
  const page=await context.newPage();pages.push(page);page.setDefaultTimeout(12_000);
  await page.clock.install({time:new Date('2026-12-21T15:00:00Z')});await page.goto('http://127.0.0.1:5174/draft-test?actor='+actor);
  await page.getByRole('button',{name:'Gestionar toda la cartera',exact:true}).click();await search(page,'B04');
  await panel(page).getByRole('button',{name:'Reservar y trabajar',exact:true}).waitFor();assert.equal(await note(page).isDisabled(),true);
 }
 await panel(pages[0]).getByRole('button',{name:'Reservar y trabajar',exact:true}).click();
 await panel(pages[0]).getByText('Estás trabajando B04',{exact:true}).waitFor();
 await signal();
 for(const page of pages.slice(1)){await panel(page).getByText('Ambar está trabajando B04',{exact:true}).waitFor();assert.equal(await note(page).isDisabled(),true);assert.equal(await panel(page).getByRole('button',{name:'Reservar y trabajar',exact:true}).count(),0);}
 assert.equal(await note(pages[0]).isDisabled(),false);
 state.holdManagement=true;
 await fillNote(pages[0],'Gestión exclusiva de Ambar');await pages[0].clock.runFor(1_000);await poll(()=>state.heldManagement.length===1);
 assert.equal(await panel(pages[0]).getByRole('button',{name:'Esperando a guardar…',exact:true}).isDisabled(),true);
 const lease=state.leases.get('B04');assert.equal(state.managementWrites.at(-1).session.reservationId,lease.lease_id,'The lease token travels with the actual management save');
 const held=state.heldManagement.shift();state.holdManagement=false;
 for(const[id,value]of Object.entries(held.p.next))if(JSON.stringify(value)!==JSON.stringify(held.p.previous[id]))state.records[id]=value;
 await held.route.fulfill({json:Object.fromEntries(Object.keys(held.p.next).map(id=>[id,state.records[id]??null]))});
 await pages[0].clock.runFor(2_000);
 const release=panel(pages[0]).getByRole('button',{name:'Liberar auto',exact:true});
 await release.waitFor();await pages[0].waitForFunction(()=>!document.querySelector('[data-cxc-reservation-controls] button')?.disabled);await release.click();
 await signal();
 for(const page of pages)await panel(page).getByRole('button',{name:'Reservar y trabajar',exact:true}).waitFor();
 // Three simultaneous requests must expose exactly one owner and disable the other forms.
 await Promise.all(pages.map(page=>panel(page).getByRole('button',{name:'Reservar y trabajar',exact:true}).click()));
 await signal();await poll(()=>state.leases.size===1);
 const winning=state.leases.get('B04'),actors=['ambar','jose','yomira'],winnerIndex=actors.findIndex(actor=>draftActors[actor]===winning.actor_id),winner=pages[winnerIndex];
 for(let i=0;i<pages.length;i++){await pages[i].waitForFunction(()=>Boolean(document.querySelector('.ar-sunday-reservation strong')?.textContent.includes('trabajando')));assert.equal(await note(pages[i]).isDisabled(),i!==winnerIndex);}
 // An outage immediately fails closed and retains the unfinished text.
 state.holdManagement=true;await fillNote(winner,'Borrador que debe sobrevivir a perder la reserva');await winner.clock.runFor(1_000);await poll(()=>state.heldManagement.length===1);
 state.reservationOffline=true;await signal();await panel(winner).getByText('Sin conexión para renovar la reserva',{exact:true}).waitFor();assert.equal(await note(winner).isDisabled(),true);
 assert.equal(await note(winner).inputValue(),'Borrador que debe sobrevivir a perder la reserva');
 state.reservationOffline=false;state.reservationNow+=301_000;
 await signal();const nextIndex=(winnerIndex+1)%3,next=pages[nextIndex];
 await panel(next).getByRole('button',{name:'Reservar y trabajar',exact:true}).waitFor();await panel(next).getByRole('button',{name:'Reservar y trabajar',exact:true}).click();
 await panel(next).getByText('Estás trabajando B04',{exact:true}).waitFor();await signal();
 await panel(winner).getByText(`${state.leases.get('B04').collector_name} está trabajando B04`,{exact:true}).waitFor();
 const stale=state.heldManagement.shift();state.holdManagement=false;await stale.route.fulfill({status:409,json:{code:'55P03',message:'Reserva el auto antes de guardar.'}});
 assert.equal(await note(winner).inputValue(),'Borrador que debe sobrevivir a perder la reserva');assert.equal(await note(winner).isDisabled(),true);
 await next.setViewportSize({width:390,height:844});assert.equal(await next.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 fs.mkdirSync('artifacts',{recursive:true});await next.screenshot({path:'artifacts/sunday-reservation-mobile.png',fullPage:true});
 await panel(next).getByRole('button',{name:'Liberar auto',exact:true}).click();await signal();
 await search(next,'B05');await next.getByRole('region',{name:'Reserva de B05',exact:true}).getByRole('button',{name:'Reservar y trabajar',exact:true}).click();
 await next.getByText('Estás trabajando B05',{exact:true}).waitFor();await search(next,'B06');await poll(()=>!state.leases.has('B05'));
 assert.deepEqual(state.errors,[]);assert.deepEqual(state.forbidden,[]);
 console.log('PASS Sunday reservations UI: three independent collectors, visible holder, exclusive fields, concurrent claims, token on save, no release during save, explicit release, expiry/takeover, outage preserves draft, navigation release and mobile; intercepted transport only.');
}catch(error){for(let i=0;i<pages.length;i++)console.error(JSON.stringify({page:i,body:(await pages[i].locator('body').innerText().catch(()=>'' )).slice(0,1600),errors:state.errors,requests:state.reservationCalls.slice(-4)}));throw error;}
finally{for(const context of contexts)await context.close();await browser.close();}
