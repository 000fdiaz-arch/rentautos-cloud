import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Actual page and save queue. Persistence is held in fixture memory only.
const contents = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const base={status:'activo',rentAmount:100,frequency:'monthly',installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,installmentsRemaining:7,
 balance:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2026-01-01T12:00:00Z'};
const clients=['B00','B01','B02'].map((unitId,i)=>({...base,id:unitId,unitId,name:'Cliente '+unitId,
 balance:i===2?100:0,otherCharges:i===1?[{label:'Cargo',amount:309,createdAt:'2026-09-01'}]:[]}));
const payments=[{id:'weekly',clientId:'B01',dateApplied:'2026-12-09',amountReceived:6,appliedToRent:0,paymentMethod:'Efectivo',otherChargesApplied:[{label:'Cargo',amount:6}]}];
let saved={};window.writes=[];
function App(){const[version,setVersion]=useState(0);const[readOnly,setReadOnly]=useState(false);
 window.fixture={remount:()=>setVersion(v=>v+1),setReadOnly};
 return <div className='cxc-v21-production'><Page key={version} clients={clients} payments={payments}
 routePermissions={{isAdmin:false,currentUserId:'200b40bb-c823-4267-b9f0-9f603b27539e'}} readOnly={readOnly}
 otherChargesRetentionByClient={{B01:{amount:6,cycle:'weekly',weeklyChargeDay:'monday'}}}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} streetManagementData={saved}
 onStreetManagementPersist={value=>new Promise(resolve=>window.writes.push({value,finish:ok=>{if(ok)saved=value;resolve(ok)}}))}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl'}});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch();
try {
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:'America/Panama'});
 page.setDefaultTimeout(8000);await page.clock.install({time:new Date('2026-12-09T18:00:00Z')});
 const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{if(new URL(r.request().url()).pathname==='/active-gps')return r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(r.request().url());return r.abort()});
 const unit=id=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
 const gps=page.getByRole('checkbox',{name:/Saldos revisados en el grupo de WhatsApp/});
 const next=page.getByRole('button',{name:'Siguiente',exact:true});
 const find=async id=>{await page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill(id);await page.getByRole('button',{name:'Buscar',exact:true}).click();await unit(id)};
 const settle=async n=>{await page.clock.runFor(800);await page.waitForFunction(n=>window.writes.length===n,n)};
 const respond=(i,ok=true)=>page.evaluate(({i,ok})=>window.writes[i].finish(ok),{i,ok});
 await page.goto('http://127.0.0.1:5174/active-gps');await unit('B00');
 assert(await gps.isVisible());assert(!(await gps.isChecked()));assert(await next.isDisabled());
 assert.equal(await page.getByRole('checkbox',{name:/GPS revisado/}).count(),0,'Active units without collection due must not ask for GPS');
 assert.equal(await page.getByRole('checkbox',{name:/Sin grupo de facturación/}).count(),0);
 assert.equal(await page.locator('.ar-optional-collection').getAttribute('open'),null,'WhatsApp review remains visible while optional contact is collapsed');
 const counts=await page.locator('.ar-contact-counter > strong').allTextContents();
 assert.equal(counts[0],'3','The first round includes both current units and the rent debtor');
 assert.equal(counts[3],'1','Only the rent debtor requires collection contact');
 await page.getByRole('button',{name:'Revisar saldos en WhatsApp',exact:true}).click();assert(await gps.evaluate(e=>e===document.activeElement));
 await gps.check();await settle(1);assert(await next.isDisabled());await unit('B00');
 await respond(0,false);await page.getByRole('button',{name:'Reintentar guardado',exact:true}).waitFor();assert(await next.isDisabled());
 await page.getByRole('button',{name:'Reintentar guardado',exact:true}).click();await settle(2);await respond(1);await unit('B01');
 await page.getByText('Renta y compromiso al día',{exact:true}).waitFor();assert.match(await page.locator('.ar-collector-debt-list').innerText(),/\$309.00/);
 assert(await gps.isVisible());assert(!(await gps.isChecked()));assert(await next.isDisabled());
 for(const [width,height]of[[1366,768],[820,1180],[390,844]]){
  await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  fs.mkdirSync('artifacts',{recursive:true});await page.screenshot({path:'artifacts/receivables-v21-active-gps-'+width+'.png',fullPage:true});
 }
 await page.setViewportSize({width:1366,height:768});await gps.check();await settle(3);await respond(2);await unit('B02');
 assert.equal(await gps.count(),0,'An active client owing rent keeps its contact workflow');
 await find('B00');assert(await gps.isChecked());await page.evaluate(()=>window.fixture.remount());await unit('B00');assert(await gps.isChecked(),'The saved review survives a remount');
 await gps.uncheck();await settle(4);assert(await next.isDisabled());await respond(3);assert(!(await gps.isChecked()));
 await gps.check();await settle(5);await respond(4);await page.locator('.ar-unit-attention').waitFor({state:'detached'});
 await page.evaluate(()=>window.fixture.setReadOnly(true));assert(await gps.isDisabled());await page.evaluate(()=>window.fixture.setReadOnly(false));
 await page.clock.setFixedTime(new Date('2026-12-10T18:00:00Z'));await page.evaluate(()=>window.fixture.remount());await unit('B00');
 assert(!(await gps.isChecked()),'Yesterday’s review does not complete today’s first round');assert(await next.isDisabled());
 const records=await page.evaluate(()=>window.writes[4].value);
 assert.equal(records.B00.operationalReviewChecks.status,'activo');assert.equal(records.B01.operationalReviewChecks.whatsAppBalancesReviewed,true);
 assert.notEqual(records.B00.status,'contacted');assert.notEqual(records.B01.status,'contacted');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS revisión de saldos en WhatsApp en activas al día: visible fuera del contacto opcional, primer recorrido, guardado/error/reintento, avance confirmado, compromiso cubierto con saldo acumulado, recarga, desmarcado, día Panamá, solo lectura y tamaños de pantalla.');
} finally {await browser.close()}
