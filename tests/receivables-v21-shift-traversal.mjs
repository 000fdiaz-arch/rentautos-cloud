import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

// Real page and payment classification; all adapters below use fixture memory.
const contents=`
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const date='2026-12-17',stamp=date+'T15:00:00Z';
const clients=Array.from({length:101},(_,i)=>{
 const number=i+1,unitId='A'+String(number).padStart(2,'0');
 const status=['taller','libre','custodia','chapisteria','archivado'][i]??'activo';
 return{id:unitId,unitId,name:'Cliente '+unitId,status,frequency:'monthly',rentAmount:100,
 balance:[6,9,10,11,101].includes(number)?number===10?80:100:0,
 advanceBalance:0,savings:0,otherCharges:[],installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,installmentsRemaining:7,createdAt:'2026-01-01T12:00:00Z'};
});
clients.push({...clients[8],id:'B01',unitId:'B01'});
window.records=Object.fromEntries(clients.map((r,i)=>[r.id,{status:i===5?'contacted':'pending',comment:'',updatedAt:stamp,
 ...(i<5?{operationalReviewChecks:{unitId:r.unitId,status:r.status,gpsReviewed:true,billingGroupAbsent:r.status==='libre',updatedAt:stamp}}:{}),
 dailyContactAttemptsByDate:{[date]:i===8?{}:{morning:{result:'contacted',updatedAt:stamp}}}}]));
window.contactRows=[];window.contactRequests=[];window.managementRequests=[];window.sourcePayments=[{id:'partial-A10',clientId:'A10',clientUnit:'A10',dateApplied:date,amountReceived:20,appliedToRent:20,paymentMethod:'Efectivo'}];
function App(){const[version,setVersion]=useState(0),[rows,setRows]=useState(clients),[payments,setPayments]=useState(window.sourcePayments),[records,setRecords]=useState(window.records);
 window.fixture={remount:()=>setVersion(v=>v+1),setRows,setRecords,pay:(id,amount,balance)=>{
  const payment={id:'payment-'+id,clientId:id,clientUnit:id,dateApplied:date,amountReceived:amount,appliedToRent:amount,paymentMethod:'Efectivo'};
  window.sourcePayments=[...window.sourcePayments,payment];setPayments(window.sourcePayments);
  setRows(current=>current.map(r=>r.id===id?{...r,balance}:r));
 }};
 return <div className='cxc-v21-production'><Page key={version} clients={rows} payments={payments} dataOwnerUserId='fixture-owner'
 routePermissions={{isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'}} streetManagementData={records}
 onStreetManagementPersist={value=>new Promise(resolve=>window.managementRequests.push({value,resolve}))}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></div>;
}createRoot(document.getElementById('root')).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',
 define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'memory-shift-adapters',setup(b){
  b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));
  b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),contents:p==='data'?`
   export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
   export async function loadControlUnits(){return []}
   export async function loadCloudStreetManagement(){return window.records}
   export async function loadCloudActiveRouteItems(){return []}
   export async function loadCloudCollectionClosures(){return {}}
   export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
   export async function loadCloudDailyContactAttempts(owner,date){return window.contactRows.filter(r=>r.userId===owner&&r.contactDate===date)}
   export function syncCloudStreetManagementDelta(owner,before,value){return new Promise((resolve,reject)=>window.managementRequests.push({value,resolve,reject}))}
   export function saveCloudDailyContactAttempt(owner,clientId,date,shift,result){return new Promise((resolve,reject)=>window.contactRequests.push({row:{userId:owner,clientId,contactDate:date,shift,result,updatedAt:new Date().toISOString()},resolve,reject}))}
  `:`
   export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
   export function getCloudClient(){return{rpc(name,args){if(name!=='read_cxc_v21_payment_snapshot')throw Error('Unexpected RPC '+name);
    return{abortSignal(){return Promise.resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,total:window.sourcePayments.length,payments:window.sourcePayments},error:null,status:200})}}},
    from(table){throw Error('Unexpected database request '+table)}}}
  `}));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch();
try{
 for(const width of [1366,390]){
  const page=await browser.newPage({viewport:{width,height:844},timezoneId:'America/Panama'});page.setDefaultTimeout(10000);
  await page.addInitScript(() => localStorage.setItem(
   'cxc.v21.view.v2:'+JSON.stringify(['fixture-owner','c7aa8241-3de1-44e0-a2f7-533e672d3f19','','ambar']),
   JSON.stringify({search:'',contactFilter:'all'})));
  await page.clock.install({time:new Date('2026-12-17T23:30:00Z')});
  const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{if(new URL(route.request().url()).pathname==='/shift-traversal')return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(route.request().url());return route.abort()});
  const wait=id=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
  const unit=()=>page.locator('.ar-essential-unit').innerText();
  const next=page.getByRole('button',{name:'Siguiente',exact:true});
  const shift=name=>page.getByRole('button',{name:new RegExp('^Contacto por la '+name.toLowerCase()+':')});
  const check=(name,id)=>page.getByRole('checkbox',{name:name+': contactado con '+id,exact:true});
  const search=page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true});
  const find=async value=>{await search.fill(value);await page.getByRole('button',{name:'Buscar',exact:true}).click()};
  let saves=0,managementSaves=0;
  const startCheck=async(name,id)=>{await check(name,id).click();await page.waitForFunction(n=>window.contactRequests.length===n,++saves);return saves-1};
  const respond=(index,ok=true)=>page.evaluate(({index,ok})=>{
   const request=window.contactRequests[index];if(!ok){request.reject(Error('Fixture save failed'));return}
   const r=request.row;window.contactRows=[...window.contactRows.filter(old=>!(old.clientId===r.clientId&&old.shift===r.shift&&old.contactDate===r.contactDate)),r];request.resolve(r);
  },{index,ok});
  const startManagement=async()=>{await page.clock.runFor(800);await page.waitForFunction(n=>window.managementRequests.length===n,++managementSaves);return managementSaves-1};
  const respondManagement=(index,ok=true)=>page.evaluate(({index,ok})=>{const r=window.managementRequests[index];if(!ok){r.reject(Error('Fixture management save failed'));return}window.records=r.value;r.resolve()},{index,ok});
  await page.goto('http://127.0.0.1:5174/shift-traversal');await wait('A01');
  await page.waitForFunction(()=>!document.querySelector('.ar-contact-counter').disabled);
  assert.equal(await shift('Tarde').isDisabled(),true);
  for(let number=1;number<=101;number++){
   const id='A'+String(number).padStart(2,'0');await wait(id);
   assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),`Unidad ${number} de 101`);
   if(number===9){const index=await startCheck('Mañana',id);await respond(index);await wait('A10');}
   else if(number<101)await next.click();
  }
  assert.equal(await next.isDisabled(),true);assert.equal(await page.locator('.ar-essential-unit').count(),1);
  await shift('Mañana').click();await page.getByText('No hay pendientes de Mañana',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Ver todas',exact:true}).click();await wait('A01');
  await find('A101');await wait('A101');await shift('Mañana').click();await page.getByText('No hay pendientes de Mañana',{exact:true}).waitFor();
  assert.equal(await search.inputValue(),'');
  await shift('Tarde').click();await wait('A09');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 4');
  let index=await startCheck('Tarde','A09');assert.equal(await unit(),'A09');assert.equal(await next.isDisabled(),true);
  await respond(index,false);await page.locator('.ar-daily-contact-save-state.is-error').waitFor();assert.equal(await unit(),'A09');
  index=await startCheck('Tarde','A09');await respond(index);await wait('A10');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 3');
  await page.getByRole('textbox',{name:'Notas de A10',exact:true}).fill('Contacto de Tarde completado; conserva saldo pendiente.');
  await page.getByRole('combobox',{name:'Gestión de A10',exact:true}).selectOption('contacted');
  index=await startManagement();assert.equal(await unit(),'A10');await respondManagement(index,false);
  await page.getByRole('button',{name:'Reintentar guardado',exact:true}).waitFor();assert.equal(await unit(),'A10');
  await page.getByRole('button',{name:'Reintentar guardado',exact:true}).click();index=await startManagement();await respondManagement(index);await wait('A11');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 2');
  await page.evaluate(()=>window.fixture.pay('A11',100,0));await wait('A101');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 1');
  fs.mkdirSync('artifacts',{recursive:true});await page.screenshot({path:`artifacts/cxc-shift-traversal-${width}.png`});
  index=await startCheck('Tarde','A101');await respond(index);
  await page.getByText('No hay pendientes de Tarde',{exact:true}).waitFor();assert.equal(await page.locator('.ar-essential-unit').count(),0);
  await shift('Noche').click();await wait('A09');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 2');
  index=await startCheck('Noche','A09');await respond(index);await wait('A101');
  index=await startCheck('Noche','A101');await respond(index);
  await page.getByText('No hay pendientes de Noche',{exact:true}).waitFor();
  await page.evaluate(()=>window.fixture.remount());await page.getByText('No hay pendientes de Noche',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelectorAll('.ar-contact-counter')[2].disabled);
  await shift('Noche').click();await page.getByText('No hay pendientes de Noche',{exact:true}).waitFor();
  await shift('Mañana').click();await page.getByText('No hay pendientes de Mañana',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Ver todas',exact:true}).click();await wait('A01');
  assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 101');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.close();console.log(`PASS ${width}px: Ver todas recorre A01→A101; cada turno muestra solo pendientes; Contactado con deuda excluido; pagos, checks guardados, error/reintento, fin vacío, recarga y carteras aisladas.`);
 }
}finally{await browser.close();}
