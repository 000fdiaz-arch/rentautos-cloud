import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
const contents = `import React from 'react';import{createRoot}from'react-dom/client';import Page from './src/pages/RouteSearchPage';import './src/styles.css';
createRoot(document.getElementById('root')).render(<Page dataOwnerUserId='owner' currentUserId='owner' currentUserEmail='test@example.test' isAdmin={true} clients={[]} payments={[]} readOnly={true} canRemoveFromRoute={false}/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false,
  outdir: 'virtual', format: 'iife', jsx: 'automatic', loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  define: { 'import.meta.env': '{"DEV":false,"PROD":true,"VITE_PERSISTENCE_MODE":"SUPABASE_ONLY"}' },
  plugins: [{ name: 'isolated-route-server', setup(b) {
    b.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'api', namespace: 'route-fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'route-fixture' }, () => ({ contents: `
      export const supabaseUrl='https://device-test.invalid',supabaseAnonKey='synthetic',isSupabaseConfigured=true;
      function query(kind,name,args){let single=false;const run=signal=>fetch('/device-read',{method:'POST',body:JSON.stringify({kind,name,args,single}),signal}).then(r=>r.json());
        let q=new Proxy({}, {get(_,key){if(key==='then')return(resolve,reject)=>run().then(resolve,reject);if(key==='abortSignal')return run;
          if(key==='maybeSingle'||key==='single')return()=>{single=true;return q};return()=>q}});return q}
      export const supabase={from:name=>query('table',name),rpc:(name,args)=>query('rpc',name,args),auth:{getSession:async()=>({data:{session:null},error:null})},
        channel(){const c={on(event,filter,callback){(window.routeSignals??=[]).push({table:filter.table,callback});return c},subscribe(){return c}};return c},removeChannel:async()=>{}};
      export const createEphemeralSupabaseClient=()=>null;
    ` }));
  } }] });
const js = built.outputFiles.find(file => file.path.endsWith('.js')).text, css = built.outputFiles.find(file => file.path.endsWith('.css')).text;
const html = '<style>' + css + '</style><div id="root"></div><script>' + js.replaceAll('</script', '<\\/script') + '</script>';
const state = { rows: [], reads: 0, errors: [], unexpected: [] }, browser = await chromium.launch(), contexts = [];
const open = async width => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'America/Panama' }); contexts.push(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000); page.on('pageerror', error => state.errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/route-device') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/device-read') {
      const { kind, name, single } = route.request().postDataJSON();
      let data = single ? null : [];
      if (name === 'active_route_items_cloud') { state.reads++; data = single ? state.rows[0] ?? null : state.rows; }
      if (kind === 'rpc') data = name === 'read_route_server_time' ? '2026-12-26T15:00:00Z' : 0;
      return route.fulfill({ json: { data, error: null } });
    }
    state.unexpected.push(url.href); return route.abort();
  });
  await page.goto('http://127.0.0.1:5174/route-device'); return page;
};
const drive = async (page, condition, label) => {
  for (let i = 0; i < 80; i++) { if (await condition()) return; await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.fail(label);
};
const card = page => page.getByRole('article', { name: 'B01 · Cliente B01', exact: true });
try {
  const observer = await open(390);
  await observer.getByRole('button', { name: 'Trabajo (0)', exact: true }).waitFor();
  const item = { clientId: 'B01', unitId: 'B01', clientName: 'Cliente B01', releaseAmount: 175, pendingAmount: 175, overdueBalance: 175,
    rentAmount: 100, daysLate: 1, routeAssignment: 'WC', assignedDelta: 'delta1', zone: 'Tocumen', comment: 'Visita de otro equipo',
    publishedAt: '2026-12-26T14:55:00Z', routeStartedAt: '2026-12-26T14:55:00Z', publishedBy: '33333333-3333-4333-8333-333333333333', publishedByName: 'José' };
  state.rows = [{ user_id: 'owner', client_id: 'B01', data: item, in_custody: false }];
  await observer.evaluate(row => { for (const signal of window.routeSignals ?? []) if (signal.table === 'active_route_items_cloud') signal.callback({ eventType: 'INSERT', new: row }); }, state.rows[0]);
  await card(observer).waitFor(); await card(observer).getByText('$175.00', { exact: true }).first().waitFor();
  const fresh = await open(1366); await card(fresh).waitFor();
  assert.ok((await card(fresh).innerText()).includes(item.comment));
  assert.ok((await card(fresh).innerText()).includes('WC'));
  await card(fresh).getByText('Datos del auto', { exact: true }).click();
  assert.ok((await card(fresh).innerText()).includes('José'));
  assert.equal(await card(fresh).count(), 1); await fresh.reload(); await card(fresh).waitFor();
  assert.equal(await card(fresh).count(), 1, 'Reload cannot duplicate a confirmed publication');
  state.rows[0].data = { ...item, releaseAmount: 210, pendingAmount: 210, overdueBalance: 210, zone: 'San Miguelito', comment: 'Ruta actualizada' };
  await observer.evaluate(() => window.dispatchEvent(new Event('online')));
  await drive(observer, async () => { const text = await card(observer).innerText(); return text.includes('$210.00') && text.includes('Ruta actualizada'); }, 'Reconnection did not synchronize the route from another device');
  await fresh.evaluate(() => window.dispatchEvent(new Event('focus')));
  await drive(fresh, async () => (await card(fresh).innerText()).includes('$210.00'), 'Returning to the route did not hydrate its latest amount');
  state.rows[0].data = { ...state.rows[0].data, removedAt: '2026-12-26T15:01:00Z', removedReason: 'manual' };
  await observer.clock.runFor(60_001);
  await drive(observer, async () => await card(observer).count() === 0, 'Periodic refresh did not synchronize a route withdrawal after a lost realtime event');
  assert.deepEqual(state.errors, []); assert.deepEqual(state.unexpected, []);
  console.log('PASS route: realtime publication, a fresh independent device, reload without duplication, updated amount on reconnect/focus and missed withdrawal recovered by periodic refresh');
} finally { for (const context of contexts) await context.close(); await browser.close(); }
