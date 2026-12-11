import assert from 'node:assert/strict';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

// Exercise the real page's persistence/publication effects. All cloud adapters
// are held promises; advancing the fake clock is never needed to send a route.
const contents=`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';
window.writes=[];window.publications=[];window.unitReads=[];window.bulkReads=0;window.callbacks={};
const scenario=new URLSearchParams(location.search).get('case');
window.prepared=id=>({status:'pending',comment:'',supportNote:'Gestión confirmada',updatedAt:'2026-12-11T17:00:00Z',isRouteTagged:true,
 routeTaggedAt:'2026-12-11T17:00:00Z',routeReleaseAmount:100,routeAssignment:'PTY',managementType:'solo_cobrar'});
window.cloudManagement=scenario==='batch'?Object.fromEntries(['B01','B02','B03','B04','B05','B06','B07','B08','B09'].map(id=>[id,window.prepared(id)])):{};
if(scenario==='batch'){window.cloudManagement.B08.routeReleaseAmount=0;window.cloudManagement.B09.routeAssignment='';}
window.initialRoutes=scenario==='batch'?[{clientId:'B05',unitId:'B05',clientName:'Cliente B05',releaseAmount:100,publishedAt:'2026-12-11T16:00:00Z',routeStartedAt:'2026-12-11T16:00:00Z',removedAt:'2026-12-11T17:30:00Z'}]:[];
const clients=Array.from({length:9},(_,i)=>({id:'B0'+(i+1),unitId:'B0'+(i+1),name:'Cliente B0'+(i+1),status:i===5?'taller':'activo',
 rentAmount:100,frequency:'monthly',installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,installmentsRemaining:7,
 balance:i===6?0:100,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2026-01-01T12:00:00Z'}));
function App(){const[owner,setOwner]=useState('owner'),[readOnly,setReadOnly]=useState(scenario==='readonly'),[rows,setClients]=useState(clients);window.controls={setOwner,setReadOnly,setClients};
 return <Page clients={rows} payments={[]} dataOwnerUserId={owner} readOnly={readOnly} routePermissions={{isAdmin:scenario!=='operator',currentUserId:scenario==='operator'?'operator':'admin'}}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',
 define:{'import.meta.env':'{"PROD":true,"DEV":false}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'isolated-route-publication',setup(b){
 b.onResolve({filter:/receivablesV21\/ReceivablesLedgerTable$/},()=>({path:'ledger',namespace:'fixture'}));
 b.onResolve({filter:/receivables\/ReceivablesAgingReport$/},()=>({path:'aging',namespace:'fixture'}));
 b.onResolve({filter:/useCollectorPortfolios$/},()=>({path:'portfolios',namespace:'fixture'}));
 b.onResolve({filter:/useRoutePaymentReviews$/},()=>({path:'reviews',namespace:'fixture'}));
 b.onResolve({filter:/RoutePaymentReviewGate$/},()=>({path:'gate',namespace:'fixture'}));
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));
 b.onResolve({filter:/cloud\/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
 b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),loader:'tsx',contents:{
 ledger: 'export function ReceivablesLedgerTable(props){window.ledger=props;return <div>Ledger ready</div>}',
 aging: 'export function ReceivablesAgingReport(props){window.route=props.route;return null}',
 portfolios: 'const data={version:1,collectors:[{id:"jose",name:"José",groups:["B","D"],userId:"operator",emails:[]}]};export function useCollectorPortfolios(){return {status:"ready",data,revision:1,mode:"cloud"}}',
 reviews: 'export function useRoutePaymentReviews(){return {status:"ready",rows:[],refresh:async()=>{}}}',
 gate: 'export function RoutePaymentReviewGate({children}){return children}',
 supabase: `export const supabaseUrl='https://route.test';export function createEphemeralSupabaseClient(){throw Error('Unexpected auth')}
 export const supabase={rpc(name,args){if(name!=='publish_prepared_route_item')throw Error('Unexpected mutation '+name);return new Promise(resolve=>window.publications.push({args,resolve}))},
 channel(){const c={on(type,filter,fn){(window.callbacks[filter.table]??=[]).push(fn);return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};`,
 client: `export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
 export function getCloudClient(){return{rpc(name,args){if(name!=='read_payment_history_page')throw Error('Unexpected RPC '+name);return{abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}}},from(table){throw Error('Unexpected table '+table)}}}`,
 data: `export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
 export async function loadControlUnits(){return []}export async function loadCloudStreetManagement(){return window.cloudManagement}
 export async function loadCloudActiveRouteItems(){window.bulkReads++;return window.initialRoutes}
 export function loadCloudActiveRouteItem(owner,id){return new Promise((resolve,reject)=>window.unitReads.push({owner,id,resolve,reject}))}
 export async function loadCloudDailyContactAttempts(){return []}export async function loadCloudCollectionClosures(){return {}}
 export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
 export function syncCloudStreetManagementDelta(owner,previous,next){return new Promise((resolve,reject)=>window.writes.push({owner,previous,next,resolve:()=>{window.cloudManagement=next;resolve()},reject}))}`
 }[p]}));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage();page.setDefaultTimeout(10000);const errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2026-12-11T18:00:00Z')});await page.clock.pauseAt(new Date('2026-12-11T18:00:01Z'));
 await page.route('**/*',r=>{if(new URL(r.request().url()).hostname==='route.test')return r.fulfill({contentType:'text/html',body:'<div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});external.push(r.request().url());return r.abort()});
 const open=async(scenario='single')=>{await page.goto('http://route.test/?case='+scenario);await page.waitForFunction(()=>window.ledger&&window.bulkReads===1)};
 const waitCount=(key,count)=>page.waitForFunction(({key,count})=>window[key].length===count,{key,count});
 const prepare=async()=>{
  await page.evaluate(()=>window.ledger.onOpenRoutePreparation('B01'));
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Listo',exact:true}).isDisabled(),true);
  await dialog.locator('select').first().selectOption('PTY');
  await dialog.getByRole('button',{name:'Listo',exact:true}).click();await waitCount('writes',1);
 };
 const resolvePublication=async(index=0,error=null)=>page.evaluate(({index,error})=>window.publications[index].resolve({data:window.publications[index].args.p_item,error}),{index,error});
 const resolveRead=async(index=0,patch={})=>page.evaluate(({index,patch})=>{
  const read=window.unitReads[index],pub=window.publications.find(x=>x.args.p_item.clientId===read.id);
  read.resolve({...pub.args.p_item,publishedByName:'Servidor',inCustody:true,custodySince:'2026-12-11T18:00:00Z',...patch});
 },{index,patch});
 await open();await prepare();
 assert.equal(await page.evaluate(()=>window.publications.length),0,'No publication before save acknowledgement');
 await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false,'No optimistic route confirmation');
 await resolvePublication();await waitCount('unitReads',1);
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false,'Wait for canonical custody and publication read');
 await resolveRead();await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.bulkReads),1,'Successful send never reloads the full route');
 assert.equal(await page.evaluate(()=>window.unitReads[0].id),'B01');
 console.log('PASS immediate save/publication with frozen clock; canonical unit confirmation, no full reload.');

 await open();await prepare();await page.evaluate(()=>window.writes[0].reject(Error('Save denied')));
 await page.getByText('No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.publications.length),0,'Failed save cannot publish');
 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 await resolvePublication(0,{code:'42501',message:'Permission denied'});
 await page.getByText(/No se pudo confirmar el envío/).waitFor();
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false);
 assert.equal(await page.evaluate(()=>window.unitReads.length),0,'Permission failure cannot confirm route');
 console.log('PASS failed persistence and RPC permission denial never confirm a route.');

 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);await resolvePublication();await waitCount('unitReads',1);
 await page.evaluate(()=>{const item={...window.publications[0].args.p_item,removedAt:'2026-12-11T19:00:00Z'};for(const fn of window.callbacks.active_route_items_cloud)fn({eventType:'UPDATE',new:{client_id:'B01',data:item}})});
 await resolveRead();await page.waitForFunction(()=>!window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.bulkReads),1);
 console.log('PASS a newer Realtime removal survives a stale unit read.');

 await open('batch');await waitCount('publications',3);
 assert.deepEqual(await page.evaluate(()=>window.publications.map(x=>x.args.p_item.clientId)),['B01','B02','B03']);
 await resolvePublication(0);await waitCount('unitReads',1);await resolveRead(0);await waitCount('publications',4);
 assert.equal(await page.evaluate(()=>window.publications[3].args.p_item.clientId),'B04');
 for(let i=1;i<4;i++){await resolvePublication(i);await waitCount('unitReads',i+1);await resolveRead(i)}
 await page.waitForFunction(()=>window.route.clientIds.size===4);
 assert.equal(await page.evaluate(()=>window.publications.length),4,'Removed, inactive, fulfilled and incomplete preparations stay excluded');
 assert.equal(await page.evaluate(()=>window.bulkReads),1);
 console.log('PASS maximum three concurrent sends; existing eligibility, amount, route and withdrawal checks preserved.');

 await open('batch');await waitCount('publications',3);
 await page.evaluate(()=>window.controls.setClients(rows=>rows.map(row=>row.id==='B04'?{...row,balance:0}:row)));
 await page.waitForFunction(()=>window.ledger.collectionRequirementByClient.get('B04').status==='fulfilled');
 for(let i=0;i<3;i++){await resolvePublication(i);await waitCount('unitReads',i+1);await resolveRead(i)}
 await page.waitForFunction(()=>window.route.clientIds.size===3);
 assert.equal(await page.evaluate(()=>window.publications.length),3,'A queued unit is revalidated after its balance changes');
 console.log('PASS a queued unit that becomes fulfilled is excluded before starting its RPC.');

 await open('batch');await waitCount('publications',3);
 await page.evaluate(()=>window.controls.setReadOnly(true));await page.waitForFunction(()=>window.ledger.isTodayCollectionClosed===true);
 for(let i=0;i<3;i++)await resolvePublication(i);
 assert.equal(await page.evaluate(()=>window.publications.length),3,'Revoking edit access cancels queued sends');
 assert.equal(await page.evaluate(()=>window.unitReads.length),0,'Revoked scope cannot apply in-flight publication results');

 await open('operator');await prepare();
 assert.equal(await page.evaluate(()=>window.ledger.unitAttentionByClient.get('B01').blocked),true);
 await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);await resolvePublication();await waitCount('unitReads',1);await resolveRead();
 await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.ledger.unitAttentionByClient.get('B01').blocked),true,'Operator still needs a confirmed support note before advancing');
 await page.evaluate(()=>window.ledger.onSupportNoteChange('B01','Gestión completa y confirmada'));
 await page.clock.runFor(700);await waitCount('writes',2);await page.evaluate(()=>window.writes[1].resolve());
 await page.waitForFunction(()=>window.ledger.unitAttentionByClient.get('B01').blocked===false);
 console.log('PASS operator advancement still requires confirmed preparation, route and support note.');

 await open('readonly');await page.evaluate(()=>window.ledger.onOpenRoutePreparation('B01'));
 assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.publications.length),0);
 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 await page.evaluate(()=>window.controls.setOwner('other-owner'));await page.waitForFunction(()=>window.bulkReads===2);
 await resolvePublication();assert.equal(await page.evaluate(()=>window.unitReads.length),0,'Old scope cannot read or confirm a route in a new owner');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS read-only and owner-change isolation; zero real cloud requests.');
}finally{await browser.close()}
