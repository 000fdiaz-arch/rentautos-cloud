import {build} from 'esbuild';import {chromium} from 'playwright';import assert from 'node:assert/strict';
const compiled=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React,{useState,useEffect} from 'react';import{createRoot}from'react-dom/client';
import{PendingPromises,orderedPendingPromises}from'./src/pages/receivablesV2/PendingPromises';
import{UnansweredUnits}from'./src/pages/receivablesV2/UnansweredUnits';
import{promiseFollowup}from'./src/pages/receivablesV2/promiseFollowup';
import{firstContactSummary}from'./src/pages/receivablesV2/FirstContactSummary';
const now=new Date('2026-11-25T20:00:00Z'),today='2026-11-25',collector='collector-1';
const rows=['TEST01','TEST02'].map(id=>({id,unitId:id,name:id,operationalStatus:'activo'}));
const initial=Object.fromEntries(rows.map(row=>[row.id,{contactOutcomes:[{collector,date:today,at:'2026-11-25T12:00:00Z',result:row.id==='TEST02'?'no_answer':'promise',promiseDate:today,promiseTime:'10:00',promiseAmount:20,comment:'Comentario original '+row.id}]}]));
function App(){const[records,setRecords]=useState(()=>JSON.parse(localStorage.getItem('fixture-records')||JSON.stringify(initial)));const[payments,setPayments]=useState(()=>JSON.parse(localStorage.getItem("fixture-payments")||"[]"));useEffect(()=>{const receive=e=>setPayments(current=>{const next=e.detail.deleted?current.filter(p=>p.id!==e.detail.id):[...current.filter(p=>p.id!==e.detail.id),e.detail];localStorage.setItem('fixture-payments',JSON.stringify(next));return next;});window.addEventListener('fixture-payment',receive);return()=>window.removeEventListener('fixture-payment',receive);},[]);const items=orderedPendingPromises(rows.map(row=>({row,followup:promiseFollowup(records[row.id],collector,payments.filter(p=>p.clientId===row.id),now)})),now);const entries=firstContactSummary({rows,records,collector,today,reviews:{}}).entries;const required=entries.every(e=>e.category!=='pending')&&items.some(i=>i.followup.overdue);
async function save(id,result,input){if(localStorage.getItem('fail-save'))throw Error('Error de guardado de prueba');const next={...records,[id]:{...records[id],contactOutcomes:[...records[id].contactOutcomes,{collector,date:today,at:'2026-11-25T20:00:00Z',result,followupOf:input.promiseAt,comment:'Seguimiento de prueba'}]}};localStorage.setItem('fixture-records',JSON.stringify(next));setRecords(next);}
return <><pre id="fixture-history" hidden>{JSON.stringify(records)}</pre><p>Primer contacto {entries.filter(e=>e.category!=='pending').length}/2</p><PendingPromises required={required} items={items} now={now} today={today} scope="fixture" disabled={false} onSave={save}/><UnansweredUnits blocked={required} rows={rows} records={records} collector={collector} today={today} scope="fixture" disabled={false} onSave={save}/></>;}
createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
const browser=await chromium.launch({headless:true});try{const page=await browser.newPage();await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<html><body><div id="root"></div><script>'+compiled.outputFiles[0].text+'</script></body></html>'}));await page.goto('https://fixture.invalid/');

const modal=page.locator('dialog');await modal.waitFor();assert.equal(await modal.evaluate(e=>e.matches(':modal')),true);await page.getByRole('button',{name:'Ver',exact:true}).click();
const original=await page.getByText('Primer contacto 2/2').textContent();const historyBefore=await page.locator('#fixture-history').textContent();
const send=async(id,clientId,amountReceived)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('fixture-payment',{detail})),{id,clientId,amountReceived,createdAt:'2026-11-25T19:59:00Z'});
await send('other','OTHER',100);assert.equal(await modal.evaluate(e=>e.matches(':modal')),true);
await send('partial','TEST01',5);await page.getByText('$15.00',{exact:true}).waitFor();assert.equal(await modal.evaluate(e=>e.matches(':modal')),true);
await send('partial','TEST01',5);assert.equal(await modal.evaluate(e=>e.matches(':modal')),true);
await send('remaining','TEST01',15);await modal.waitFor({state:'detached'});const unanswered=page.getByRole('button',{name:'Sin respuesta 1'});assert.equal(await unanswered.isEnabled(),true);await unanswered.click();await page.getByRole('heading',{name:'Sin respuesta · 1'}).waitFor();assert.equal(await page.getByRole('button',{name:'Gestionar',exact:true}).count(),1);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);

