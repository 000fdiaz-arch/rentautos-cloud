import assert from 'node:assert/strict';import path from 'node:path';import {build} from 'esbuild';import {chromium} from 'playwright';
const actor='33333333-3333-4333-8333-333333333333';
const contents=`import React from'react';import{createRoot}from'react-dom/client';import Page from'./src/pages/ReceivablesV21Page';import{ManagementActivityGuard}from'./src/pages/receivablesV21/ManagementActivityGuard';import'./src/styles.css';
window.config={version:1,collectors:[{id:'jose',name:'José',userId:'${actor}',groups:['B','D'],emails:[]}]};
const clients=Array.from({length:9},(_,i)=>{const unitId='B'+String(i+1).padStart(2,'0');return{id:unitId,unitId,name:'Cliente '+unitId,status:'activo',frequency:'monthly',rentAmount:100,balance:0,advanceBalance:0,savings:0,otherCharges:[],installmentsAgreed:12,installmentsIssued:6,installmentsPaid:6,installmentsRemaining:6,createdAt:'2026-01-01T12:00:00Z'}});
createRoot(document.getElementById('root')).render(<div className='cxc-v21-production'><ManagementActivityGuard owner='owner' actor='${actor}' portfolio='jose'><Page dataOwnerUserId='owner' clients={clients} payments={[]} routePermissions={{currentUserId:'${actor}',isAdmin:false}} lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></ManagementActivityGuard></div>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{"PROD":true,"DEV":false}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'activity-fixture',setup(b){
 b.onResolve({filter:/(ReceivablesNavigationGate|RoutePaymentReviewGate)$/},()=>({path:'gate',namespace:'fixture'}));b.onResolve({filter:/managementActivityData$/},()=>({path:'activity',namespace:'fixture'}));b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));b.onResolve({filter:/useCollectorPortfolios$/},()=>({path:'portfolios',namespace:'fixture'}));b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),contents:p==='gate'?`export function ReceivablesNavigationGate({children}){return children}export const RoutePaymentReviewGate=ReceivablesNavigationGate;`:p==='portfolios'?`export function useCollectorPortfolios(){return{data:window.config,revision:1,status:'ready',mode:'cloud'}}`:p==='supabase'?`
 export const supabaseUrl='https://fixture.supabase.co',supabaseAnonKey='fixture',isSupabaseConfigured=true;export const createEphemeralSupabaseClient=()=>null;
 export const supabase={channel(){const c={on(event,filter,callback){(window.fixtureSignals??=[]).push({table:filter.table,callback});return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};`:p==='activity'?`
 export const OTHER_MANAGEMENT='Hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios para limpiar.';
 async function call(kind,body){const r=await fetch('/fixture/'+kind,{method:'POST',body:JSON.stringify(body)}),v=await r.json();if(!r.ok)throw v;return v}
 export const updateManagementActivity=(owner,portfolio,session,active,generation)=>call('activity',{owner,portfolio,session,active,generation});
 export const saveProtectedManagement=(session,previous,next)=>call('save',{session,previous,next});export const saveProtectedContact=()=>{throw Error('Unexpected daily-contact save')};`:p==='data'?`
 export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};export async function loadControlUnits(){return []}export const loadCloudStreetManagement=()=>fetch('/fixture/records').then(r=>r.json());export async function loadCloudDailyContactAttempts(){return []}export async function loadCloudActiveRouteItems(){return []}export async function loadCloudCollectionClosures(){return {}}export async function loadCloudLatestPaymentsForReceivableTargets(){return []}export async function syncCloudStreetManagementDelta(){throw Error('Unguarded management save')}`:`
 export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
 export function getCloudClient(){return{rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:null,error:{code:'PGRST202',message:'Legacy fixture'},status:404})}};
 if(name==='read_payment_history_page')return{abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}};
 if(name==='clear_cxc_v21_portfolio_management_protected')return fetch('/fixture/clear',{method:'POST',body:JSON.stringify(args)}).then(async r=>{const v=await r.json();return r.ok?{data:v,error:null}:{data:null,error:v}});
 throw Error('Unexpected RPC '+name)},from(table){throw Error('Unexpected table '+table)}}}` }));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text,html='<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>';
const browser=await chromium.launch(),contexts=[],pages=[],errors=[],external=[],sessions=new Map();let generation={all:0,scope:0},heldSave=null,clearCalls=0,blockedCalls=0;
const date='2026-12-18',stamp=date+'T12:00:00Z';let records=Object.fromEntries(Array.from({length:9},(_,i)=>['B'+String(i+1).padStart(2,'0'),{status:'contacted',updatedAt:stamp,comment:'',dailyContactAttemptsByDate:{[date]:{morning:{result:'contacted',updatedAt:stamp}}}}]));
const signal=async table=>{for(const page of pages)await page.evaluate(table=>{for(const s of window.fixtureSignals??[])if(s.table===table)s.callback({eventType:'UPDATE',new:{client_id:'B07',data:window.latestRecord}})},table)};
const broadcastRecord=async()=>{for(const p of pages)await p.evaluate(record=>window.latestRecord=record,records.B07);await signal('street_management_items_cloud');};
const poll=async predicate=>{const deadline=Date.now()+10000;while(!predicate()){assert.ok(Date.now()<deadline,'Timed out waiting for activity');await new Promise(r=>setTimeout(r,20));}};
try{
 for(const width of [1366,390]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Panama'});contexts.push(context);const page=await context.newPage();pages.push(page);page.setDefaultTimeout(10000);await page.clock.install({time:new Date(date+'T18:00:00Z')});page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.pathname==='/activity-test')return route.fulfill({contentType:'text/html',body:html});
   if(url.pathname==='/fixture/records')return route.fulfill({json:records});
   if(!url.pathname.startsWith('/fixture/')){external.push(url.href);return route.abort()}
   const p=route.request().postDataJSON();if(url.pathname==='/fixture/activity'){
    if(p.active===true&&JSON.stringify(p.generation)!==JSON.stringify(generation))return route.fulfill({status:409,json:{code:'40001',message:'La gestión se reinició en otro equipo. Tus cambios permanecen en esta pantalla; no se han sobrescrito.'}});
    if(p.active!==null)sessions.set(p.session,{active:p.active});return route.fulfill({json:{generation,blocked:[...sessions].some(([id,row])=>id!==p.session&&row.active),expiresAt:p.active?new Date(Date.now()+120000).toISOString():null}});
   }
   if(url.pathname==='/fixture/save'){heldSave={route,p};return;}
   if(url.pathname==='/fixture/clear'){
    clearCalls++;if([...sessions].some(([id,row])=>id!==p.p_session_id&&row.active)){blockedCalls++;return route.fulfill({status:409,json:{code:'55P03',message:'No puedes limpiar: hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios.'}})}
    assert.equal(p.p_expected.B07.supportNote,records.B07.supportNote,'The clear uses the fresh confirmed note');generation={...generation,scope:generation.scope+1};records=Object.fromEntries(Object.entries(records).map(([id,row])=>[id,{supportNote:row.supportNote,status:'unassigned',updatedAt:date+'T19:00:00Z'}]));return route.fulfill({json:{date,scope:'jose',revision:1,records}});
   }
   throw Error('Unexpected fixture operation');
  });await page.goto('http://127.0.0.1:5174/activity-test');try{await page.locator('.ar-clear-management:not(:disabled)').waitFor()}catch(e){console.log({errors,text:(await page.locator('body').innerText()).slice(0,6000)});throw e}
 }
 const [computer,phone]=pages;
 // Open the confirmation before the other device starts, to cover stale buttons.
 await phone.getByRole('button',{name:'Limpiar gestión',exact:true}).click();const modal=phone.getByRole('dialog',{name:'Limpiar gestión',exact:true});await modal.getByRole('textbox').fill('LIMPIAR GESTION');
 for(let n=2;n<=7;n++){try{await computer.getByRole('button',{name:'Siguiente',exact:true}).click();await computer.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,'B'+String(n).padStart(2,'0'));}catch(e){console.log({n,errors,body:(await computer.locator('body').innerText()).slice(-6500)});throw e}}
 await computer.getByText('Registrar contacto opcional',{exact:true}).click();const note=computer.getByRole('textbox',{name:'Notas de B07',exact:true});await note.fill('Nota que debe quedar protegida');await computer.locator('.ar-essential-client-name').click();await computer.clock.runFor(800);await poll(()=>heldSave);
 await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).click();await phone.getByText(/No puedes limpiar: hay una gestión en curso/).waitFor();assert.equal(blockedCalls,1);assert.equal(records.B07.supportNote,undefined);assert.equal(await note.inputValue(),'Nota que debe quedar protegida');
 await signal('cxc_v21_management_activity_cloud');await phone.getByText('Hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios para limpiar.',{exact:true}).first().waitFor();assert(await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).isDisabled());
 await heldSave.route.fulfill({status:503,json:{code:'offline',message:'Conexión interrumpida'}});heldSave=null;await computer.getByRole('button',{name:'Reintentar guardado',exact:true}).first().waitFor();assert(await phone.locator('.ar-clear-management').isDisabled());
 await computer.getByRole('button',{name:'Reintentar guardado',exact:true}).first().click();await poll(()=>heldSave);records={...heldSave.p.next};await heldSave.route.fulfill({json:{saved:true}});heldSave=null;
 await computer.waitForFunction(()=>!document.querySelector('.ar-unit-attention'));await broadcastRecord();assert.equal(await note.inputValue(),'Nota que debe quedar protegida');
 await computer.getByText('Registrar contacto opcional',{exact:true}).click();await computer.clock.runFor(1400);await poll(()=>[...sessions.values()].every(v=>!v.active));await signal('cxc_v21_management_activity_cloud');await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).waitFor();
 await phone.waitForFunction(()=>!document.querySelector('.ar-clear-management')?.disabled);await modal.getByRole('button',{name:'Limpiar gestion',exact:true}).click();await modal.waitFor({state:'detached'});assert.equal(clearCalls,2);assert.equal(records.B07.supportNote,'Nota que debe quedar protegida');
 await phone.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==='B01');assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS real desktop/mobile pages: active typing, pending/failed save and open form block clear; already-open confirmation rejected server-side; button updates live; after confirmed save/form close clear unlocks, preserves the note and returns to B01. No real requests.');
}finally{for(const context of contexts)await context.close();await browser.close();}
