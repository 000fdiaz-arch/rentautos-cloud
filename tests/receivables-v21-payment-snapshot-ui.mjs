import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Reuse the established period/commitment scenario, with 470 units and the new
// snapshot endpoint. Latency is controlled, not a claim about the public site.
let contents = fs.readFileSync('tests/receivables-v21-period-management.mjs','utf8').match(/const contents=`([\s\S]*?)`;/)[1];
contents = contents.replace('window.historyRequests=[];', `
clients.push({...base,id:'review',unitId:'C05',otherCharges:[{label:'Cargo',amount:100,createdAt:'2026-01-01'}]});
configs.review={amount:20,cycle:'weekly'};
window.sourcePayments.push({id:'unclassified',clientId:'review',dateApplied:'2026-12-09',amountReceived:25,appliedToRent:20,paymentMethod:'Efectivo'});
for(let i=0;i<462;i++)clients.push({...base,id:'extra-'+i,unitId:'E'+(100+i),balance:100});
window.started=performance.now();window.historyRequests=[];`);
const built = await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',
  define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'snapshot-fixture',setup(b){
    b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));
    b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),contents:p==='data'?`
      export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
      export async function loadControlUnits(){return []}export async function loadCloudStreetManagement(){return {}}
      export async function loadCloudActiveRouteItems(){return []}export async function loadCloudDailyContactAttempts(){return []}
      export async function loadCloudCollectionClosures(){return {}}export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
      export async function syncCloudStreetManagementDelta(){window.financialWrites.push('management');throw Error('Forbidden write')}
    `:`
      export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
      export function getCloudClient(){return{rpc(name,args){
        if(name!=='read_cxc_v21_payment_snapshot')throw Error('Unexpected RPC '+name);
        return{abortSignal(signal){window.historyRequests.push({name,args});return new Promise(resolve=>window.held.push(()=>{
          const payments=window.sourcePayments.filter(p=>(p.dateApplied>=args.p_date_from&&p.dateApplied<=args.p_today)||args.p_commitments.some(r=>r.clientId===p.clientId&&p.dateApplied>=r.from&&p.dateApplied<=r.to));
          resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,total:payments.length,payments},error:null,status:200});
        }))}}},from(table){window.financialWrites.push(table);throw Error('Forbidden request '+table)}}}
    `}));
  }}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text, css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:'America/Panama'});page.setDefaultTimeout(10000);
  await page.clock.install({time:new Date('2026-12-09T18:15:00Z')});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).pathname==='/snapshot-test'?r.fulfill({contentType:'text/html',body:`<style>${css}</style><div id="root"></div><script>${js.replaceAll('</script','<\\/script')}</script>`}):r.abort());
  await page.goto('http://127.0.0.1:5174/snapshot-test');
  await page.waitForFunction(()=>window.historyRequests.length===1);
  assert.equal(await page.getByRole('button',{name:'Sin marcar Contactado: comprobando compromisos',exact:true}).isDisabled(),true);
  // Focus storms do not cancel or duplicate the initial request.
  await page.evaluate(()=>{for(let i=0;i<20;i++)window.dispatchEvent(new Event('focus'));});
  assert.equal(await page.evaluate(()=>window.historyRequests.length),1);
  const requests=await page.evaluate(()=>window.historyRequests);
  assert.equal(requests[0].args.p_date_from,'2026-12-07');
  assert.equal(requests[0].args.p_commitments.length,2);
  await page.evaluate(()=>{window.held.splice(0).forEach(f=>f());});
  await page.getByRole('button',{name:'Sin marcar Contactado: 465',exact:true}).waitFor();
  const elapsed=await page.evaluate(()=>Math.round(performance.now()-window.started));
  assert(elapsed<1000,`470-unit fixture took ${elapsed}ms`);
  await page.getByText('Pagos por revisar: C05.',{exact:false}).waitFor();
  assert.deepEqual(await page.locator('.ar-contact-counter > strong').allTextContents(),['465','465','465','465','0','0','0']);
  assert.deepEqual(await page.evaluate(()=>window.financialWrites),[]);
  assert.deepEqual(errors,[]);
  const report={passed:true,scope:'controlled local browser; no production latency claim',units:470,requests:1,allCountersReadyMs:elapsed,unclassifiedPaymentIsolated:true,financialWrites:0};
  fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/cxc-payment-snapshot-local-performance.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
} finally {await browser.close();}
