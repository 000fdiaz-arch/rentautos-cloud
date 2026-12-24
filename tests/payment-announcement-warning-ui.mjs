import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:4196';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4196', '--strictPort'], {
  windowsHide: true, stdio: 'pipe', env: { ...process.env, VITE_SUPABASE_URL: 'https://announcement-tests.invalid', VITE_SUPABASE_ANON_KEY: 'test' }
});
const report = (extra = {}) => ({ id: 'existing', client_id: 'active', published_at: 'older-publication',
  status: 'confirmed', method: 'bank', cash_amount: 0, bank_amount: 35.47,
  confirmed_cash_amount: 0, confirmed_bank_amount: 35.47, amount: 35.47,
  bank_confirmed_visually_at: '2026-12-15T16:04:29Z', bank_settled_payment_id: null,
  reported_at: '2026-12-15T16:03:45Z', snapshot: {}, ...extra });
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Vite timeout')), 20000);
    server.stdout.on('data', data => { if (data.toString().includes('4196')) { clearTimeout(timer); resolve(); } });
    server.on('error', reject);
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  for (const version of ['', '&legacy', '&version=v2']) {
    for (const method of ['bank', 'cash', 'mixed']) {
      await page.goto(`${base}/tests/fixtures/outside-route-cash.html?operator=delta1${version}`);
      await page.getByRole('button', { name: 'Trabajo (1)', exact: true }).waitFor();
      await page.locator(`.route-payment-declaration-button--${method}`).click();
      const form = page.getByRole('dialog');
      await form.getByLabel('Buscar unidad o cliente').fill('A10');
      await form.getByRole('button', { name: /A10/ }).click();
      if (method === 'mixed') {
        await form.getByLabel('Cuánto en efectivo ($)').fill('10');
        await form.getByLabel('Cuánto por transferencia ($)').fill('25');
      } else await form.getByLabel('Cuánto pagó ($)').fill('35');
      // The report arrives after the picker loaded, in a previous publication.
      await page.evaluate(existing => window.__declarationReports.push(existing), report());
      let waiting = page.waitForEvent('dialog');
      let clicking = form.getByRole('button', { name: 'Confirmar declaración', exact: true }).click();
      let warning = await waiting;
      assert.match(warning.message(), /A10 ya tiene un pago anunciado/);
      assert.match(warning.message(), /\$35\.47 · Confirmado en banco/);
      assert.match(warning.message(), /otro pago de \$35\.00/);
      await warning.dismiss(); await clicking;
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Confirmar declaración' && !b.disabled));
      assert.equal(await page.evaluate(() => window.__declarationRequests.length), 0);
      assert.equal(await page.evaluate(() => window.__outsideCalls ?? 0), 0, 'cancel creates no cash receipt');
      assert.ok(await form.isVisible(), 'cancel preserves the filled form');
      waiting = page.waitForEvent('dialog');
      clicking = form.getByRole('button', { name: 'Confirmar declaración', exact: true }).click();
      warning = await waiting; await warning.accept(); await clicking;
      await form.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.__declarationRequests.length), 1, 'accept saves exactly once');
    }
  }

  const context = await browser.newContext();
  const payments = await context.newPage();
  payments.on('pageerror', error => errors.push(error.message));
  let reports = [], notices = [], saves = 0, failCheck = false;
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === base) {
      if (url.pathname === '/payments-test') return route.fulfill({ contentType: 'text/html', body: `<div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/notified-persistence.tsx"></script>` });
      return route.continue();
    }
    if (url.pathname.endsWith('/route_payment_reports')) {
      if (failCheck && url.searchParams.has('client_id')) return route.fulfill({ status: 403, json: { message: 'No se pudieron verificar los avisos' } });
      return route.fulfill({ json: reports.filter(row => !url.searchParams.has('client_id') || row.client_id === url.searchParams.get('client_id').slice(3)) });
    }
    if (url.pathname.endsWith('/notified_payments_cloud')) {
      if (req.method() === 'POST') { const body = req.postDataJSON(); saves++; notices.push(body.data); return route.fulfill({ json: { id: body.id } }); }
      return route.fulfill({ json: notices.filter(row => !url.searchParams.has('data->>clientId') || row.clientId === url.searchParams.get('data->>clientId').slice(3)).map(data => ({ id: data.id, data })) });
    }
    return route.abort();
  });
  await payments.goto(base + '/payments-test');
  await payments.getByTestId('ready').getByText('true', { exact: true }).waitFor();
  await payments.getByLabel('Unidad', { exact: true }).fill('manual');
  await payments.getByLabel('Monto', { exact: true }).fill('35');
  const save = payments.getByRole('button', { name: 'Guardar aviso', exact: true });
  for (const confirmed of [true, false]) {
    reports = [report({ client_id: 'manual', status: confirmed ? 'confirmed' : 'review',
      bank_confirmed_visually_at: confirmed ? '2026-12-15T16:04:29Z' : null, confirmed_bank_amount: confirmed ? 35.47 : 0 })];
    const waiting = payments.waitForEvent('dialog'); const clicking = save.click(); const warning = await waiting;
    assert.match(warning.message(), /manual ya tiene un pago anunciado/);
    assert.match(warning.message(), confirmed ? /Confirmado en banco/ : /Pendiente de confirmar/);
    await warning.dismiss(); await clicking;
    assert.equal(saves, 0); assert.equal(await payments.getByLabel('Monto', { exact: true }).inputValue(), '35');
  }
  // Standalone notices count too, even when not on an active route.
  reports = []; notices = [{ id: 'standalone', clientId: 'manual', amount: 35.47, createdAt: new Date().toISOString() }];
  let waiting = payments.waitForEvent('dialog'); let clicking = save.click(); let warning = await waiting;
  assert.match(warning.message(), /\$35\.47/); await warning.accept(); await clicking;
  await payments.waitForFunction(() => document.querySelector('input').value === '');
  assert.equal(saves, 1);

  // Settled/cancelled reports and another client's notices must not warn.
  reports = [report({ client_id: 'failure', bank_settled_payment_id: 'receipt' }), report({ id: 'cancelled', client_id: 'failure', status: 'cancelled' })];
  await payments.getByLabel('Unidad', { exact: true }).fill('failure');
  await payments.getByLabel('Monto', { exact: true }).fill('12');
  let unexpected = 0; payments.on('dialog', async dialog => { unexpected++; await dialog.dismiss(); });
  await save.click();
  await payments.getByTestId('notice-failure').waitFor();
  assert.equal(saves, 2); assert.equal(unexpected, 0);
  failCheck = true;
  await payments.getByLabel('Unidad', { exact: true }).fill('manual');
  await payments.getByLabel('Monto', { exact: true }).fill('9');
  await save.click();
  await payments.getByRole('alert').getByText('No se pudieron verificar los avisos', { exact: true }).waitFor();
  assert.equal(saves, 2, 'a failed check cannot silently allow another notice');
  assert.deepEqual(errors, []);
  console.log('OK: all three route pages (bank/cash/mixed), fresh confirmed reports from earlier publications, cancel/accept, Payments pending and confirmed reports, standalone notices, settled/cancelled exclusion, failed-check safety.');
} finally { await browser?.close(); server.kill(); }
