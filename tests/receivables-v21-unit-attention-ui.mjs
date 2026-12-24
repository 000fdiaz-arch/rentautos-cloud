import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";
const contents = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import ReceivablesV21Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const clients=['B00','B01','B02','B03','B04'].map((unitId,i)=>({id:unitId,unitId,name:'Cliente '+unitId,status:i===3?'libre':'activo',rentAmount:100,
 frequency:'monthly',installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,installmentsRemaining:7,balance:i===1||i===2?100:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2026-01-01T12:00:00Z'}));
window.writes=[];
let saved={B00:{status:'pending',comment:'',updatedAt:'2026-12-09T18:00:00Z',operationalReviewChecks:{unitId:'B00',status:'activo',gpsReviewed:true,whatsAppBalancesReviewed:true,billingGroupAbsent:false,updatedAt:'2026-12-09T18:00:00Z'}}};
function App(){const[actor,setActor]=useState({isAdmin:false,currentUserId:'200b40bb-c823-4267-b9f0-9f603b27539e'});const[rows,setRows]=useState(clients);window.fixture={setActor,setRows,rekey:()=>setRows(current=>current.map(r=>r.unitId==='B03'?{...r,id:'fleet-B03'}:r)),
 adminRows:()=>setRows(clients.filter(r=>['B01','B02'].includes(r.unitId)).map(r=>({...r,id:r.unitId==='B01'?'B05':'B06',unitId:r.unitId==='B01'?'B05':'B06'}))),
 workshopRows:()=>setRows(clients.filter(r=>['B03','B04'].includes(r.unitId)).map(r=>r.unitId==='B03'?{...r,id:'fleet-B03',status:'taller'}:r))};
return <div className='cxc-v21-production'><ReceivablesV21Page clients={rows} payments={[]} routePermissions={actor}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} streetManagementData={saved}
 onStreetManagementPersist={value=>new Promise(resolve=>window.writes.push({value,resolve:ok=>{if(ok)saved=value;resolve(ok)}}))}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl'}});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:'America/Panama'});page.setDefaultTimeout(8000);
 await page.clock.install({time:new Date('2026-12-09T18:00:00Z')});
 const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{if(new URL(route.request().url()).pathname==='/unit-attention')return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(route.request().url());return route.abort()});
 const next=page.getByRole('button',{name:'Siguiente',exact:true});
 const unit=()=>page.locator('.ar-essential-unit').innerText();
 const waitUnit=id=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
 let writeCount=0; const settle=async count=>{await page.clock.runFor(800);await page.waitForFunction(n=>window.writes.length===n,++writeCount)};
 const respond=(index,ok=true)=>page.evaluate(({index,ok})=>window.writes.at(-1).resolve(ok),{index,ok});
 await page.goto('http://127.0.0.1:5174/unit-attention');await waitUnit('B01');
 await page.getByRole('button',{name:'Sin marcar Contactado: 2',exact:true}).click();await waitUnit('B01');
 assert.equal(await next.isDisabled(),true);
 await page.getByRole('button',{name:/^Contacto por la mañana:/}).click();assert.equal(await unit(),'B01');
 assert.equal(await page.getByRole('button',{name:'Sin marcar Contactado: 2',exact:true}).getAttribute('aria-pressed'),'false','An unfinished unit keeps the first-round filter');
 await page.getByRole('combobox',{name:'Gestión de B01',exact:true}).selectOption('contacted');await settle(1);
 assert.equal(await unit(),'B01','Optimistic removal from pending group must pin the incomplete unit');
 await respond(0,false);await page.getByRole('button',{name:'Reintentar guardado',exact:true}).waitFor();
 assert.equal(await next.isDisabled(),true);assert.equal(await unit(),'B01');
 await page.getByRole('textbox',{name:'Notas de B01',exact:true}).fill('No contesta. Volver a llamar mañana.');await settle(2);
 assert.equal(await unit(),'B01');await respond(1);await waitUnit('B02');
 assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 3');
 await page.getByRole('textbox',{name:'Notas de B02',exact:true}).fill('Compromiso de pago confirmado por teléfono.');
 await page.getByRole('combobox',{name:'Gestión de B02',exact:true}).selectOption('contacted');await settle(3);
 assert.equal(await unit(),'B02');await respond(2);await waitUnit('B03');
 assert.equal(await page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 2');
 assert.equal(await next.isDisabled(),true);
 const gps=page.getByRole('checkbox',{name:/GPS revisado/}),billing=page.getByRole('checkbox',{name:/Sin grupo de facturación/}),workshop=page.getByRole('checkbox',{name:/Confirmo que el auto .* está en el taller/});
 await gps.click();await settle(4);await respond(3);assert.equal(await next.isDisabled(),true);
 await page.evaluate(()=>window.fixture.rekey());await waitUnit('B03');
 await page.locator('#collection-note-fleet-B03').waitFor();
 assert.equal(await next.isDisabled(),true,'A canonical identity change cannot skip the physical unit');
 assert.equal(await gps.isChecked(),false,'Old customer checks cannot complete the new record');
 await gps.click();await settle(5);await respond(4);
 await billing.click();await settle(6);assert.equal(await next.isDisabled(),true);await respond(5);assert(await next.isDisabled());
 await workshop.check();await settle(0);assert(await next.isDisabled());await respond(0);
 await waitUnit('B04');
 for(const [width,height]of[[1366,768],[820,1180],[390,844]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))}
 // The admin exemption applies even when this new session has no saved notes.
 await page.evaluate(()=>{window.fixture.setActor({isAdmin:true,currentUserId:'admin'});window.fixture.adminRows()});await waitUnit('B05');
 assert.equal(await next.isDisabled(),false);await next.click();await waitUnit('B06');
 await page.getByRole('button',{name:'Anterior',exact:true}).click();await waitUnit('B05');
 await page.getByRole('combobox',{name:'Gestión de B05',exact:true}).selectOption('contacted');await settle(7);
 assert.equal(await unit(),'B05','Admin auto-advance also waits for confirmation');assert.equal(await next.isDisabled(),false,'Admin manual navigation remains free');
 await respond(6,false);await page.getByRole('button',{name:'Reintentar guardado',exact:true}).waitFor();assert.equal(await unit(),'B05');
 await page.getByRole('button',{name:'Reintentar guardado',exact:true}).click();await settle(8);await respond(7);await waitUnit('B06');
 // A different inactive state requires GPS and workshop confirmation, including confirmed persistence and retry.
 await page.evaluate(()=>{
   window.fixture.workshopRows();
   window.fixture.setActor({isAdmin:false,currentUserId:'200b40bb-c823-4267-b9f0-9f603b27539e'});
 });
 await waitUnit('B03');
 assert.equal(await billing.count(),0);assert.equal(await gps.isChecked(),false);
 assert.equal(await next.isDisabled(),true);
 await gps.check();await settle(9);
 assert.equal(await unit(),'B03','GPS alone still waits for persistence');
 await respond(8,false);await page.getByRole('button',{name:'Reintentar guardado',exact:true}).waitFor();
 assert.equal(await unit(),'B03');assert.equal(await next.isDisabled(),true);
 await page.getByRole('button',{name:'Reintentar guardado',exact:true}).click();await settle(10);await respond(9);assert(await next.isDisabled());
 await workshop.check();await settle(0);assert(await next.isDisabled());await respond(0);
 await waitUnit('B04');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS página real: no ADMIN no salta por Siguiente ni filtros, borrador/error se queda, nota y resultado confirmados avanzan al siguiente del grupo, Libre requiere ambos checks; Taller exige GPS y confirmación del taller guardados, con error y reintento, ADMIN libre; cero solicitudes reales.');
}finally{await browser.close()}
