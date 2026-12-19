import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Reuse the portfolio fixture; every read and write stays in fixture memory.
const fixture = fs.readFileSync('tests/receivables-v21-shift-traversal.mjs', 'utf8');
const contents = fixture.match(/const contents=`([\s\S]*?)`;/)[1]
  .replace("function App(){const[version", "function App(){const[actor,setActor]=useState({isAdmin:true,currentUserId:'admin'}),[version")
  .replace("routePermissions={{isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'}}", 'routePermissions={actor}')
  .replace('window.fixture={remount:', 'window.fixture={setActor,remount:')
  .replace('window.contactRows=[];', `
    for (const id of ['A11', 'A101']) window.records[id].dailyContactAttemptsByDate[date] = {};
    window.contactRows=[];`);
const built = await build({
  stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false,
  outdir: 'virtual', format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  plugins: [{ name: 'memory-morning-adapters', setup(b) {
    b.onResolve({ filter: /cloudData$/ }, () => ({ path: 'data', namespace: 'fixture' }));
    b.onResolve({ filter: /cloudClient$/ }, () => ({ path: 'client', namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: p }) => ({ resolveDir: process.cwd(), contents: p === 'data' ? `
      export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};
      export async function loadControlUnits(){return window.fleet ?? []}
      export async function loadCloudStreetManagement(){return window.records}
      export async function loadCloudActiveRouteItems(){return []}
      export async function loadCloudCollectionClosures(){return {}}
      export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
      export async function loadCloudDailyContactAttempts(owner,date){return window.contactRows.filter(r=>r.userId===owner&&r.contactDate===date)}
      export function syncCloudStreetManagementDelta(owner,before,value){return new Promise((resolve,reject)=>window.managementRequests.push({value,resolve,reject}))}
      export function saveCloudDailyContactAttempt(owner,clientId,date,shift,result){return new Promise((resolve,reject)=>window.contactRequests.push({row:{userId:owner,clientId,contactDate:date,shift,result,updatedAt:new Date().toISOString()},resolve,reject}))}
    ` : `
      export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged} from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
      export function getCloudClient(){return {rpc(name,args){if(name!=='read_cxc_v21_payment_snapshot')throw Error('Unexpected RPC '+name);
        return {abortSignal(){return Promise.resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,total:window.sourcePayments.length,payments:window.sourcePayments},error:null,status:200})}}},
        from(table){throw Error('Unexpected database request '+table)}}}
    ` }));
  } }]
});
const js = built.outputFiles.find(f => f.path.endsWith('.js')).text;
const css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
const browser = await chromium.launch();
try {
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'America/Panama' });
    page.setDefaultTimeout(10000);
    await page.clock.install({ time: new Date('2026-12-17T23:30:00Z') });
    const errors = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).pathname === '/morning-pending') return route.fulfill({ contentType: 'text/html', body:
        '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll('</script', '<\\/script') + '</script>' });
      external.push(route.request().url()); return route.abort();
    });
    const waitUnit = id => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id, id);
    const morning = page.getByRole('button', { name: /^Contacto por la mañana:/ });
    const nav = page.getByRole('navigation', { name: 'Navegación de unidades' });
    const next = nav.getByRole('button', { name: 'Siguiente', exact: true });
    const count = n => page.waitForFunction(n => document.querySelector('.ar-contact-counter > strong')?.textContent === String(n), n);
    const check = id => page.getByRole('checkbox', { name: `Mañana: contactado con ${id}`, exact: true });
    const respond = (index, ok = true) => page.evaluate(({ index, ok }) => {
      const request = window.contactRequests[index];
      if (!ok) return request.reject(Error('Fixture save failed'));
      const r = request.row;
      window.contactRows = [...window.contactRows.filter(old => !(old.clientId === r.clientId && old.shift === r.shift)), r];
      request.resolve(r);
    }, { index, ok });
    let saves = 0;
    const save = async id => { await check(id).click(); await page.waitForFunction(n => window.contactRequests.length === n, ++saves); return saves - 1; };

    await page.goto('http://127.0.0.1:5174/morning-pending');
    await count(3); await waitUnit('A09');
    assert.equal(await nav.locator('strong').innerText(), 'Unidad 1 de 3');
    assert.equal(await page.getByText('Pendientes de Mañana', { exact: true }).count(), 1);
    // Ver todas still includes Contactado, paid units and operational reviews.
    await page.getByRole('button', { name: 'Ver todas', exact: true }).click(); await waitUnit('A01');
    assert.equal(await nav.locator('strong').innerText(), 'Unidad 1 de 102');
    const search = page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true });
    await search.fill('A06'); await search.press('Enter'); await waitUnit('A06');
    assert.equal(await page.getByRole('combobox', { name: 'Gestión de A06', exact: true }).inputValue(), 'contacted');
    await morning.click(); await waitUnit('A09');
    assert.equal(await search.inputValue(), '');
    for (const id of ['A09', 'A11', 'A101']) {
      await waitUnit(id);
      assert.equal(await check(id).isChecked(), false);
      if (id !== 'A101') await next.click();
    }
    assert.equal(await next.isDisabled(), true);
    await nav.getByRole('button', { name: 'Anterior', exact: true }).click(); await waitUnit('A11');
    await nav.getByRole('button', { name: 'Anterior', exact: true }).click(); await waitUnit('A09');
    // An optimistic or failed save must not remove a case from the queue.
    let index = await save('A09'); await count(3); await waitUnit('A09');
    await respond(index, false); await page.locator('.ar-daily-contact-save-state.is-error').waitFor();
    await count(3); await waitUnit('A09');
    index = await save('A09'); await respond(index); await count(2); await waitUnit('A11');
    assert.equal(await nav.locator('strong').innerText(), 'Unidad 1 de 2');
    // A payment removes a case when its balance is confirmed covered.
    await page.evaluate(() => window.fixture.pay('A11', 100, 0)); await count(1); await waitUnit('A101');
    index = await save('A101'); await respond(index); await count(0);
    await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();
    assert.equal(await page.locator('.ar-essential-unit').count(), 0);
    await page.evaluate(() => window.fixture.remount());
    await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();
    await morning.click(); await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Ver toda la cartera', exact: true }).click(); await waitUnit('A01');
    assert.equal(await nav.locator('strong').innerText(), 'Unidad 1 de 102');
    await page.getByRole('button', { name: 'José · B, D', exact: true }).click();
    await morning.click(); await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();

    // Production regression: clientless units must remain in the first round
    // until their operational checks have actually been saved.
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await page.evaluate(() => {
      window.fleet = ['E43', 'C21', 'A30'].map(unit_id => ({
        unit_id, fleet_id: 'fleet-id-' + unit_id, user_id: 'fixture-owner', operational_status: 'libre'
      }));
      window.records = {
        'fleet-c21': { status: 'unassigned', comment: '', updatedAt: '2026-12-17T15:00:00Z',
          operationalReviewedAt: '2026-12-17T15:00:00Z',
          operationalReviewChecks: { unitId: 'C21', status: 'libre', gpsReviewed: false, billingGroupAbsent: false } },
        'fleet-e43': { status: 'contacted', comment: '', updatedAt: '2026-12-17T15:00:00Z',
          supportNote: 'Pendiente agregar.',
          dailyContactAttemptsByDate: { '2026-12-17': { morning: { result: 'contacted' } } } }
      };
      window.fixture.setRows([]);
      window.fixture.setRecords(window.records);
      window.fixture.remount();
    });
    await morning.click(); await count(3); await waitUnit('A30');
    assert.equal(await nav.locator('strong').innerText(), 'Unidad 1 de 3');
    const operationalSave = async (id, label) => {
      const before = await page.evaluate(() => window.managementRequests.length);
      await page.getByRole('checkbox', { name: `${label} de ${id}`, exact: true }).check();
      await page.clock.runFor(1000);
      await page.waitForFunction(before => window.managementRequests.length > before, before);
      return before;
    };
    const confirmReview = (index, ok = true) => page.evaluate(({ index, ok }) => {
      const request = window.managementRequests[index];
      if (!ok) return request.reject(Error('Fixture operational save failed'));
      window.records = request.value;
      request.resolve();
    }, { index, ok });
    for (const [index, id] of ['A30', 'C21', 'E43'].entries()) {
      await waitUnit(id);
      let request = await operationalSave(id, 'GPS revisado');
      await count(3 - index); await waitUnit(id);
      await confirmReview(request); await count(3 - index); await waitUnit(id);
      request = await operationalSave(id, 'Sin grupo de facturación');
      await count(3 - index); await waitUnit(id);
      if (id === 'A30') {
        await confirmReview(request, false);
        await page.getByRole('button', { name: 'Reintentar guardado', exact: true }).waitFor();
        await count(3); await waitUnit('A30');
        const before = await page.evaluate(() => window.managementRequests.length);
        await page.getByRole('button', { name: 'Reintentar guardado', exact: true }).click();
        await page.clock.runFor(1000);
        await page.waitForFunction(before => window.managementRequests.length > before, before);
        request = before;
      }
      await confirmReview(request); await count(2 - index);
    }
    await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();
    await page.evaluate(() => { window.fixture.setRecords(window.records); window.fixture.remount(); });
    await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();

    await page.evaluate(() => {
      window.records = {};
      window.fixture.setRecords(window.records);
      window.fixture.setActor({ isAdmin: false, currentUserId: 'c7aa8241-3de1-44e0-a2f7-533e672d3f19' });
    });
    await waitUnit('A30'); await count(2); // Ambar owns A/C; E43 belongs to another portfolio.
    assert.equal(await next.isDisabled(), true);
    await search.fill('C21'); await search.press('Enter'); await waitUnit('A30');
    assert.equal(await page.getByRole('checkbox', { name: 'GPS revisado de C21', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Ver todas', exact: true }).click();
    await waitUnit('A30'); assert.equal(await morning.getAttribute('aria-pressed'), 'true');
    // A saved position later in the portfolio cannot skip earlier unfinished units.
    await page.evaluate(() => {
      for (const [key, value] of Object.entries(localStorage)) {
        if (!key.includes(':selection:') || !key.includes('ambar')) continue;
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(value), rowId: 'fleet-c21' }));
      }
      window.fixture.remount();
    });
    await waitUnit('A30'); assert.equal(await next.isDisabled(), true);
    for (const id of ['A30', 'C21']) {
      let request = await operationalSave(id, 'GPS revisado');
      assert.equal(await next.isDisabled(), true);
      await confirmReview(request); await waitUnit(id); assert.equal(await next.isDisabled(), true);
      request = await operationalSave(id, 'Sin grupo de facturación');
      await waitUnit(id); assert.equal(await next.isDisabled(), true);
      await confirmReview(request);
    }
    await page.getByText('No hay pendientes de Mañana', { exact: true }).waitFor();

    // All three contact rounds enforce the selected shift, even when an earlier
    // shift already has a saved check. Attempts to search ahead stay blocked.
    await page.evaluate(() => {
      window.records = {};
      window.fleet = [];
      window.fixture.setRecords(window.records);
      window.fixture.setRows(['A01', 'A02'].map(unitId => ({
        id: unitId, unitId, name: 'Cliente ' + unitId, status: 'activo', frequency: 'monthly', rentAmount: 100,
        balance: 100, advanceBalance: 0, savings: 0, otherCharges: [], installmentsAgreed: 12,
        installmentsIssued: 6, installmentsPaid: 5, installmentsRemaining: 7, createdAt: '2026-01-01T12:00:00Z'
      })));
      window.fixture.remount();
    });
    await waitUnit('A01'); await count(2);
    for (const [shift, label] of [['morning', 'Mañana'], ['afternoon', 'Tarde'], ['night', 'Noche']]) {
      if (shift !== 'morning') await page.getByRole('button', { name: new RegExp('^Contacto por la ' + label.toLowerCase() + ':') }).click();
      for (const id of ['A01', 'A02']) {
        await waitUnit(id); assert.equal(await next.isDisabled(), true);
        await search.fill(id === 'A01' ? 'A02' : 'A01'); await search.press('Enter'); await waitUnit(id);
        await page.getByRole('checkbox', { name: `${label}: contactado con ${id}`, exact: true }).click();
        await page.waitForFunction(n => window.contactRequests.length === n, ++saves);
        await waitUnit(id); assert.equal(await next.isDisabled(), true);
        await respond(saves - 1);
      }
      await page.getByText(`No hay pendientes de ${label}`, { exact: true }).waitFor();
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    await page.close();
    console.log(`PASS ${width}px: Mañana shows only unchecked due cases, resets search, preserves save/error confirmation, advances once, reflects payments, supports empty/reload and full portfolio, and isolates portfolios.`);
    console.log(`PASS ${width}px: A30, C21 and E43 without clients appear in the first round; legacy Contactado/checks cannot hide them; partial, pending and failed saves keep them visible; confirmed complete reviews advance once and survive reload.`);
    console.log(`PASS ${width}px: collectors cannot use Next, searches, filters or saved positions to skip an earlier operational review; morning, afternoon and night require their own confirmed check in order.`);
  }
} finally { await browser.close(); }