await page.evaluate(()=>window.dispatchEvent(new CustomEvent('fixture-payment',{detail:{id:'remaining',deleted:true}})));
await page.getByRole('heading',{name:'Atiende las promesas vencidas'}).waitFor();assert.equal(await page.getByRole('button',{name:'Sin respuesta 1'}).isDisabled(),true);await page.getByRole('button',{name:'Ver',exact:true}).click();await page.getByText('$15.00',{exact:true}).waitFor();assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);
await page.evaluate(()=>window.dispatchEvent(new CustomEvent('fixture-payment',{detail:{id:'remaining',deleted:true}})));assert.equal(await page.locator('dialog').count(),1);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);

await send('replacement-partial','TEST01',6);await page.getByText('$9.00',{exact:true}).waitFor();assert.equal(await page.locator('dialog').evaluate(e=>e.matches(':modal')),true);assert.equal(await unanswered.isDisabled(),true);
await send('replacement-partial','TEST01',6);await page.getByText('$9.00',{exact:true}).waitFor();assert.equal(await page.locator('dialog').count(),1);assert.equal(await unanswered.isDisabled(),true);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);

await send('final-nine','TEST01',9);await page.locator('dialog').waitFor({state:'detached'});assert.equal(await unanswered.isEnabled(),true);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);
await send('final-nine','TEST01',9);assert.equal(await page.locator('dialog').count(),0);assert.equal(await unanswered.isEnabled(),true);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);
await unanswered.click();await page.getByRole('heading',{name:'Sin respuesta · 1'}).waitFor();assert.equal(await page.getByRole('button',{name:'Gestionar',exact:true}).count(),1);

const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture-payments')));assert.equal(persisted.filter(p=>p.id==='final-nine').length,1);assert.equal(persisted.filter(p=>p.clientId==='TEST01').reduce((sum,p)=>sum+p.amountReceived,0),20);
await page.reload();await page.getByRole('button',{name:'Sin respuesta 1'}).waitFor();assert.equal(await page.locator('dialog').count(),0);assert.equal(await page.getByRole('button',{name:'Sin respuesta 1'}).isEnabled(),true);assert.equal(await page.locator('#fixture-history').textContent(),historyBefore);
await page.goto('about:blank');await page.goto('https://fixture.invalid/');await page.getByRole('button',{name:'Sin respuesta 1'}).waitFor();assert.equal(await page.locator('dialog').count(),0);assert.equal(await page.getByRole('button',{name:'Sin respuesta 1'}).isEnabled(),true);assert.equal(await page.locator('#fixture-history').textContent(),historyBefore);assert.equal(await page.getByText('Primer contacto 2/2').textContent(),original);
const restored=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture-payments')));assert.deepEqual(restored,persisted);await page.getByRole('button',{name:'Sin respuesta 1'}).click();await page.getByRole('heading',{name:'Sin respuesta · 1'}).waitFor();assert.equal(await page.getByRole('button',{name:'Gestionar',exact:true}).count(),1);
console.log('PASS reload and leave/re-enter after final $9 retain unlocked state, exactly $20 and one final payment, unchanged full history and contact counts. Isolated persisted-data fixture.');}finally{await browser.close();}
