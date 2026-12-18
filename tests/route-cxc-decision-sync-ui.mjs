import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Real pages, route calculations and CxC save acknowledgement; synthetic HTTP
// records and realtime transport. No production requests or financial writes.
const owner = '11111111-1111-4111-8111-111111111111';
const day = '2026-12-14', pub = day + 'T12:00:00Z', at = day + 'T13:00:00Z';
const originals = ['C34','B47'].map((unit,i) => ({ client_id: unit, in_custody: false,
  data: { clientId: unit, unitId: unit, clientName: 'Cliente ' + unit, publishedAt: pub, routeStartedAt: pub,
    releaseAmount: i ? 70 : 53, pendingAmount: 100, overdueBalance: 100, rentAmount: 35, daysLate: 2,
    routeAssignment: 'PTY', assignedDelta: 'delta1' } }));
const originalReports = originals.map((row,i) => ({ id: 'bank-' + row.client_id, user_id: owner, client_id: row.client_id, published_at: pub,
  snapshot: row.data, status: 'confirmed', method: 'bank', amount: i ? 35.47 : 36.34,
  cash_amount: 0, confirmed_cash_amount: 0, bank_amount: i ? 35.47 : 36.34, confirmed_bank_amount: i ? 35.47 : 36.34,
  bank_confirmed_visually_at: at, confirmed_at: at, reported_at: at, reported_by: 'delta', reporter_name: 'Delta 1' }));
