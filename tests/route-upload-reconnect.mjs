import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ realManagement: true, sundayReservations: true, strictMode: true, allPortfolios: true, allDue: true });
const { state } = fixture, browser = await chromium.launch();
const lostAck = process.argv.includes('--lost-ack'), lateError = process.argv.includes('--late-error');
for (const record of Object.values(state.records)) record.status = 'pending';
const drive = async (page, condition, label) => {
  for (let i = 0; i < 90; i++) { if (await condition()) return; await page.clock.runFor(200); await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.fail(label);
};
try {
  const context = await browser.newContext({ timezoneId: 'America/Panama', viewport: { width: 390, height: 844 } });
  await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  const documentToken = 'route-upload-' + Math.random();
  let offline = true, heldFailure; const requests = [];
  await page.route('**/fixture/protected-management', route => {
    const payload = route.request().postDataJSON();
    if (payload.p_item || payload.p_routes?.length) {
      requests.push(structuredClone(payload));
      if (offline) {
        if (lostAck && state.publications.length === 0) {
          for (const change of payload.p_changes) state.records[change.id] = structuredClone(change.data);
          for (const preparation of payload.p_routes ?? [{ item: payload.p_item }]) {
            state.publications.push({ p_item: structuredClone(preparation.item) });
            state.routeRows.push(structuredClone(preparation.item));
          }
        }
        if (lateError && !heldFailure) { heldFailure = route; return; }
        return route.fulfill({ status: 503, json: { code: '08006', message: 'Failed to fetch: connection interrupted' } });
      }
      if (lostAck) {
        // The real SQL's idempotency is tested separately with PostgreSQL.
        // Model its canonical response to a retry of the committed revision.
        const rows = (payload.p_routes ?? [{ item: payload.p_item }]).map(preparation => {
          const item = state.routeRows.find(item => item.clientId === preparation.item.clientId);
          assert.ok(item);
          return { client_id: item.clientId, data: item, in_custody: false, custody_since: null, custody_changed_at: null };
        });
        for (const change of payload.p_changes) state.records[change.id] = structuredClone(change.data);
        return route.fulfill({ json: payload.p_routes ? rows : rows[0] });
      }
    }
    return route.fallback();
  });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await page.evaluate(token => { window.routeUploadDocumentToken = token; }, documentToken);
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
  await page.getByRole('button', { name: 'Enviar a ruta', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'B01 · Cliente B01', exact: true });
  await dialog.getByLabel('Monto a cobrar', { exact: true }).fill('212');
  await dialog.getByLabel(/^Ruta/).selectOption('WC');
  await dialog.getByLabel(/^Comentario para el cobrador/).fill('Reintento automático');
  await dialog.getByRole('button', { name: 'Listo', exact: true }).click();
  await drive(page, () => requests.length > 0, 'Initial atomic upload was not attempted');
  await page.clock.runFor(500);
  assert.equal(state.publications.length, lostAck ? 1 : 0);
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  if (heldFailure) await heldFailure.fulfill({ status: 503, json: { code: '08006', message: 'Failed to fetch: late connection failure' } });
  await drive(page, () => state.publications.length === 1, 'Restoring internet did not automatically retry the initial route upload');
  await drive(page, async () => await page.getByRole('button', { name: 'Ver en ruta', exact: true }).count() > 0
    && await page.getByRole('button', { name: 'Reintentar guardado', exact: true }).count() === 0, 'The recovered upload did not finish confirming management');
  assert.equal(state.publications[0].p_item.releaseAmount, 212);
  assert.equal(state.publications[0].p_item.routeAssignment, 'WC');
  assert.equal(state.publications[0].p_item.comment, 'Reintento automático');
  if (!lostAck) state.routeRows.push(structuredClone(state.publications[0].p_item));
  const confirmedRequests = requests.length;
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus')); });
  await page.clock.runFor(32_000);
  assert.equal(state.publications.length, 1, 'Repeated reconnection events must not duplicate the route');
  assert.equal(requests.length, confirmedRequests, 'A confirmed upload must stop retrying');
  assert.equal(await page.evaluate(() => window.routeUploadDocumentToken), documentToken, 'The same document must recover without a reload');
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  await context.close();
  console.log('PASS actual route form ' + (lostAck ? 'lost acknowledgement' : lateError ? 'internet restored before failure' : 'failed before commit') + ': automatic recovery without reload, retained fields, one confirmed publication and no retry after success');
} finally { await browser.close(); }
