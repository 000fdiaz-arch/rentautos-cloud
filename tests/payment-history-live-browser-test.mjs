import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {createClient} from '@supabase/supabase-js';
import {loadDotEnv} from '../scripts/migration-common.mjs';

// Uses the exact release sources and real read RPCs. The private service key
// remains in Node; the browser receives only read results via a strict proxy.
const env=loadDotEnv('.env');
const source=path.resolve(process.env.HISTORY_RELEASE_SOURCE??'.');
assert.ok(fs.existsSync(path.join(source,'src/pages/payments/PaymentHistoryPanel.tsx')));
if(path.resolve('tests/fixtures/payment-history-live.tsx')!==path.join(source,'tests/fixtures/payment-history-live.tsx')) {
  fs.copyFileSync('tests/fixtures/payment-history-live.tsx',path.join(source,'tests/fixtures/payment-history-live.tsx'));
}
const db=createClient(env.VITE_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const {data:owners,error:ownerError}=await db.from('payments_cloud').select('user_id').limit(1);
if(ownerError)throw new Error(JSON.stringify({code:ownerError.code,message:ownerError.message}));
const owner=owners[0].user_id;
const {data:client,error:clientError}=await db.from('clients_cloud').select('id').eq('user_id',owner).eq('data->>unitId','D04').limit(1);
if(clientError)throw new Error(clientError.message);
assert.ok(client?.[0]?.id,'D04 filter regression needs the existing client');
const clientId=client[0].id;
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Panama',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const base='http://127.0.0.1:4195';
const server=spawn(process.execPath,[path.resolve('node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','4195','--strictPort'],{
  cwd:source,windowsHide:true,stdio:'pipe',env:{...process.env,VITE_SUPABASE_URL:'https://history-live-proxy.invalid',VITE_SUPABASE_ANON_KEY:'test'}
});
let browser;
try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Vite timeout')),20000);server.stdout.on('data',data=>{if(data.toString().includes('4195')){clearTimeout(timer);resolve();}});server.on('error',reject);});
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(30000);
  const requests=[];const errors=[];let firstPayment;let oldestPayment;let readyAttention;
  const attention=new Promise(resolve=>{readyAttention=resolve;});
  let resolveClientDate;
  const clientDateResult=new Promise(resolve=>{resolveClientDate=resolve;});
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    try {
    const url=new URL(route.request().url());
    if(url.origin===base){
      if(url.pathname==='/live-history')return route.fulfill({contentType:'text/html',body:`<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/payment-history-live.tsx"></script>`});
      return route.continue();
    }
    assert.equal(url.origin,'https://history-live-proxy.invalid');
    if(url.pathname==='/rest/v1/daily_payment_attention_cloud'){
      assert.equal(route.request().method(),'GET');
      const {data,error}=await db.from('daily_payment_attention_cloud').select('work_date,payment_ids').eq('user_id',owner).maybeSingle();
      if(error)throw new Error(JSON.stringify({code:error.code,message:error.message}));
      await route.fulfill({json:data});readyAttention();return;
    }
    assert.equal(route.request().method(),'POST','Live browser may only issue read RPCs');
    const rpc=url.pathname.replace('/rest/v1/rpc/','');
    assert.ok(['read_payment_history_page','read_payment_history_summary'].includes(rpc),'Unexpected live database action');
    const args=route.request().postDataJSON();assert.equal(args.p_user_id,owner);
    if(rpc==='read_payment_history_page')assert.equal(args.p_limit,25);
    const start=performance.now();const {data,error}=await db.rpc(rpc,args);
    if(error)throw new Error(JSON.stringify({rpc,code:error.code,message:error.message}));
    requests.push({rpc,offset:args.p_offset,rows:data.payments?.length,ms:Math.round(performance.now()-start),bytes:Buffer.byteLength(JSON.stringify(data))});
    if(data.payments?.length){
      if(!firstPayment)firstPayment=data.payments[0];
      if(args.p_filters.direction==='asc')oldestPayment=data.payments[0];
    }
    if(args.p_filters?.clientId===clientId&&args.p_filters.dateFrom===date&&args.p_filters.dateTo===date)resolveClientDate(data);
    return route.fulfill({json:data});
    } catch(error) {
      errors.push(error.message);
      console.error(JSON.stringify({proxyReadError:error.message}));
      await route.fulfill({status:503,json:{message:'Read-only validation proxy failed'}}).catch(()=>undefined);
    }
  });
  const start=performance.now();
  await page.goto(`${base}/live-history?owner=${owner}&date=${date}&clientId=${encodeURIComponent(clientId)}`);
  await page.getByText(/Mostrando 25 de \d+ pagos/).waitFor();
  const firstOpenMs=Math.round(performance.now()-start);
  await attention;
  await page.waitForTimeout(350);
  await page.getByText(/Mostrando 25 de \d+ pagos/).waitFor();
  await page.getByRole('button',{name:'Cargar 25 recibos más'}).click();
  await page.getByText(/Mostrando 50 de \d+ pagos/).waitFor();
  assert.equal(await page.locator('#payment-panel-history tbody tr').count(),50);
  await page.getByRole('searchbox',{name:'Buscar cliente o unidad'}).fill(firstPayment.clientUnit);
  await page.waitForFunction(()=>!document.querySelector('.history-refresh-icon--spinning')&&document.querySelectorAll('#payment-panel-history tbody tr').length>0);
  assert.ok(await page.locator('#payment-panel-history tbody').innerText());
  await page.getByRole('searchbox',{name:'Buscar cliente o unidad'}).fill('');
  await page.getByText(/Mostrando 25 de \d+ pagos/).waitFor();
  await page.setViewportSize({width:1280,height:900});
  await page.getByRole('button',{name:/^Fecha/}).click();
  await page.waitForFunction(()=>!document.querySelector('.history-refresh-icon--spinning')&&document.querySelectorAll('#payment-panel-history tbody tr').length===25);
  assert.ok(oldestPayment,'Ascending date query must reach old receipts');
  assert.ok(oldestPayment.dateApplied<firstPayment.dateApplied,'Old receipts remain reachable');
  await page.locator('.history-client-select').selectOption(clientId);
  await page.getByRole('button',{name:'Hoy',exact:true}).click();
  const combo=await Promise.race([clientDateResult,new Promise((_,reject)=>setTimeout(()=>reject(Error('Client + today did not complete')),15000))]);
  if(combo.total>0)await page.getByText(new RegExp(`Mostrando ${Math.min(25,combo.total)} de ${combo.total} pagos`)).waitFor();
  else await page.getByText('No hay recibos que coincidan con los filtros actuales.').waitFor();
  assert.equal(await page.getByRole('alert').count(),0,'Client + today must show rows or a true empty state, never a loading error');
  assert.deepEqual(errors,[]);
  assert.ok(requests.filter(r=>r.rpc==='read_payment_history_page').every(r=>r.rows<=25&&r.bytes<100000));
  const result={passed:true,realDatabaseReads:true,readOnly:true,firstOpenMs,uiRowsAfterMore:50,oldReceiptsReachable:true,clientAndTodayVerified:true,clientAndTodayTotal:combo.total,requests,browserErrors:errors};
  fs.writeFileSync('tmp/payment-history-release/live-browser-results.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}finally{await browser?.close();server.kill();}
