import assert from 'node:assert/strict';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const protectedMode=process.argv.includes('--protected');

// Exercise the real page's persistence/publication effects. All cloud adapters
// are held promises; advancing the fake clock is never needed to send a route.
const contents=`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';
window.writes=[];window.publications=[];window.unitReads=[];window.bulkReads=0;window.callbacks={};window.confirmedDeltas=[];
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
 b.onResolve({filter:/ReceivablesNavigationGate$/},()=>({path:'navigation-gate',namespace:'fixture'}));
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));
 b.onResolve({filter:/cloud\/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
 b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),loader:'tsx',contents:{
 ledger: 'export function ReceivablesLedgerTable(props){window.ledger=props;return <div>Ledger ready</div>}',
 aging: 'export function ReceivablesAgingReport(props){window.route=props.route;return null}',
 portfolios: 'const data={version:1,collectors:[{id:"jose",name:"José",groups:["B","D"],userId:"operator",emails:[]}]};export function useCollectorPortfolios(){return {status:"ready",data,revision:1,mode:"cloud"}}',
 reviews: 'export function useRoutePaymentReviews(){return {status:"ready",rows:[],refresh:async()=>{}}}',
 gate: 'export function RoutePaymentReviewGate({children}){return children}',
 'navigation-gate': protectedMode ? `import {ManagementActivityGuard} from ${JSON.stringify(path.resolve('src/pages/receivablesV21/ManagementActivityGuard.tsx'))};export function ReceivablesNavigationGate({children,owner,actor,portfolio}){return <ManagementActivityGuard owner={owner} actor={actor} portfolio={portfolio}>{children}</ManagementActivityGuard>}` : 'export function ReceivablesNavigationGate({children}){return children}',
 supabase: `export const supabaseUrl='https://route.test';export function createEphemeralSupabaseClient(){throw Error('Unexpected auth')}
 export const supabase={rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,payments:[],total:0},error:null})}};if(name!=='publish_prepared_route_item_with_confirmation')throw Error('Unexpected mutation '+name);return {abortSignal(){return new Promise(resolve=>window.publications.push({args,resolve}))}}},
 channel(){const c={on(type,filter,fn){(window.callbacks[filter.table]??=[]).push(fn);return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};`,
 client: `export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
 export function getCloudClient(){return{rpc(name,args){
 if(name==='cxc_v21_management_activity')return{abortSignal(){return Promise.resolve({data:{blocked:false,generation:{all:0,scope:0},expiresAt:null},error:null})}};
 if(name==='save_cxc_v21_management_protected')return{abortSignal(){return new Promise((resolve,reject)=>window.writes.push({args,resolve:()=>{for(const c of args.p_changes){if(c.data===null)delete window.cloudManagement[c.id];else window.cloudManagement[c.id]=JSON.parse(JSON.stringify(c.data))}resolve({error:null})},reject}))}};
 if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,payments:[],total:0},error:null})}};if(name!=='read_payment_history_page')throw Error('Unexpected RPC '+name);return{abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}}},from(table){if(table!=='street_management_items_cloud')throw Error('Unexpected table '+table);return{select(){return this},eq(){return this},in(key,ids){this.ids=ids;return this},abortSignal(){return Promise.resolve({data:this.ids.filter(id=>window.cloudManagement[id]).map(id=>({client_id:id,data:window.cloudManagement[id]})),error:null})}}}}}`,
 data: `export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
 import {applyActiveRouteDelta as apply} from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
 export function applyActiveRouteDelta(items,delta){window.confirmedDeltas.push(delta);return apply(items,delta)}
 export async function loadControlUnits(){return []}export async function loadCloudStreetManagement(){return window.cloudManagement}
 export async function loadCloudActiveRouteItems(){window.bulkReads++;return window.initialRoutes}
 export function loadCloudActiveRouteItem(owner,id){window.unitReads.push({owner,id});throw Error('Final route query is forbidden')}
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
 const open=async(scenario='single')=>{await page.goto('https://route.test/?case='+scenario);await page.waitForFunction(()=>window.ledger&&window.bulkReads===1)};
 const waitCount=(key,count)=>page.waitForFunction(({key,count})=>window[key].length===count,{key,count});
 const prepare=async()=>{
  await page.evaluate(()=>window.ledger.onOpenRoutePreparation('B01'));
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Listo',exact:true}).isDisabled(),true);
  await dialog.locator('select').first().selectOption('PTY');
  await dialog.getByRole('button',{name:'Listo',exact:true}).click();await waitCount('writes',1);
 };
 const resolvePublication=async(index=0,error=null)=>page.evaluate(({index,error})=>{const pub=window.publications[index];pub.resolve({data:{client_id:pub.args.p_item.clientId,data:{...pub.args.p_item,publishedByName:'Servidor'},in_custody:true,custody_since:'2026-12-11T18:00:00Z',custody_changed_at:'2026-12-11T18:00:00Z'},error})},{index,error});
 await open();await prepare();
 assert.equal(await page.evaluate(()=>window.publications.length),0,'No publication before save acknowledgement');
 await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false,'No optimistic route confirmation');
 await resolvePublication();await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.bulkReads),1,'Successful send never reloads the full route');
 assert.equal(await page.evaluate(()=>window.unitReads.length),0,'Publication confirmation must not issue a final GET');
 assert.deepEqual(await page.evaluate(()=>{const item=window.confirmedDeltas.at(-1).item;return {inCustody:item.inCustody,custodySince:item.custodySince,publisher:item.publishedByName}}),{inCustody:true,custodySince:'2026-12-11T18:00:00Z',publisher:'Servidor'});
 console.log('PASS immediate save/publication with frozen clock; custody and actor confirmed in the same response, no final GET or full reload.');

 await open();await prepare();await page.evaluate(()=>window.writes[0].reject(Error('Save denied')));
 await page.getByText('No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.publications.length),0,'Failed save cannot publish');
 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 await resolvePublication(0,{code:'42501',message:'Permission denied'});
 await page.getByText(/No se pudo confirmar el envío/).waitFor();
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false);
 assert.equal(await page.evaluate(()=>window.unitReads.length),0,'Permission failure cannot confirm route');
 console.log('PASS failed persistence and RPC permission denial never confirm a route.');

 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 await page.evaluate(()=>{const item={...window.publications[0].args.p_item,removedAt:'2026-12-11T19:00:00Z'};for(const fn of window.callbacks.active_route_items_cloud)fn({eventType:'UPDATE',new:{client_id:'B01',data:item}})});
 await resolvePublication();await page.waitForFunction(()=>!window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.bulkReads),1);
 console.log('PASS a newer Realtime removal survives a stale publication response.');

 await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
 await page.evaluate(()=>{for(const fn of window.callbacks.active_route_items_cloud)fn({eventType:'UPDATE',new:{client_id:'B01',data:window.publications[0].args.p_item,in_custody:false,custody_since:null,custody_changed_at:'2026-12-11T18:00:05Z'}})});
 await resolvePublication();await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.confirmedDeltas.filter(x=>x.clientId==='B01').at(-1).item.inCustody),false,'Late acknowledgement cannot restore an older custody state');

 for(const malformed of ['empty','old-json','missing-custody','bad-custody','wrong-client','wrong-unit','removed']){
  await open();await prepare();await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);
  await page.evaluate(kind=>{const p=window.publications[0];let row={client_id:'B01',data:{...p.args.p_item},in_custody:false,custody_since:null,custody_changed_at:null};
   if(kind==='empty')row=null;if(kind==='old-json')row=p.args.p_item;if(kind==='missing-custody')delete row.custody_changed_at;
   if(kind==='bad-custody')row.in_custody='true';if(kind==='wrong-client')row.client_id='other';if(kind==='wrong-unit')row.data.unitId='OTHER';if(kind==='removed')row.data.removedAt='2026-12-11T19:00:00Z';p.resolve({data:row,error:null})},malformed);
  await page.getByText(/No se pudo confirmar el envío/).waitFor();assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false);assert.equal(await page.evaluate(()=>window.unitReads.length),0);
 }
 console.log('PASS incomplete/mismatched acknowledgements cannot confirm a route or silently fall back to a GET; newer custody is preserved.');

 await open('batch');await waitCount('publications',3);
 assert.deepEqual(await page.evaluate(()=>window.publications.map(x=>x.args.p_item.clientId)),['B01','B02','B03']);
 await resolvePublication(0);await waitCount('publications',4);
 assert.equal(await page.evaluate(()=>window.publications[3].args.p_item.clientId),'B04');
 for(let i=1;i<4;i++)await resolvePublication(i);
 await page.waitForFunction(()=>window.route.clientIds.size===4);
 assert.equal(await page.evaluate(()=>window.publications.length),4,'Removed, inactive, fulfilled and incomplete preparations stay excluded');
 assert.equal(await page.evaluate(()=>window.bulkReads),1);
 console.log('PASS maximum three concurrent sends; existing eligibility, amount, route and withdrawal checks preserved.');

 await open('batch');await waitCount('publications',3);
 await page.evaluate(()=>window.controls.setClients(rows=>rows.map(row=>row.id==='B04'?{...row,balance:0}:row)));
 await page.waitForFunction(()=>window.ledger.collectionRequirementByClient.get('B04').status==='fulfilled');
 for(let i=0;i<3;i++)await resolvePublication(i);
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
 await page.evaluate(()=>window.writes[0].resolve());await waitCount('publications',1);await resolvePublication();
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
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(await page.evaluate(()=>window.unitReads.length),0);
 console.log('PASS read-only and owner-change isolation; zero real cloud requests.');
}finally{await browser.close()}
