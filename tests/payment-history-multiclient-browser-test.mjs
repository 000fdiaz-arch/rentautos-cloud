import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {createClient} from '@supabase/supabase-js';
import {loadDotEnv} from '../scripts/migration-common.mjs';

// UI binding tests against real reads. Authenticated actor visibility and raw
// record equivalence are checked separately by the repeatable-read SQL matrix.
const reportPath='tmp/payment-history-multiclient/authenticated-results.json';
assert.ok(fs.existsSync(reportPath),'Run payment-history-multiclient-authenticated-test.mjs first');
const matrix=JSON.parse(fs.readFileSync(reportPath,'utf8')).rows[0].result;
assert.equal(matrix.passed,true);assert.ok(matrix.clientRefs?.length);
const clients=['A','B','C','D','T'].map(group=>matrix.clientRefs.find(client=>client.group===group));
assert.ok(clients.every(Boolean));
const env=loadDotEnv('.env');
const db=createClient(env.VITE_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const {data:owners,error:ownerError}=await db.from('payments_cloud').select('user_id').limit(1);
if(ownerError)throw new Error(ownerError.message);
const owner=owners[0].user_id;
const source=path.resolve(process.env.HISTORY_RELEASE_SOURCE??'.');
const fixture=path.resolve('tests/fixtures/payment-history-live.tsx');
if(path.join(source,'tests/fixtures/payment-history-live.tsx')!==fixture)fs.copyFileSync(fixture,path.join(source,'tests/fixtures/payment-history-live.tsx'));
const base='http://127.0.0.1:4194';
const server=spawn(process.execPath,[path.resolve('node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','4194','--strictPort'],{
  cwd:source,windowsHide:true,stdio:'pipe',env:{...process.env,VITE_SUPABASE_URL:'https://history-multiclient-proxy.invalid',VITE_SUPABASE_ANON_KEY:'test'}
});
let browser;
const results=[];
const errors=[];
try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Vite timeout')),20000);server.stdout.on('data',chunk=>{if(chunk.toString().includes('4194')){clearTimeout(timer);resolve();}});server.on('error',reject);});
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:960}});page.setDefaultTimeout(20000);
  page.on('pageerror',error=>errors.push(error.message));
  let finishAttention;
  const attention=new Promise(resolve=>{finishAttention=resolve;});
  await page.route('**/*',async route=>{
    try{
      const url=new URL(route.request().url());
      if(url.origin===base){
        if(url.pathname==='/history-multiclient')return route.fulfill({contentType:'text/html',body:`<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/payment-history-live.tsx"></script>`});
        return route.continue();
      }
      assert.equal(url.origin,'https://history-multiclient-proxy.invalid');
      if(url.pathname==='/rest/v1/daily_payment_attention_cloud'){
        assert.equal(route.request().method(),'GET');
        const {data,error}=await db.from('daily_payment_attention_cloud').select('work_date,payment_ids').eq('user_id',owner).maybeSingle();
        if(error)throw new Error(error.message);
        await route.fulfill({json:data});finishAttention();return;
      }
      assert.equal(route.request().method(),'POST','Only whitelisted read RPCs are permitted');
      const rpc=url.pathname.replace('/rest/v1/rpc/','');assert.ok(['read_payment_history_page','read_payment_history_summary'].includes(rpc));
      const args=route.request().postDataJSON();assert.equal(args.p_user_id,owner);
      if(rpc==='read_payment_history_page')assert.equal(args.p_limit,25);
      const {data,error}=await db.rpc(rpc,args);
      if(error)throw new Error(`${rpc}: ${error.code} ${error.message}`);
      await route.fulfill({json:data});
    }catch(error){
      errors.push(error.message);
      await route.fulfill({status:503,json:{message:'Read-only browser validation failed'}}).catch(()=>undefined);
    }
  });
  await page.goto(`${base}/history-multiclient?owner=${owner}&date=2026-12-01&clients=${encodeURIComponent(JSON.stringify(clients))}`);
  await attention;
  await page.getByText(/Mostrando 25 de \d+ pagos/).waitFor();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.history-delivery-chip strong')).every(node=>node.textContent!=='…'));
  const windows=[
    {name:'all_dates',from:'',to:''},
    {name:'today',from:'2026-12-01',to:'2026-12-01'},
    {name:'last_7_days',from:'2026-11-25',to:'2026-12-01'},
    {name:'future',from:'2027-12-02',to:'2028-01-01'}
  ];
  for(const client of clients){
    for(const window of windows){
      for(const state of ['all','pending','sent']){
        const responseReady=page.waitForResponse(response=>{
          const request=response.request();
          if(!request.url().endsWith('/rest/v1/rpc/read_payment_history_page'))return false;
          const args=request.postDataJSON();const q=args?.p_filters;
          return args.p_offset===0&&q?.clientId===client.id&&q.dateFrom===window.from&&q.dateTo===window.to&&q.delivery===state;
        });
        const started=performance.now();
        await page.locator('.history-client-select').selectOption(client.id);
        await page.getByTitle('Filtrar desde fecha',{exact:true}).fill(window.from);
        await page.getByTitle('Filtrar hasta fecha',{exact:true}).fill(window.to);
        await page.getByRole('combobox',{name:'Filtrar por estado de envío'}).selectOption(state);
        const response=await responseReady;assert.equal(response.status(),200);
        const data=await response.json();
        const receipts=data.payments.map(payment=>payment.receiptNumber);
        await page.waitForFunction(expected=>{
          if(document.querySelector('.history-refresh-icon--spinning'))return false;
          const actual=Array.from(document.querySelectorAll('#payment-panel-history tbody tr td:nth-child(4) strong')).map(node=>node.textContent);
          return JSON.stringify(actual)===JSON.stringify(expected);
        },receipts);
        assert.equal(await page.getByRole('alert').count(),0,'Valid filters must not show a history/summary error');
        if(data.total===0)await page.getByText('No hay recibos que coincidan con los filtros actuales.').waitFor();
        else await page.getByText(new RegExp(`Mostrando ${receipts.length} de ${data.total} pagos`)).waitFor();
        results.push({client:client.unit,window:window.name,state,total:data.total,rows:receipts.length,ms:Math.round(performance.now()-started),passed:true});
      }
    }
  }
  assert.deepEqual(errors,[]);
  const result={passed:true,readOnly:true,realDatabaseReads:true,clients:clients.map(client=>client.unit),dateWindows:windows.map(window=>window.name),
    states:['all','pending','sent'],checks:results.length,positiveChecks:results.filter(r=>r.total>0).length,
    emptyChecks:results.filter(r=>r.total===0).length,maxUiCaseMs:Math.max(...results.map(r=>r.ms)),browserErrors:errors,results};
  fs.writeFileSync('tmp/payment-history-multiclient/browser-results.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify({...result,results:undefined}));
}catch(error){
  fs.writeFileSync('tmp/payment-history-multiclient/browser-failure.json',JSON.stringify({passed:false,completed:results,errors,error:error.message},null,2));
  throw error;
}finally{await browser?.close();server.kill();}
