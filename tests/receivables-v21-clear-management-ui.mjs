import assert from "node:assert/strict";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
const contents=`import React from 'react';import{createRoot}from'react-dom/client';import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
window.clearRequests=[];window.forbidden=[];window.management={A01:{status:'contacted',supportNote:'Conservar esta nota',comment:'',updatedAt:'2026-12-09T12:00:00Z'},A02:{status:'contacted',comment:'',updatedAt:'2026-12-09T12:00:00Z'}};
window.checks=[{userId:'owner',clientId:'A01',contactDate:'2026-12-09',shift:'morning',result:'contacted',updatedAt:'2026-12-09T13:00:00Z'}];
const clients=['A01','A02'].map(unitId=>({id:unitId,unitId,name:'Cliente '+unitId,status:'activo',rentAmount:100,frequency:'monthly',installmentsAgreed:12,installmentsPaid:10,installmentsRemaining:2,balance:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2025-01-01'}));
createRoot(document.getElementById('root')).render(<div className='cxc-v21-production'><Page clients={clients} payments={[]} dataOwnerUserId='owner' routePermissions={{isAdmin:true,currentUserId:'admin'}} lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></div>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'clear-fixture',setup(b){
 b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),contents:p==='data'?`
 export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
 export async function loadControlUnits(){return []}export async function loadCloudStreetManagement(){return window.management}
 export async function loadCloudDailyContactAttempts(){return window.checks}export async function loadCloudActiveRouteItems(){return []}
 export async function loadCloudCollectionClosures(){return {}}export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
 export async function syncCloudStreetManagementDelta(){window.forbidden.push('delta');throw Error('Unexpected legacy write')}
 `:`export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
 export function getCloudClient(){return{rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:null,error:{code:'PGRST202',message:'Snapshot RPC not installed in legacy fixture'},status:404})}};if(name==='clear_cxc_v21_management_with_navigation')return new Promise(resolve=>window.clearRequests.push({args,resolve}));if(name==='read_payment_history_page')return{abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}};throw Error('Unexpected RPC '+name)},from(table){window.forbidden.push(table);throw Error('Legacy table write forbidden')}}}
 `}));
}}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768}});page.setDefaultTimeout(8000);await page.clock.install({time:new Date('2026-12-09T18:00:00Z')});
 const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(new URL(r.request().url()).pathname==='/clear-review')return r.fulfill({contentType:'text/html',body:'<style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(r.request().url());return r.abort()});
 await page.goto('http://127.0.0.1:5174/clear-review');await page.getByRole('button',{name:'Ver todas',exact:true}).click();await page.getByText('Registrar contacto opcional',{exact:true}).click();
 const check=page.getByRole('checkbox',{name:'Mañana: contactado con A01',exact:true});await page.waitForFunction(()=>document.querySelector('input[aria-label="Mañana: contactado con A01"]')?.checked);
 await page.getByRole('button',{name:'Limpiar gestión',exact:true}).click();const modal=page.getByRole('dialog',{name:'Limpiar gestión',exact:true});
 await modal.getByRole('textbox').fill('LIMPIAR GESTION');await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).click();
 await page.waitForFunction(()=>window.clearRequests.length===1);
 assert.equal(await check.isChecked(),true,'No optimistic clearing');assert.equal(await modal.getByRole('button',{name:'Limpiando...',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.clearRequests[0].args.p_next.A01.supportNote),'Conservar esta nota');
 await page.evaluate(()=>window.clearRequests[0].resolve({data:null,error:{code:'42501',message:'Forbidden'}}));
 await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).waitFor();assert.equal(await check.isChecked(),true);assert.equal(await page.evaluate(()=>window.management.A01.status),'contacted');
 await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).click();await page.waitForFunction(()=>window.clearRequests.length===2);
 await page.evaluate(()=>{const r=window.clearRequests[1];window.management=r.args.p_next;window.checks=[];r.resolve({data:{date:r.args.p_date,records:r.args.p_next},error:null})});
 await modal.waitFor({state:'detached'});await page.getByRole('button',{name:'Ver todas',exact:true}).click();if(!await page.getByRole('textbox',{name:'Notas de A01',exact:true}).isVisible())await page.getByText('Registrar contacto opcional',{exact:true}).click();assert.equal(await check.isChecked(),false);assert.equal(await page.getByRole('textbox',{name:'Notas de A01',exact:true}).inputValue(),'Conservar esta nota');
 assert.deepEqual(await page.evaluate(()=>window.forbidden),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS limpieza en página real: confirmación ADMIN, una sola RPC, espera guardado, fallo conserva pantalla y datos, reintento confirmado borra checks y conserva nota, sin borrados parciales legacy ni solicitudes reales.');
}finally{await browser.close()}
