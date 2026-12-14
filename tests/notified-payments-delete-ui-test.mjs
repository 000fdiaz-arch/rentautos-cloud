import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:4198';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4198', '--strictPort'], {
  windowsHide: true, stdio: 'pipe'
});
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Vite timeout')), 20000);
    server.stdout.on('data', data => { if (data.toString().includes('4198')) { clearTimeout(timer); resolve(); } });
    server.on('error', reject);
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ timezoneId: 'America/Panama', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.route(`${base}/notified-test`, route => route.fulfill({ contentType: 'text/html', body: `<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/tests/fixtures/notified-payments.tsx"></script>` }));
  await page.addInitScript(() => {
    const notice = (id, extra = {}) => ({ id, clientId: id, amount: 35, createdAt: '2026-12-08T15:30:15-05:00', paymentMethod: 'bank', ...extra });
    localStorage.setItem('cobrapp.module2.notified.v1', JSON.stringify([
      notice('manual'), notice('portal', { source: 'client-portal' }), notice('failure'),
      notice('linked', { routeReportId: 'route-2' }),
      notice('confirmed', { routeReportId: 'route-confirmed', amount: 99 })
    ]));
  });
  const rows = () => page.locator('#payment-panel-notified tbody tr');
  const row = id => rows().filter({ hasText: `Cliente ${id}` });
  const operations = () => page.evaluate(() => window.operations);
  const clickConfirm = async (button, accept) => {
    page.once('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
    await button.click();
  };
  await page.goto(`${base}/notified-test`);
  await row('manual').waitFor();
  assert.equal(await rows().count(), 6, 'confirmed payments remain visible and linked notices are deduplicated');
  assert.match(await row('manual').locator('td').nth(3).innerText(), /2026.*03:30:15/);
  assert.equal(await row('confirmed').count(), 1, 'the current confirmed report replaces its stale pending copy');
  assert.equal(await row('confirmed').locator('td').nth(2).innerText(), '$35.00');
  assert.equal(await row('confirmed').locator('td').nth(4).innerText(), 'Confirmado en banco');
  assert.ok(await row('confirmed').getByRole('checkbox').isDisabled());
  assert.equal(await row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }).count(), 0);
  assert.equal(await row('confirmed').getByRole('button', { name: 'Editar', exact: true }).count(), 0);
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).check();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (5)', exact: true }).isEnabled());
  assert.ok(!(await row('confirmed').getByRole('checkbox').isChecked()), 'select all excludes confirmed reports');
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).uncheck();
  await clickConfirm(row('manual').getByRole('button', { name: 'Eliminar', exact: true }), false);
  assert.equal(await rows().count(), 6, 'dismissing individual confirmation preserves every notice');
  assert.deepEqual(await operations(), []);
  await clickConfirm(row('route').getByRole('button', { name: 'Eliminar', exact: true }), true);
  await row('route').waitFor({ state: 'detached' });
  assert.deepEqual(await operations(), ['route:route-1'], 'synthetic route notice is cancelled without trying to delete a nonexistent cloud notice');
  await row('manual').getByRole('checkbox').check();
  await row('portal').getByRole('checkbox').check();
  await clickConfirm(page.getByRole('button', { name: 'Eliminar seleccionados (2)', exact: true }), false);
  assert.equal(await rows().count(), 5);
  await clickConfirm(page.getByRole('button', { name: 'Eliminar seleccionados (2)', exact: true }), true);
  await row('manual').waitFor({ state: 'detached' });
  await row('portal').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 3, 'only selected notices deleted');
  await page.evaluate(() => { window.failNotice = 'failure'; });
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (2)', exact: true }), true);
  await page.getByText('failure: Fallo simulado al eliminar', { exact: true }).waitFor();
  await row('linked').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 2, 'failed deletion stays available for retry and confirmed reports remain');
  assert.deepEqual(await operations(), ['route:route-1', 'notice:manual', 'notice:portal', 'route:route-2']);
  await page.evaluate(() => { window.failNotice = undefined; });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await row('failure').locator('td').nth(3).evaluate(el => getComputedStyle(el, '::before').content), '"Fecha y hora"');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile controls fit the viewport');
  await row('failure').getByRole('checkbox').check();
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).uncheck();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (0)', exact: true }).isDisabled());
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (1)', exact: true }), true);
  await row('failure').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 1, 'bulk deletion preserves the confirmed bank report until settlement');
  assert.equal(await row('confirmed').locator('td').nth(4).innerText(), 'Confirmado en banco');
  assert.equal(await page.getByRole('button', { name: /Eliminar todos/ }).count(), 0);
  console.log('OK: confirmed bank reports stay visible and protected; stale linked copies deduplicated; individual, selected and all pending deletions; partial failure/retry; notification date and mobile layout.');
} finally {
  await browser?.close();
  server.kill();
}
