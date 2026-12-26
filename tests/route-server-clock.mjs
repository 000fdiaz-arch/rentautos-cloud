import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const base=Date.parse('2026-12-26T18:40:00Z');
const source=`import React from 'react';import{createRoot}from'react-dom/client';import{useRouteClock}from'./src/pages/useRouteClock';
import Card from './src/pages/RouteCollectionCard';
const noop=()=>{};window.reqs=[];const item={clientId:'t10',unitId:'T10',clientName:'Cliente prueba',publishedAt:'2026-12-26T18:37:48Z',routeStartedAt:'2026-12-26T14:29:07Z',releaseAmount:67,overdueBalance:67,pendingAmount:99,rentAmount:32,daysLate:3,routeAssignment:'PTY'};
function App(){const{elapsedNow}=useRouteClock();window.now=elapsedNow;return <Card item={item} view='work' elapsedNow={elapsedNow} balance={67} paidRent={0} travelFundBalance={0} routeOptions={[]} zoneOptions={[]} bankNotices={[]} zone='' comment='' onZone={noop} onComment={noop} onEditAmount={noop} onRegister={noop} onReceipt={noop} onCustody={noop} onRemove={noop} onKeep={noop} onReturnReport={noop} onConfirmBank={noop} onSaveZone={noop} onSaveComment={noop} onRoute={noop} onAssignedDelta={noop} onCreateRoute={noop} onInactive={noop}/>}createRoot(document.getElementById('root')).render(<App/>);`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',outdir:'virtual',jsx:'automatic',define:{'import.meta.env':'{"DEV":false,"PROD":true}'},plugins:[{name:'server-clock',setup(b){
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({loader:'js',contents:`export const supabase={rpc(name){if(name!=='read_route_server_time')throw Error('Unexpected request');window.reqs.push(name);return{abortSignal(){return window.failClock?Promise.reject(Error('Failed to fetch')):Promise.resolve({data:new Date(${base}+performance.now()).toISOString(),error:null})}}}};` }));
}}]});
const code=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
const browser=await chromium.launch();
try {
 const pages=[];
 for(const skew of[-3*60_000,5*60_000]){
  const page=await browser.newPage();await page.clock.install({time:new Date(base+skew)});await page.clock.pauseAt(new Date(base+skew+100));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div><script>'+code.replaceAll('</script','<\\/script')+'</script>'}));
  await page.goto('https://clock.test');await page.waitForFunction(()=>Number.isFinite(window.now));pages.push(page);
 }
 const duration=p=>p.locator('.route-collection-time-duration strong').innerText();
 assert.deepEqual(await Promise.all(pages.map(duration)),['2 min','2 min']);
 for(const page of pages)await page.clock.runFor(60_000);
 assert.deepEqual(await Promise.all(pages.map(duration)),['3 min','3 min']);
 await pages[0].clock.setSystemTime(new Date('2030-01-01T00:00:00Z'));
 await pages[0].clock.runFor(1000);
 assert.equal(await duration(pages[0]),'3 min','Changing the wall clock cannot change route time');
 await pages[1].evaluate(()=>window.failClock=true);await pages[1].clock.runFor(60_000);
 assert.equal(await duration(pages[1]),'4 min','A temporary clock outage keeps the monotonic server anchor');
 assert.ok((await pages[0].evaluate(()=>window.reqs.length))>=2);
 console.log('PASS real cards and server clock: devices eight minutes apart agree, wall-clock changes are ignored, refresh and temporary outage preserve route time.');
}finally{await browser.close()}
