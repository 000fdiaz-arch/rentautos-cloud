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
      notice('manual', { amount: 35.19 }), notice('portal', { source: 'client-portal', amount: 20.01 }), notice('failure'),
      notice('linked', { routeReportId: 'route-2' }),
      notice('confirmed', { routeReportId: 'route-confirmed', amount: 99 })
    ]));
  });
  const rows = () => page.locator('#payment-panel-notified tbody tr');
  const row = id => rows().filter({ hasText: `Cliente ${id}` });
  const operations = () => page.evaluate(() => window.operations);
  const summary = page.getByRole('status', { name: 'Resumen del filtro', exact: true });
  const assertSummary = async (count, total) => {
    assert.equal(await summary.locator('.notified-summary-count').innerText(), String(count));
    assert.equal(await summary.locator('.notified-summary-total').innerText(), total);
  };
  const clickConfirm = async (button, accept) => {
    page.once('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
    await button.click();
  };
  await page.goto(`${base}/notified-test`);
  await row('manual').waitFor();
  assert.equal(await rows().count(), 6, 'confirmed payments remain visible and linked notices are deduplicated');
  await assertSummary(6, '$195.20');
  assert.match(await row('manual').locator('td').nth(3).innerText(), /2026.*03:30:15/);
  assert.equal(await row('confirmed').count(), 1, 'the current confirmed report replaces its stale pending copy');
  assert.equal(await row('confirmed').locator('td').nth(2).innerText(), '$35.00');
  assert.match(await row('confirmed').locator('td').nth(4).innerText(), /Confirmado en banco/);
  for (const [id, delta] of [['route', 1], ['linked', 2], ['confirmed', 3]]) {
    assert.equal(await row(id).getByText(`Declarado por Delta ${delta}`, { exact: true }).count(), 1);
  }
  assert.equal(await row('manual').getByText(/Declarado por Delta/).count(), 0, 'manual notices are not attributed to an assigned Delta');
  assert.equal(await row('route').locator('td').nth(5).innerText(), 'PTY', 'the team remains visible separately');
  assert.ok(await row('confirmed').getByRole('checkbox').isDisabled());
  assert.ok(await row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }).isEnabled());
  assert.equal(await row('confirmed').getByRole('button', { name: 'Editar', exact: true }).count(), 0);
  const deltaFilter = page.getByRole('combobox', { name: 'Declarado por Delta', exact: true });
  for (const [delta, id] of [['delta1', 'route'], ['delta2', 'linked'], ['delta3', 'confirmed']]) {
    await deltaFilter.selectOption(delta);
    assert.equal(await rows().count(), 1, 'each Delta shows only its declarations, including linked and confirmed notices');
    assert.equal(await row(id).count(), 1);
    assert.equal(await row('manual').count(), 0, 'notices without a declaring Delta are excluded');
    await assertSummary(1, '$35.00');
  }
  await deltaFilter.selectOption({ label: 'Sin Delta' });
  assert.equal(await rows().count(), 3, 'Sin Delta includes manual, portal and other unattributed notices');
  await assertSummary(3, '$90.20');
  for (const id of ['manual', 'portal', 'failure']) assert.equal(await row(id).count(), 1);
  for (const id of ['route', 'linked', 'confirmed']) assert.equal(await row(id).count(), 0, 'Delta declarations and their stale linked copies are excluded');
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).check();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (3)', exact: true }).isEnabled());
  await deltaFilter.selectOption('delta1');
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (0)', exact: true }).isDisabled());
  await deltaFilter.selectOption('none');
  await page.getByRole('checkbox', { name: 'Solo registros hasta 12:00 PM' }).check();
  assert.equal(await rows().count(), 0);
  await assertSummary(0, '$0.00');
  await page.getByText('No hay pagos notificados sin Delta con los filtros actuales.', { exact: true }).waitFor();
  await page.getByRole('checkbox', { name: 'Solo registros hasta 12:00 PM' }).uncheck();
  assert.equal(await rows().count(), 3);
  await assertSummary(3, '$90.20');
  await deltaFilter.selectOption('delta3');
  await page.getByRole('checkbox', { name: 'Solo registros hasta 12:00 PM' }).check();
  assert.equal(await row('confirmed').count(), 1, 'the Delta and noon filters compose');
  await assertSummary(1, '$35.00');
  await deltaFilter.selectOption('delta1');
  assert.equal(await rows().count(), 0);
  await page.getByText('No hay pagos notificados para este Delta con los filtros actuales.', { exact: true }).waitFor();
  await page.getByRole('checkbox', { name: 'Solo registros hasta 12:00 PM' }).uncheck();
  await row('route').getByRole('checkbox').check();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (1)', exact: true }).isEnabled());
  await deltaFilter.selectOption('delta2');
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (0)', exact: true }).isDisabled(), 'switching Delta clears selection');
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (1)', exact: true }), false);
  assert.equal(await row('linked').count(), 1);
  assert.deepEqual(await operations(), []);
  await deltaFilter.selectOption('all');
  assert.equal(await rows().count(), 6, 'Todos restores notices from every origin');
  await assertSummary(6, '$195.20');
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).check();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (5)', exact: true }).isEnabled());
  assert.ok(!(await row('confirmed').getByRole('checkbox').isChecked()), 'select all excludes confirmed reports');
  await assertSummary(6, '$195.20');
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).uncheck();
  await clickConfirm(row('manual').getByRole('button', { name: 'Eliminar', exact: true }), false);
  assert.equal(await rows().count(), 6, 'dismissing individual confirmation preserves every notice');
  assert.deepEqual(await operations(), []);
  await deltaFilter.selectOption('delta1');
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (1)', exact: true }), true);
  await row('route').waitFor({ state: 'detached' });
  await deltaFilter.selectOption('all');
  assert.equal(await rows().count(), 5, 'bulk deletion only removes pending notices visible in the selected Delta');
  await assertSummary(5, '$160.20');
  assert.deepEqual(await operations(), ['route:route-1'], 'synthetic route notice is cancelled without trying to delete a nonexistent cloud notice');
  await deltaFilter.selectOption('none');
  await row('manual').getByRole('checkbox').check();
  await row('portal').getByRole('checkbox').check();
  await clickConfirm(page.getByRole('button', { name: 'Eliminar seleccionados (2)', exact: true }), false);
  assert.equal(await rows().count(), 3, 'dismissing deletion preserves every visible Sin Delta notice');
  await clickConfirm(page.getByRole('button', { name: 'Eliminar seleccionados (2)', exact: true }), true);
  await row('manual').waitFor({ state: 'detached' });
  await row('portal').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 1, 'deletion in Sin Delta preserves the other unattributed notice');
  await assertSummary(1, '$35.00');
  await deltaFilter.selectOption('all');
  assert.equal(await rows().count(), 3, 'only selected notices deleted');
  await page.evaluate(() => { window.failNotice = 'failure'; });
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (2)', exact: true }), true);
  await page.getByText('failure: Fallo simulado al eliminar', { exact: true }).waitFor();
  await row('linked').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 2, 'failed deletion stays available for retry and confirmed reports remain');
  await assertSummary(2, '$70.00');
  assert.deepEqual(await operations(), ['route:route-1', 'notice:manual', 'notice:portal', 'route:route-2']);
  await page.evaluate(() => { window.failNotice = undefined; });
  await page.setViewportSize({ width: 390, height: 844 });
  const filterBounds = await deltaFilter.boundingBox();
  assert.ok(filterBounds.x >= 0 && filterBounds.x + filterBounds.width <= 390, 'the Delta filter fits on mobile');
  await deltaFilter.selectOption('none');
  assert.equal(await rows().count(), 1, 'Sin Delta also filters on mobile');
  assert.equal(await row('failure').count(), 1);
  await assertSummary(1, '$35.00');
  for (const value of [summary.locator('.notified-summary-count'), summary.locator('.notified-summary-total')]) {
    const bounds = await value.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'both summary values fit on mobile');
  }
  await deltaFilter.selectOption('delta3');
  assert.equal(await rows().count(), 1, 'the filter works on mobile');
  await deltaFilter.selectOption('all');
  const cardBounds = await row('confirmed').boundingBox();
  for (const control of [row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }), row('confirmed').getByText('Declarado por Delta 3', { exact: true })]) {
    const bounds = await control.boundingBox();
    assert.ok(bounds.x >= cardBounds.x && bounds.x + bounds.width <= cardBounds.x + cardBounds.width,
      'the delete button and declaring Delta label fit inside the mobile card');
  }
  assert.equal(await row('failure').locator('td').nth(3).evaluate(el => getComputedStyle(el, '::before').content), '"Fecha y hora"');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile controls fit the viewport');
  await row('failure').getByRole('checkbox').check();
  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).uncheck();
  assert.ok(await page.getByRole('button', { name: 'Eliminar seleccionados (0)', exact: true }).isDisabled());
  await clickConfirm(page.getByRole('button', { name: 'Eliminar todos los pendientes (1)', exact: true }), true);
  await row('failure').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 1, 'bulk deletion preserves the confirmed bank report until settlement');
  assert.match(await row('confirmed').locator('td').nth(4).innerText(), /Confirmado en banco/);
  assert.equal(await page.getByRole('button', { name: /Eliminar todos/ }).count(), 0);
  await clickConfirm(row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }), false);
  assert.equal(await rows().count(), 1, 'dismissing the confirmation preserves the confirmed notice');
  await page.evaluate(() => { window.failRoute = 'route-confirmed'; });
  let confirmation;
  page.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.accept(); });
  await row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }).click();
  await page.getByText('confirmed: El aviso ya tiene un pago aplicado o recibo vinculado.', { exact: true }).waitFor();
  assert.match(confirmation, /aviso confirmado en Ruta.*pago aplicado ni recibo vinculado/);
  assert.equal(await rows().count(), 1, 'a server rejection keeps the confirmed notice available');
  await page.evaluate(() => { window.failRoute = undefined; });
  await clickConfirm(row('confirmed').getByRole('button', { name: 'Eliminar', exact: true }), true);
  await row('confirmed').waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 0);
  await assertSummary(0, '$0.00');
  assert.equal((await operations()).at(-1), 'route:route-confirmed', 'confirmed notices use durable route cancellation');
  const cached = await page.evaluate(async () => (await import('/src/pages/payments/paymentStorage.ts')).loadNotifiedPayments());
  assert.equal(cached.length, 0, 'stale linked copies are also removed from the local cache');
  console.log('OK: filtered counts/totals for Todos, each Delta and Sin Delta; cents, deduplication, confirmed notices, empty/noon filters, selection-independent totals, deletion updates, failures and mobile layout.');
} finally {
  await browser?.close();
  server.kill();
}
