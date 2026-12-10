import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const contents=`import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{RoutePaymentReviewGate}from'./src/pages/receivablesV21/RoutePaymentReviewGate';import './src/styles.css';
const config={version:1,collectors:[{id:'ambar',name:'Ambar',userId:'ambar',groups:['A','C'],emails:[]},{id:'jose',name:'José',userId:'jose',groups:['B','D'],emails:[]},{id:'yomira',name:'Yomira',userId:'yomira',groups:['E','T'],emails:[]}]};
function App(){const[actor,setActor]=useState({id:'ambar',scope:'ambar',admin:false}),[owner,setOwner]=useState('owner');window.controls={setActor,setOwner};
return <><nav><a href='/other'>Otra pantalla</a></nav><RoutePaymentReviewGate owner={owner} identity={actor.id} scope={actor.scope} config={config} admin={actor.admin}>
<h1>Cobranza de {actor.id}</h1><button onClick={()=>window.advanced=true}>Siguiente unidad</button></RoutePaymentReviewGate></>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',loader:{'.svg':'dataurl','.png':'dataurl'},define:{'import.meta.env':'{"PROD":true,"DEV":false}'},plugins:[{name:'isolated-review',setup(b){
 b.onResolve({filter:/routePaymentReviewData$/},()=>({path:'data',namespace:'fixture'}));
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'client',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='data'?`
 window.reads=[];window.saves=[];
 export function readRoutePaymentReviews(owner,signal){return new Promise((resolve,reject)=>window.reads.push({owner,resolve,reject,signal}))}
 export function saveRoutePaymentDecision(owner,review,decision){return new Promise((resolve,reject)=>window.saves.push({owner,review,decision,resolve,reject}))}
 `:`export const supabase={channel(){const c={on(type,filter,fn){window.sourceChanged=fn;return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};`}));
}}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const row=(unit,patch={})=>({clientId:unit,unitId:unit,name:'Cliente '+unit,publishedAt:'2026-12-09T10:00:00Z',routeVersion:'version-1',sourceKey:'source-1',confirmedAmount:30,lastConfirmedAt:'2026-12-10T15:00:00Z',rentPaidToday:28,releaseAmount:100,remainingAmount:72,instructions:'Cobrar lo pendiente',hasUnconfirmedPart:false,...patch});
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768}});page.setDefaultTimeout(8000);const errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{if(new URL(route.request().url()).pathname==='/route-review-test')return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial;margin:16px}'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(route.request().url());return route.abort()});
 const dialog=page.getByRole('dialog',{name:'Revisar pagos confirmados de tu cartera',exact:true}),submit=dialog.getByRole('button',{name:'Guardar decisión y continuar',exact:true});
 const readCount=n=>page.waitForFunction(n=>window.reads.length>=n,n);
 const respond=(i,rows,error=false)=>page.evaluate(({i,rows,error})=>error?window.reads[i].reject(Error('Sin conexión')):window.reads[i].resolve(rows),{i,rows,error});
 const saved=(i,error=false)=>page.evaluate(({i,error})=>error?window.saves[i].reject(Error('No se pudo guardar; reintenta')):window.saves[i].resolve(),{i,error});
 await page.goto('http://127.0.0.1:5174/route-review-test');await dialog.getByRole('heading',{name:'Comprobando pagos confirmados…',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Siguiente unidad',exact:true}).count(),0);
 await readCount(1);await respond(0,[row('A03'),row('B03'),row('E03')]);await dialog.getByRole('heading',{name:'A03 Cliente A03'}).waitFor();assert.equal(await dialog.getByText('1 unidad por revisar',{exact:true}).count(),1);
 assert.equal(await dialog.getByRole('button',{name:'Cerrar revisión de pagos'}).count(),0);await page.keyboard.press('Escape');assert(await dialog.isVisible());
 const outside=await page.getByRole('link',{name:'Otra pantalla'}).evaluate(el=>{const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}});await page.mouse.click(outside.x,outside.y);assert(await dialog.isVisible());assert(page.url().endsWith('/route-review-test'));
 assert.equal(await submit.isEnabled(),false);await dialog.getByRole('button',{name:'Editar instrucciones y monto',exact:true}).click();await dialog.getByLabel('Nuevo monto que falta cobrar en ruta',{exact:true}).fill('45');
 await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).fill('Cobrar 45 adicionales y llamar al llegar.');await submit.click();await page.waitForFunction(()=>window.saves.length===1);
 assert.equal(await dialog.getByRole('button',{name:'Guardando decisión…',exact:true}).isEnabled(),false);assert.equal(await page.getByRole('button',{name:'Siguiente unidad',exact:true}).count(),0);
 const write=await page.evaluate(()=>({decision:window.saves[0].decision,unit:window.saves[0].review.unitId,source:window.saves[0].review.sourceKey}));assert.equal(write.unit,'A03');assert.deepEqual(write.decision,{action:'edit',note:'Cobrar 45 adicionales y llamar al llegar.',remainingAmount:45});
 await saved(0,true);await dialog.getByRole('alert').waitFor();assert.equal(await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).inputValue(),'Cobrar 45 adicionales y llamar al llegar.');assert(await dialog.isVisible());
 await submit.click();await page.waitForFunction(()=>window.saves.length===2);await saved(1);await readCount(2);assert(await dialog.isVisible(),'Do not clear the obligation optimistically before the backend refresh');
 await respond(1,[]);await dialog.waitFor({state:'detached'});await page.getByRole('button',{name:'Siguiente unidad',exact:true}).click();assert.equal(await page.evaluate(()=>window.advanced),true);
 // A new confirmed payment is compulsory even after the previous one was reviewed.
 await page.evaluate(()=>window.sourceChanged());await readCount(3);await respond(2,[row('A03',{sourceKey:'source-2',confirmedAmount:10,remainingAmount:35})]);await dialog.getByRole('heading',{name:'A03 Cliente A03'}).waitFor();
 await dialog.getByRole('button',{name:'Debe pagar más',exact:true}).click();await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).fill('Continuar con el faltante.');
 await page.evaluate(()=>window.sourceChanged());await readCount(4);await respond(3,[row('A03',{sourceKey:'source-3',confirmedAmount:15,remainingAmount:30})]);
 await dialog.getByText('El pago o la ruta cambió. Se conservó lo que escribiste.',{exact:false}).waitFor();assert.equal(await submit.isEnabled(),false);assert.equal(await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).inputValue(),'Continuar con el faltante.');
 await dialog.getByRole('button',{name:'Actualizar importes e instrucciones',exact:true}).click();assert(await submit.isEnabled());
 await page.evaluate(()=>window.sourceChanged());await readCount(5);await respond(4,[],true);await dialog.getByRole('button',{name:'Reintentar actualización',exact:true}).waitFor();
 assert.equal(await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).inputValue(),'Continuar con el faltante.');assert.equal(await submit.isEnabled(),false);
 await dialog.getByRole('button',{name:'Reintentar actualización',exact:true}).click();await readCount(6);await respond(5,[row('A03',{sourceKey:'source-3',confirmedAmount:15,remainingAmount:30})]);await dialog.getByRole('button',{name:'Reintentar actualización',exact:true}).waitFor({state:'detached'});assert(await submit.isEnabled());
 // Mobile/tablet/desktop: the modal itself can scroll; its fields never have nested scroll containers.
 await fs.promises.mkdir('artifacts',{recursive:true});
 for(const [width,height] of [[1366,768],[820,1180],[390,844]]){await page.setViewportSize({width,height});assert(await dialog.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:'artifacts/cxc-route-review-'+width+'.png',fullPage:true});}
 // José and Yomira get their own queue; neither can dismiss it.
 for(const [id,scope,unit,n] of [['jose','jose','B03',7],['yomira','yomira','E03',8]]){await page.evaluate(actor=>window.controls.setActor(actor),{id,scope,admin:false});await readCount(n);await respond(n-1,[row('A03'),row(unit)]);await dialog.getByRole('heading',{name:unit+' Cliente '+unit}).waitFor();assert.equal(await dialog.getByText('1 unidad por revisar',{exact:true}).count(),1);await page.keyboard.press('Escape');assert(await dialog.isVisible());}
 // ADMIN sees the counter and can continue without making a decision.
 await page.evaluate(()=>window.controls.setActor({id:'admin',scope:'all',admin:true}));await readCount(9);await respond(8,[row('A03'),row('B03')]);await dialog.waitFor({state:'detached'});
 await page.getByRole('button',{name:'Pagos por revisar 2',exact:true}).click();await dialog.getByRole('button',{name:'Cerrar revisión de pagos'}).waitFor();await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert(await page.getByRole('button',{name:'Siguiente unidad',exact:true}).isEnabled());
 // A read failure blocks a collector; retry works without inventing an empty queue.
 await page.evaluate(()=>window.controls.setActor({id:'ambar',scope:'ambar',admin:false}));await readCount(10);await respond(9,[],true);await dialog.getByRole('button',{name:'Reintentar consulta',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Siguiente unidad',exact:true}).count(),0);
 await dialog.getByRole('button',{name:'Reintentar consulta',exact:true}).click();await readCount(11);await respond(10,[]);await dialog.waitFor({state:'detached'});
 // A decision is mandatory; writing is optional for keep, edit and removal.
 for(const[action,label]of[['keep','Debe pagar más'],['edit','Editar instrucciones y monto'],['remove','Sacar de ruta']]){
  let readIndex=await page.evaluate(()=>window.reads.length);await page.evaluate(()=>window.sourceChanged());await readCount(readIndex+1);await respond(readIndex,[row('A03',{sourceKey:'optional-'+action})]);await dialog.getByRole('heading',{name:'A03 Cliente A03',exact:true}).waitFor();assert.equal(await submit.isEnabled(),false);
  assert.equal(await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).inputValue(),'');await dialog.getByRole('button',{name:label,exact:true}).click();if(action==='edit')await dialog.getByLabel('Nuevo monto que falta cobrar en ruta',{exact:true}).fill('45');assert.equal(await submit.isEnabled(),true);
  let saveIndex=await page.evaluate(()=>window.saves.length);await submit.click();await page.waitForFunction(n=>window.saves.length===n,saveIndex+1);assert.equal(await page.evaluate(i=>window.saves[i].decision.note,saveIndex),'');assert(await dialog.isVisible());
  if(action==='keep'){await saved(saveIndex,true);await dialog.getByRole('alert').waitFor();assert(await dialog.isVisible());assert.equal(await dialog.getByLabel('Instrucciones o acuerdo de la revisión',{exact:true}).inputValue(),'');saveIndex++;await submit.click();await page.waitForFunction(n=>window.saves.length===n,saveIndex+1);}
  readIndex=await page.evaluate(()=>window.reads.length);await saved(saveIndex);await readCount(readIndex+1);assert(await dialog.isVisible(),'No advance before the confirmed queue refresh');await respond(readIndex,[]);await dialog.waitFor({state:'detached'});
 }
 // Approved B13 layout: shared route card and buttons, today's receipt is primary.
 let n=await page.evaluate(()=>window.reads.length);await page.evaluate(()=>window.controls.setActor({id:'jose',scope:'jose',admin:false}));await readCount(n+1);
 const b13=row('B13',{confirmedAmount:108.13,rentPaidToday:38,releaseAmount:402,remainingAmount:364,
  amounts:{businessDate:'2026-12-10',receivedToday:40,rentFromTodayPayments:38,previousPendingAmount:68.13,previousPayments:[{date:'2026-12-08',amount:40},{date:'2026-12-09',amount:28.13}]}});
 await respond(n,[b13]);await dialog.getByRole('heading',{name:'B13 Cliente B13',exact:true}).waitFor();
 assert.equal(await dialog.getByText('Pagó hoy $40.00',{exact:true}).count(),1);assert.equal(await dialog.getByText('A renta: $38.00 · Otros: $2.00',{exact:true}).count(),1);
 assert.equal(await dialog.getByText('Faltan $364.00 en ruta',{exact:true}).count(),1);assert.equal(await dialog.getByText('Pagó $108.13',{exact:true}).count(),0);
 assert.equal(await dialog.locator('article.route-collection-card--workflow-list.route-collection-card--review-list').count(),1);
 assert.equal(await dialog.getByRole('group',{name:'Decisión de cobro en ruta'}).getByRole('button').count(),3);assert.equal(await submit.isEnabled(),false);
 const history=dialog.locator('.cxc-route-review-amounts details');assert.equal(await history.getAttribute('open'),null);await history.locator('summary').click();
 assert((await history.innerText()).includes('$40.00'));assert((await history.innerText()).includes('$28.13'));assert((await history.innerText()).includes('Total confirmado por revisar: $108.13.'));
 await history.locator('summary').click();
 for(const [width,height]of[[1366,768],[820,1180],[390,844]]){await page.setViewportSize({width,height});
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:'artifacts/cxc-route-review-b13-'+width+'.png',fullPage:true});
 }
 for(const [unit,patch,expected]of[
  ['B14',{amounts:{...b13.amounts,receivedToday:0,rentFromTodayPayments:0}},'Sin pagos recibidos hoy'],
  ['B15',{amounts:undefined},'Confirmado por revisar: $108.13'],
  ['B16',{amounts:{...b13.amounts,rentFromTodayPayments:null}},'Pagó hoy $40.00'],
  ['B18',{rentPaidToday:0,remainingAmount:402},'La fecha de aplicación del recibo puede ser distinta de la fecha en que se recibió el pago.'],
  ['B17',{releaseAmount:20,rentPaidToday:38,remainingAmount:0},'objetivo cubierto.']
 ]){n=await page.evaluate(()=>window.reads.length);await page.evaluate(()=>window.sourceChanged());await readCount(n+1);await respond(n,[{...b13,clientId:unit,unitId:unit,...patch}]);await dialog.getByText(expected,{exact:expected!=='objetivo cubierto.'}).first().waitFor();
  if(unit==='B16')assert.equal(await dialog.getByText('A renta:',{exact:false}).count(),0,'Unknown allocation must not be guessed');
  if(unit==='B17')assert.equal(await dialog.getByRole('button',{name:'Debe pagar más',exact:true}).count(),0);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS modal real: mantener, editar y retirar sin nota; decisión obligatoria, error sin nota conserva el modal y permite reintentar; bloqueo, confirmación antes de avanzar, conflictos, ADMIN y tres formatos; cero llamadas reales.');
}finally{await browser.close()}
