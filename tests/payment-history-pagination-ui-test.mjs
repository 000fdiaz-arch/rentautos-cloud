import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const base='http://127.0.0.1:4197';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4197','--strictPort'],{
  windowsHide:true,stdio:'pipe',env:{...process.env,VITE_SUPABASE_URL:'https://payment-history-pagination.invalid',VITE_SUPABASE_ANON_KEY:'test'}
});
const payment=n=>({id:`old-${n}`,receiptNumber:`REC-${n}`,clientId:'client-old',clientName:'Cliente antiguo',clientUnit:'B02',dateApplied:'2025-01-01',createdAt:'2025-01-01T12:00:00Z',paymentMethod:'ACH Express',amountReceived:28.46,appliedToRent:28,centavosAhorro:0.46,installmentsDeducted:1,balanceBefore:56,balanceAfter:28,savingsBefore:0,savingsAfter:0.46,installmentsPaidAfter:1,installmentsRemainingAfter:1,rentAmount:28,frequency:'daily',receiptDeliveryStatus:'pending'});
let browser;
try {
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Vite timeout')),20000);server.stdout.on('data',chunk=>{if(chunk.toString().includes('4197')){clearTimeout(timer);resolve();}});server.on('error',reject);});
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addInitScript(()=>{
    Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/140 Safari/537.36'});
    Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
    Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{}});
  });
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const requests=[];let failPage=false;let failSummary=false;
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===base && ['/history-test','/income-load-test'].includes(url.pathname))return route.fulfill({contentType:'text/html',body:`<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/${url.pathname==='/income-load-test'?'daily-income':'payment-history-pagination'}.tsx"></script>`});
    if(url.origin===base)return route.continue();
    if(url.pathname==='/rest/v1/rpc/read_payment_history_summary')return failSummary
      ? route.fulfill({status:500,json:{message:'synthetic summary failure'}})
      : route.fulfill({json:{pending:1301,sent:0,noCentsTotal:2,noCentsCalled:1,groups:['A','B']}});
    if(url.pathname==='/rest/v1/rpc/read_payment_history_page'){
      const body=route.request().postDataJSON();requests.push(body);
      assert.equal(body.p_limit,25);assert.equal(route.request().method(),'POST');
      if(failPage)return route.fulfill({status:500,json:{message:'synthetic read failure'}});
      const query=body.p_filters.search;
      if(query==='lento')await new Promise(resolve=>setTimeout(resolve,800));
      const foreign=body.p_user_id.endsWith('3');
      const rows=query ? [payment(query==='lento'?888:1301)] : Array.from({length:25},(_,i)=>payment(body.p_offset+i+1));
      if(foreign)rows[0]={...payment(3000),clientName:'Otra cuenta'};
      return route.fulfill({json:{payments:rows,total:query?1:1301}});
    }
    if(url.pathname==='/rest/v1/rpc/read_daily_payment_attention')return route.fulfill({json:{workDate:'2026-12-01',paymentIds:[]}});
    if(url.pathname==='/rest/v1/daily_payment_attention_cloud')return route.fulfill({json:[]});
    if(url.pathname==='/rest/v1/payments_cloud'){
      assert.equal(route.request().method(),'GET');
      assert.equal(url.searchParams.get('id'),'eq.old-5000','Interrupted share reads one receipt by ID');
      return route.fulfill({json:{data:payment(5000)}});
    }
    if(url.pathname.startsWith('/rest/'))throw Error(`Unexpected database request: ${route.request().method()} ${url.pathname}`);
    return route.abort();
  });
  const rows=()=>page.locator('#payment-panel-history tbody tr');
  await page.goto(base+'/history-test');
  await page.getByText('Mostrando 25 de 1301 pagos').waitFor();
  assert.equal(await rows().count(),25);
  assert.equal(await page.evaluate(()=>window.__savedPayments),undefined,'Opening history must not persist any payments');
  assert.equal(requests.length,1,'Opening must make one page request, never download the full history');
  assert.equal(await page.locator('.history-partial-banner').count(),0,'Paged history is complete through search, not a recent-only warning');
  await page.getByRole('button',{name:'Cargar 25 recibos más'}).click();
  await page.getByText('Mostrando 50 de 1301 pagos').waitFor();
  assert.equal(requests.at(-1).p_offset,25);
  assert.equal(await rows().count(),50);
  // Mobile search is hidden on desktop; use mobile viewport to exercise it.
  await page.setViewportSize({width:390,height:844});
  const search=page.getByRole('searchbox',{name:'Buscar cliente o unidad'});
  await search.fill('antiguo');await page.getByText('Mostrando 1 de 1 pagos').waitFor();
  assert.equal(requests.at(-1).p_offset,0,'Filter resets pagination');
  await page.getByTitle('Vista previa del recibo').click();
  assert.deepEqual(await page.evaluate(()=>window.__preview),payment(1301),'Old receipt preview retains all original amounts');
  await page.getByTitle('Eliminar pago',{exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__deleted),payment(1301),'Deletion receives the original old receipt, absent from the recent cache');
  await page.getByRole('button',{name:'Compartir el recibo REC-1301'}).click();
  await page.waitForFunction(()=>window.__savedPayments?.some(p=>p.id==='old-1301'&&p.receiptDeliveryStatus==='sent'));
  const saved=await page.evaluate(()=>window.__savedPayments);
  assert.equal(saved.length,2,'Sharing an old receipt must retain the unrelated core cache');
  assert.equal(saved[0].id,'recent-cache-only');
  assert.deepEqual(saved[1],{...payment(1301),receiptDeliveryStatus:'sent'},'Only selected receipt delivery metadata changes');
  await page.getByText('Mostrando 1 de 1 pagos').waitFor();
  await search.fill('lento');await page.waitForTimeout(300);await search.fill('actual');
  await page.getByText('Mostrando 1 de 1 pagos').waitFor();await page.waitForTimeout(900);
  assert.equal(await rows().count(),1);
  assert.ok((await rows().innerText()).includes('REC-1301'),'Slow obsolete response must not replace current filter');
  failPage=true;await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'No se pudo cargar el historial'}).waitFor();
  assert.equal(await rows().count(),0,'Read failures never masquerade as a successful partial history');
  failPage=false;await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await page.getByText('Mostrando 1 de 1 pagos').waitFor();
  await page.getByRole('button',{name:'Cambiar cuenta'}).click();
  await page.getByText('Otra cuenta',{exact:true}).waitFor();
  assert.equal(await rows().count(),1,'Owner switch must discard previous owner rows');
  failSummary=true;
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'No se pudo cargar el resumen de pagos'}).waitFor();
  await page.getByText('Mostrando 1 de 1 pagos').waitFor();
  assert.equal(await rows().count(),1,'Summary failure must not discard the payment table');
  failSummary=false;
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await page.locator('.history-delivery-chip').filter({hasText:'Por enviar'}).getByText('1301',{exact:true}).waitFor();
  assert.equal(await page.getByRole('alert').filter({hasText:'No se pudo cargar el resumen de pagos'}).count(),0,'Refresh must recover the failed summary and clear its error');
  await page.getByText('Mostrando 1 de 1 pagos').waitFor();
  await page.getByRole('button',{name:'Alternar historial'}).click();
  const closedRequests=requests.length;await page.waitForTimeout(300);
  assert.equal(requests.length,closedRequests,'Closed history does not fetch pages');
  await page.evaluate(()=>localStorage.setItem('rentautos.payment-history-share-intent.v1',JSON.stringify({paymentId:'old-5000',receiptNumber:'REC-5000',createdAt:Date.now()})));
  await page.reload();
  await page.waitForFunction(()=>window.__savedPayments?.some(p=>p.id==='old-5000'&&p.receiptDeliveryStatus==='sent'));
  assert.deepEqual((await page.evaluate(()=>window.__savedPayments)).map(p=>p.id),['recent-cache-only','old-5000'],'Interrupted sharing recovers old receipt without loading all history');
  await page.goto(base+'/income-load-test?partial-history');
  await page.locator('.income-day-actions input[type=date]').fill('2026-09-02');
  const incomeBefore=await page.evaluate(async()=>JSON.stringify(await (await import('/src/storage/coreStorage.ts')).loadPaymentsFromIndexedDb()));
  const deliveries=page.locator('.income-team-deliver-all');
  assert.ok(await deliveries.count()>0);
  for(const button of await deliveries.all())assert.equal(await button.isDisabled(),true,'Income still requires the full history before delivery');
  await page.getByRole('button',{name:'Cargar historial para los totales'}).click();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.income-team-deliver-all')).every(button=>!button.disabled));
  for(const button of await deliveries.all())assert.equal(await button.isEnabled(),true);
  assert.equal(await page.evaluate(async()=>JSON.stringify(await (await import('/src/storage/coreStorage.ts')).loadPaymentsFromIndexedDb())),incomeBefore,'Loading income totals never changes payments');
  console.log('PASS history UI: 25-row pages, incremental load, old receipt search/share preserving core state, request cancellation, error/retry, owner isolation; no full-history reads or financial writes.');
} finally {await browser?.close();server.kill();}
