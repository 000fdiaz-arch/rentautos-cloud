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
 b.onResolve({filter:/ManagementActivityGuard$/},()=>({path:'activity-guard',namespace:'fixture'}));
 b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),loader:'tsx',contents:{
 'activity-guard': 'const activity={ensure:async()=>({owner:"owner",portfolio:"all",session:"test-session",generation:{all:0,scope:0}}),isProtected:()=>false,register:()=>{},generation:()=>({all:0,scope:0})};export const useManagementActivity=()=>activity;export const useReportManagementActivity=()=>{};',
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
 if(['save_cxc_v21_management_and_publish_route','save_cxc_v21_management_and_publish_routes'].includes(name))return{abortSignal(){return new Promise((resolve,reject)=>window.writes.push({rpc:name,args,reject,resolve:()=>{
 for(const c of args.p_changes)window.cloudManagement[c.id]=JSON.parse(JSON.stringify(c.data));
 const rows=(args.p_routes??[{item:args.p_item}]).map(p=>({client_id:p.item.clientId,data:{...p.item,publishedByName:'Servidor'},in_custody:false,custody_since:null,custody_changed_at:null}));
 resolve({data:args.p_routes?rows:rows[0],error:null});}}))}};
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
 assert.equal(await page.evaluate(()=>window.writes[0].rpc),'save_cxc_v21_management_and_publish_route');
 assert.equal(await page.evaluate(()=>window.publications.length),0,'No separate publication request');
 assert.equal(await page.evaluate(()=>window.route.clientIds.has('B01')),false,'Wait for transaction confirmation');
 await page.evaluate(()=>window.writes[0].resolve());await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.bulkReads),1);assert.equal(await page.evaluate(()=>window.publications.length),0);
 await open();
 await page.evaluate(()=>{for(const id of ['B01','B02']){window.ledger.onRouteTagChange(id,true);window.ledger.onRouteReleaseAmountChange(id,'100');window.ledger.onRouteAssignmentChange(id,'PTY');}});
 await waitCount('writes',1);
 assert.equal(await page.evaluate(()=>window.writes[0].rpc),'save_cxc_v21_management_and_publish_routes');
 assert.deepEqual(await page.evaluate(()=>window.writes[0].args.p_routes.map(r=>r.item.clientId).sort()),['B01','B02']);
 assert.equal(await page.evaluate(()=>window.route.clientIds.size),0);
 await page.evaluate(()=>window.writes[0].resolve());await page.waitForFunction(()=>window.route.clientIds.size===2);
 assert.equal(await page.evaluate(()=>window.publications.length),0);
 await open();await prepare();await page.evaluate(()=>window.writes[0].reject(Error('Failed to fetch')));
 await page.getByText('No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.route.clientIds.size),0,'Failed atomic save never confirms a route');
 await page.evaluate(()=>window.ledger.onPersistPendingChanges());await waitCount('writes',2);
 assert.equal(await page.evaluate(()=>window.writes[1].rpc),'save_cxc_v21_management_and_publish_route','Flush retains atomic publication intent');
 await page.evaluate(()=>window.writes[1].resolve());await page.waitForFunction(()=>window.route.clientIds.has('B01'));
 assert.equal(await page.evaluate(()=>window.publications.length),0);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS real persistence queue: single and batch saves publish atomically; no optimistic confirmation or separate send; flush after a failed save retains publication intent.');
}finally{await browser.close()}