const fixture = `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import Route from './src/pages/RouteSearchPage';import Legacy from './src/pages/RouteSearchLegacyPage';
import {saveRoutePaymentDecision} from './src/pages/receivablesV21/routePaymentReviewData';
import AppNavigation from './src/app/AppNavigation';import{useRouteMenuAlerts}from'./src/app/useRouteMenuAlerts';
import './src/styles.css';
window.saveDecision=async(unit,action='keep',remainingAmount=20)=>{
 const review={clientId:unit,unitId:unit,name:'Cliente',publishedAt:'${pub}',sourceKey:'source',routeVersion:'v1',
 confirmedAmount:36.34,lastConfirmedAt:'${at}',rentPaidToday:unit==='C34'?36:35,releaseAmount:unit==='C34'?53:70,
 remainingAmount:unit==='C34'?17:35,instructions:'',hasUnconfirmedPart:false};
 try{await saveRoutePaymentDecision('${owner}',review,{action,note:'',remainingAmount});return 'saved'}
 catch(e){return e.message}
};
function App(){const[mounted,setMounted]=useState(true),[payments,setPayments]=useState([]);window.unmountRoute=()=>setMounted(false);window.setPayments=setPayments;
return mounted?<Screen payments={payments}/>:<p>Unmounted</p>}
function Screen({payments}){const count=useRouteMenuAlerts('${owner}',true,payments);
const Page=location.search.includes('legacy')?Legacy:Route;
return <><AppNavigation page='route_search' canViewRouteSearch canViewLeads={false} canViewClients={false} canViewPayments={false}
 canViewReceivables={false} canViewIncidents={false} canViewControlUnits={false} canViewSettings={false} routeAlertCount={count}
 syncStatus='ok' syncErrorMessage='' lastSyncAt='' canSignOut={false} onPageChange={()=>{}} onSignOut={()=>{}}/>
 <main className='page'><Page isAdmin currentUserId='admin' dataOwnerUserId='${owner}' clients={[]} payments={payments}
 readOnly={false} canRemoveFromRoute/></main></>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, outdir: 'virtual', format: 'iife', jsx: 'automatic',
  loader: { '.svg': 'dataurl', '.png': 'dataurl' }, define: { 'import.meta.env': '{"DEV":false,"PROD":true}' },
  plugins: [{ name: 'isolated-realtime', setup(b) {
    b.onResolve({filter:/lib\/supabase$/},()=>({path:'client',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:process.cwd(),contents:`
      import {createClient} from '@supabase/supabase-js';
      export const supabaseUrl='https://route-sync.invalid';
      export const supabase=createClient(supabaseUrl,'synthetic',{auth:{persistSession:false,autoRefreshToken:false}});
      export const createEphemeralSupabaseClient=()=>supabase;
      export const isSupabaseConfigured=true;
      window.channels=[];window.emit=(table,payload={})=>{for(const c of window.channels)for(const h of c.handlers)if(h.table===table)h.fn(payload)};
      supabase.channel=()=>{const c={handlers:[],on(_type,filter,fn){this.handlers.push({...filter,fn});return this},
        subscribe(fn){this.status=fn;window.channels.push(this);queueMicrotask(()=>fn('SUBSCRIBED'));return this}};return c};
      supabase.removeChannel=async c=>{window.channels=window.channels.filter(x=>x!==c)};
    `}));
  }}] });
const js = built.outputFiles.find(f=>f.path.endsWith('.js')).text;
const css = built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const html = '<style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>';
const browser = await chromium.launch();
const findings = [];
try {
  for (const mode of ['', '?legacy']) {
    let rows = structuredClone(originals), reports = structuredClone(originalReports), reads = 0, fail = false, invalidAck = false, holdSave, readGate, businessDay = day;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const errors = [], writes = [], external = [];
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin==='http://route-sync.test')return route.fulfill({contentType:'text/html',body:html});
      if(url.hostname!=='route-sync.invalid'){external.push(req.url());return route.abort()}
      if(req.method()==='GET'){
        if(url.pathname.endsWith('/active_route_items_cloud')){
          reads++;const snapshot=structuredClone(rows);
          if(readGate){const gate=readGate;readGate=undefined;await gate.promise;}
          return route.fulfill({json:snapshot});
        }
        if(url.pathname.endsWith('/route_payment_reports')){
          let selected=url.searchParams.get('status')==='eq.review'?[]:reports;
          const filter=url.searchParams.get('or');
          if(filter){
            const cutoff=filter.match(/bank_confirmed_visually_at\.gte\.([^,)]+)/)?.[1];
            const expectedCutoff=rows.filter(r=>!r.data.removedAt).reduce((since,r)=>Date.parse(r.data.publishedAt)<Date.parse(since)?r.data.publishedAt:since,businessDay+'T00:00:00-05:00');
            assert.equal(cutoff,expectedCutoff,'Navigation retains settled transfers throughout active route publications');
            selected=selected.filter(r=>r.status==='review'||r.bank_confirmed_visually_at&&(!r.bank_settled_payment_id
              ||cutoff&&Date.parse(r.bank_confirmed_visually_at)>=Date.parse(cutoff)));
          }
          return route.fulfill({json:selected});
        }
        if(['/route_capture_events','/route_runs','/notified_payments_cloud','/user_profiles'].some(x=>url.pathname.endsWith(x)))return route.fulfill({json:[]});
      }
      assert.equal(url.pathname,'/rest/v1/rpc/resolve_cxc_v21_route_payment_review','Only the CxC decision RPC may write');
      const args=req.postDataJSON();writes.push(args);
      if(fail)return route.fulfill({status:409,json:{message:'La ruta cambió. Reintenta.'}});
      if(invalidAck)return route.fulfill({json:{action:args.p_action}});
      const row=rows.find(x=>x.client_id===args.p_client_id);
      row.data.partialDecisionRentAmount=row.client_id==='C34'?36:35;row.data.partialDecisionAt=at;
      if(args.p_action==='remove')row.data.removedAt=at;
      if(args.p_action==='edit')row.data.releaseAmount=row.data.partialDecisionRentAmount+args.p_remaining_amount;
      if(holdSave)await holdSave.promise;
      return route.fulfill({json:{action:args.p_action,clientId:args.p_client_id,publishedAt:args.p_published_at,savedAt:at}});
    });
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.clock.install({time:new Date(day+'T16:30:00Z')});
    await page.goto('http://route-sync.test/'+mode);
    const pending=n=>page.getByRole('button',{name:'Pagos por revisar ('+n+')',exact:true});
    const work=n=>page.getByRole('button',{name:'Trabajo ('+n+')',exact:true});
    const navBadge=page.locator('.app-nav-tabs .nav-tab[href="/ruta-en-calle"] .nav-tab-badge');
    const navCount=async n=>{if(n)await page.waitForFunction(n=>document.querySelector('.app-nav-tabs .nav-tab[href="/ruta-en-calle"] .nav-tab-badge')?.textContent.trim()===String(n),n);
      else await navBadge.waitFor({state:'detached'});};
    const card=unit=>page.locator('.route-collection-card').filter({has:page.getByRole('heading',{name:new RegExp('^'+unit)})});
    await pending(2).click();await navCount(2);assert.equal(await card('C34').count(),1);
    await page.waitForFunction(()=>document.querySelector('.route-refresh-label')?.textContent==='Actualizar');
    // A rejected or incomplete acknowledgement must not broadcast success.
    fail=true;let result=await page.evaluate(()=>window.saveDecision('C34'));
    assert.match(result,/Reintenta/);assert.equal(await pending(2).count(),1);fail=false;invalidAck=true;
    result=await page.evaluate(()=>window.saveDecision('C34'));assert.match(result,/confirmar el guardado/);invalidAck=false;
    let releaseSave;holdSave={promise:new Promise(resolve=>releaseSave=resolve)};
    const saving=page.evaluate(()=>window.saveDecision('C34'));
    while(writes.length<3)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(await pending(2).count(),1,'Do not change the route before acknowledgement');
    releaseSave();assert.equal(await saving,'saved');holdSave=undefined;
    await pending(1).waitFor();await navCount(1);await card('C34').waitFor({state:'detached'});
    await work(1).click();await card('C34').getByText('$17.00',{exact:true}).waitFor();
    assert.match(await card('C34').innerText(),/Debe pagar más/);
    // C34's reviewed transfer later receives its real allocation: $34 rent,
    // $2 collision and $0.34 savings. The amount changes, not the decision.
    const settledReceipt={id:'settled-c34',clientId:'C34',clientUnit:'C34',dateApplied:day,createdAt:day+'T14:00:00Z',
      paymentMethod:'ACH Xpress',amountReceived:36.34,appliedToRent:34,centavosAhorro:.34,
      otherChargesApplied:[{amount:2,label:'COLISION'}]};
    reports[0].bank_settled_payment_id=settledReceipt.id;reports[0].bank_settled_at=day+'T14:00:01Z';
    await page.evaluate(({payment,report})=>{window.setPayments([payment]);window.emit('route_payment_reports',{eventType:'UPDATE',new:report})},
      {payment:settledReceipt,report:reports[0]});
    await card('C34').getByText('$19.00',{exact:true}).waitFor();
    await page.waitForTimeout(250);await navCount(1);
    assert.equal(await pending(1).count(),1);assert.match(await card('C34').innerText(),/Debe pagar más/);
    // The receipt is still the same reviewed event after midnight and a fresh
    // mount. An unrelated new payment must continue to need a decision.
    businessDay='2026-12-15';
    await page.clock.setSystemTime(new Date(businessDay+'T16:30:00Z'));
    await page.reload();
    await page.evaluate(payment=>window.setPayments([payment]),settledReceipt);
    await pending(1).waitFor();await work(1).click();await navCount(1);
    await card('C34').waitFor();
    const newReceipt={...settledReceipt,id:'new-c34',createdAt:businessDay+'T15:00:00Z',dateApplied:businessDay,amountReceived:1,appliedToRent:1};
    await page.evaluate(payments=>window.setPayments(payments),[settledReceipt,newReceipt]);
    await pending(2).waitFor();await navCount(2);
    await page.evaluate(payment=>window.setPayments([payment]),settledReceipt);
    await pending(1).waitFor();await navCount(1);
    businessDay=day;await page.clock.setSystemTime(new Date(day+'T16:30:00Z'));
    await page.evaluate(()=>window.emit('route_payment_reports'));
    await work(1).waitFor();
    // Another same-origin tab saves through the real CxC client; storage catches
    // it even though no realtime frame is emitted to the viewer.
    const second=await context.newPage();await second.goto('http://route-sync.test/'+mode);
    await second.evaluate(payment=>window.setPayments([payment]),settledReceipt);
    await second.getByRole('button',{name:'Trabajo (1)',exact:true}).waitFor();
    assert.equal(await second.evaluate(()=>window.saveDecision('B47','remove')),'saved');
    await pending(0).waitFor();await navCount(0);assert.equal(await card('B47').count(),0);await second.close();
    // Remote decisions use the new realtime subscription.
    rows=structuredClone(originals);reports=structuredClone(originalReports);
    await page.evaluate(()=>window.setPayments([]));
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    await pending(2).waitFor();
    rows[1].data.partialDecisionRentAmount=35;rows[1].data.releaseAmount=55;
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    await pending(1).waitFor();await work(1).click();await card('B47').getByText('$20.00',{exact:true}).waitFor();
    // A decision arriving while an earlier snapshot is in flight must force
    // another read after that snapshot completes.
    let releaseRead;readGate={promise:new Promise(resolve=>releaseRead=resolve)};
    const beforeRace=reads;
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    while(reads===beforeRace)await new Promise(resolve=>setTimeout(resolve,10));
    rows[0].data.partialDecisionRentAmount=36;
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    releaseRead();await pending(0).waitFor();await work(2).waitFor();
    assert.ok(reads>=beforeRace+2,'A concurrent decision must get a fresh read');
    // Lost websocket events recover via the visible-tab timer.
    delete rows[0].data.partialDecisionRentAmount;
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    await pending(1).waitFor();
    rows[0].data.partialDecisionRentAmount=36;
    await page.clock.runFor(15_100);await pending(0).waitFor();await navCount(0);await work(2).waitFor();
    // Offline/hidden views do no periodic I/O; visibility/online catches up.
    await page.waitForFunction(()=>document.querySelector('.route-refresh-label')?.textContent==='Actualizar');
    const beforeHidden=reads;
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'))});
    rows[1].data.removedAt=at;await page.clock.runFor(45_100);assert.equal(reads,beforeHidden);
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'))});
    await work(1).waitFor();
    await page.waitForFunction(()=>document.querySelector('.route-refresh-label')?.textContent==='Actualizar');
    await page.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false}));
    const beforeOffline=reads;rows[0].data.removedAt=at;await page.clock.runFor(30_100);assert.equal(reads,beforeOffline);
    await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'))});
    await work(0).waitFor();
    // Cleanup prevents timers/events from loading a route that was left.
    await page.evaluate(()=>window.unmountRoute());await page.getByText('Unmounted',{exact:true}).waitFor();
    const afterUnmount=reads;await page.clock.runFor(30_100);
    await page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'));
    assert.equal(reads,afterUnmount);assert.equal(await page.evaluate(()=>window.channels.length),0);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    findings.push({page:mode?'embedded':'standalone',keep:true,edit:true,remove:true,acknowledgedOnly:true,settledReceiptAllocation:true,reviewedReceiptAfterMidnight:true,newPaymentAfterReview:true,navigationBadgeMatches:true,crossTab:true,realtime:true,concurrentReadCatchup:true,missedEventFallback:true,hiddenOfflinePaused:true,cleanup:true,reads});
    await context.close();
  }
  await fs.mkdir('artifacts',{recursive:true});
  await fs.writeFile('artifacts/route-cxc-decision-sync.json',JSON.stringify({passed:true,syntheticOnly:true,findings},null,2));
  console.log(JSON.stringify({passed:true,findings},null,2));
} finally { await browser.close(); }
