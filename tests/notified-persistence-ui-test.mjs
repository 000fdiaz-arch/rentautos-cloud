import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4199';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4199','--strictPort'],{
  windowsHide:true,stdio:'pipe',env:{...process.env,VITE_SUPABASE_URL:'https://notified-persistence.invalid',VITE_SUPABASE_ANON_KEY:'test'}
});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const notices=new Map();let reports=[];let failSave=false;let emptySave=false;
let holdRead=deferred(),holdRouteRead=deferred(),holdWrite=deferred();
let readStarted=deferred(),routeReadStarted=deferred(),writeStarted=deferred();
let browser;
try {
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Vite timeout')),20000);server.stdout.on('data',chunk=>{if(chunk.toString().includes('4199')){clearTimeout(timer);resolve();}});server.on('error',reject);});
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',error=>console.error('Browser error:',error.message));
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===base && url.pathname==='/notified-test')return route.fulfill({contentType:'text/html',body:`<div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/notified-persistence.tsx"></script>`});
    if(url.origin===base)return route.continue();
    if(url.pathname.endsWith('/notified_payments_cloud')){
      if(route.request().method()==='GET'){
        const snapshot=[...notices.values()].filter(data=>!url.searchParams.has("data->>clientId")||data.clientId===url.searchParams.get("data->>clientId").slice(3)).map(data=>({id:data.id,data}));
        if(holdRead){const gate=holdRead;holdRead=null;readStarted.resolve();await gate.promise;}
        return route.fulfill({json:snapshot});
      }
      if(route.request().method()==='POST'){
        const body=route.request().postDataJSON();
        if(holdWrite){const gate=holdWrite;holdWrite=null;writeStarted.resolve();await gate.promise;}
        if(failSave)return route.fulfill({status:403,json:{message:'Sin permiso de edición',code:'42501'}});
        if(emptySave)return route.fulfill({json:null});
        notices.set(body.id,body.data);return route.fulfill({json:{id:body.id}});
      }
    }
    if(url.pathname.endsWith('/rpc/report_route_payment_split')){
      const body=route.request().postDataJSON();
      reports.push({id:'route-report',user_id:body.p_user_id,client_id:body.p_client_id,published_at:body.p_published_at,
        snapshot:{clientId:body.p_client_id,unitId:'route'},amount:body.p_bank_amount,bank_amount:body.p_bank_amount,
        cash_amount:0,confirmed_bank_amount:0,status:'review',method:'bank',reported_at:'2026-12-09T15:00:00Z'});
      return route.fulfill({json:null});
    }
    if(url.pathname.endsWith('/route_payment_reports')){
      if(url.searchParams.get('select')?.startsWith('id,status,'))return route.fulfill({json:reports.filter(row=>row.client_id===url.searchParams.get('client_id')?.slice(3))});
      if(url.searchParams.has('client_id'))return route.fulfill({json:reports.at(-1)??null});
      const snapshot=structuredClone(reports);
      if(holdRouteRead){const gate=holdRouteRead;holdRouteRead=null;routeReadStarted.resolve();await gate.promise;}
      return route.fulfill({json:snapshot});
    }
    return route.abort();
  });
  const readGate=holdRead,routeGate=holdRouteRead,writeGate=holdWrite;
  await page.goto(base+'/notified-test');
  await Promise.race([Promise.all([readStarted.promise,routeReadStarted.promise]),new Promise((_,reject)=>setTimeout(()=>reject(Error('Initial notice/route reads did not start')),15000))]);
  await page.getByLabel('Unidad',{exact:true}).fill('manual');
  await page.getByLabel('Monto',{exact:true}).fill('35');
  await page.getByRole('button',{name:'Guardar aviso',exact:true}).click();
  // The fresh duplicate check must finish before writing. Production reserves
  // read capacity for route reports, so release the older background snapshot.
  assert.ok(await page.getByRole('button',{name:'Guardar aviso',exact:true}).isDisabled());
  readGate.resolve();
  await Promise.race([writeStarted.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Notice write did not start')),15000))]);
  assert.equal(await page.getByLabel('Unidad',{exact:true}).inputValue(),'manual','form not cleared before server acknowledgement');
  assert.ok(await page.getByRole('button',{name:'Guardar aviso',exact:true}).isDisabled());
  assert.equal(notices.size,0);
  writeGate.resolve();
  await page.getByTestId('notice-manual').waitFor();
  readGate.resolve();
  assert.equal(notices.size,1);
  await page.getByLabel('Unidad',{exact:true}).fill('route');
  await page.getByLabel('Monto',{exact:true}).fill('32.48');
  await page.getByRole('button',{name:'Guardar aviso',exact:true}).click();
  await page.getByTestId('routes').getByText('route:32.48',{exact:true}).waitFor();
  routeGate.resolve();
  await page.getByTestId('ready').getByText('true',{exact:true}).waitFor();
  assert.match(await page.getByTestId('routes').innerText(),/route:32.48/,'late initial snapshot cannot erase newly created route report');
  assert.equal(notices.size,1,'linked route report does not create a temporary duplicate notice');
  await page.reload();
  await page.getByTestId('notice-manual').waitFor();
  await page.getByTestId('routes').getByText('route:32.48',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Editar manual',exact:true}).click();
  await page.getByLabel('Monto editado').fill('40');failSave=true;
  await page.getByRole('button',{name:'Guardar edición',exact:true}).click();
  await page.getByRole('alert').getByText('Sin permiso de edición',{exact:true}).waitFor();
  assert.equal([...notices.values()][0].amount,35,'failed edit preserves durable record');
  assert.equal(await page.getByLabel('Monto editado').inputValue(),'40','failed edit remains available for retry');
  failSave=false;
  await page.getByRole('button',{name:'Guardar edición',exact:true}).click();
  await page.getByLabel('Monto editado').waitFor({state:'detached'});
  assert.equal([...notices.values()][0].amount,40);
  emptySave=true;
  await page.getByLabel('Unidad',{exact:true}).fill('failure');await page.getByLabel('Monto',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Guardar aviso',exact:true}).click();
  await page.getByRole('alert').getByText(/El aviso no quedó pendiente/).waitFor();
  assert.equal(await page.getByTestId('notice-failure').count(),0,'a server-consumed notice is never reported as saved');
  emptySave=false;
  reports.push({...reports[0],id:'remote',client_id:'remote',bank_amount:8});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.getByTestId('routes').getByText('remote:8',{exact:true}).waitFor();
  await page.reload();await page.getByTestId('notice-manual').getByText('manual:40',{exact:false}).waitFor();
  const local=await context.newPage();
  // Same-origin IndexedDB is hydrated before the local-only hook mounts.
  await local.goto(base+'/notified-test?local');
  await local.getByTestId('notice-manual').waitFor();
  await local.getByLabel('Unidad',{exact:true}).fill('failure');await local.getByLabel('Monto',{exact:true}).fill('12');
  await local.getByRole('button',{name:'Guardar aviso',exact:true}).click();
  await local.getByTestId('notice-failure').waitFor();
  await local.reload();await local.getByTestId('notice-failure').getByText('failure:12',{exact:false}).waitFor();
  console.log('OK: acknowledged cloud saves, late snapshot races, route persistence, no duplicate route notice, failed edit/retry, consumed notice rejection, focus refresh, IndexedDB/local-only reload.');
} finally {await browser?.close();server.kill();}
