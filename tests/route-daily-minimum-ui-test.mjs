import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const owner='11111111-1111-4111-8111-111111111111';
const pub='2026-12-22T15:00:00Z';
const item={clientId:'daily',unitId:'A01',clientName:'DIARIO',routeAssignment:'PTY',assignedDelta:'delta1',
  zone:'Centro',releaseAmount:10,pendingAmount:100,overdueBalance:100,rentAmount:30,daysLate:1,
  publishedAt:pub,routeStartedAt:pub,partialDecisionRentAmount:5,partialDecisionAt:'2026-12-22T18:00:00Z'};
const payment={id:'partial',clientId:'daily',clientUnit:'A01',createdAt:'2026-12-22T17:00:00Z',
  dateApplied:'2026-12-22',amountReceived:5,appliedToRent:5,paymentMethod:'Efectivo'};
const browser=await chromium.launch({headless:true});
try {
  for(const version of ['RouteSearchPage','RouteSearchLegacyPage','RouteSearchV2Page']){
    const contents=`import React from 'react';import {createRoot} from 'react-dom/client';
      import Page from './src/pages/${version}';import './src/styles.css';
      createRoot(document.getElementById('root')).render(<Page dataOwnerUserId='${owner}'
        currentUserId='${owner}' currentUserEmail='admin@example.test' isAdmin={true}
        clients={[]} payments={${JSON.stringify([payment])}} readOnly={false} canRemoveFromRoute={true}/>);`;
    const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,
      outdir:'virtual',format:'iife',jsx:'automatic',loader:{'.png':'dataurl','.svg':'dataurl'},
      define:{'import.meta.env':JSON.stringify({DEV:true,PROD:false,VITE_PERSISTENCE_MODE:'SUPABASE_ONLY',
        VITE_SUPABASE_URL:'https://route-tests.invalid',VITE_SUPABASE_ANON_KEY:'synthetic-test-key'})}});
    const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
    const page=await browser.newPage();await page.clock.install({time:new Date('2026-12-23T15:00:00Z')});
    let refreshed=false,reads=0;const errors=[],unexpectedWrites=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.pathname==='/test')return route.fulfill({contentType:'text/html',body:`<style>${css}</style><div id="root"></div><script>${js.replaceAll('</script','<\\/script')}</script>`});
      if(url.hostname!=='route-tests.invalid')return route.abort();
      if(url.pathname.endsWith('/rpc/refresh_daily_route_minimums')){refreshed=true;return route.fulfill({json:1});}
      if(url.pathname.endsWith('/rpc/cxc_v2_refresh_payment_observations'))return route.fulfill({status:204});
      if(request.method()!=='GET'){unexpectedWrites.push(url.pathname);return route.abort();}
      if(url.pathname.endsWith('/active_route_items_cloud')){
        assert.ok(refreshed,'Refresh the daily target before reading the route');reads++;
        return route.fulfill({json:[{client_id:'daily',data:{...item,releaseAmount:40},in_custody:false}]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('http://127.0.0.1:5174/test');
    await page.getByRole('button',{name:'Trabajo (1)',exact:true}).waitFor();
    const card=page.getByRole('article',{name:'A01 · DIARIO',exact:true});
    await card.getByText('$35.00',{exact:true}).waitFor();
    const freshRead=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/active_route_items_cloud'));
    await page.reload();await freshRead;await card.getByText('$35.00',{exact:true}).waitFor();
    assert.ok(reads>=2);assert.deepEqual(errors,[]);assert.deepEqual(unexpectedWrites,[]);
    console.log(`PASS ${version}: 10 + 30 new daily rent - 5 prior rent = 35 remaining, including reload.`);
    await page.close();
  }
}finally{await browser.close();}
