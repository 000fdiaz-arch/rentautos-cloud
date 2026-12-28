import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

// Isolated reproduction. All HTTP requests terminate in the fixture.
const fixture = await createDraftHarness({ sundayReservations: true, allPortfolios: true, allDue: true, strictMode: true });
const { state } = fixture;
for (const record of Object.values(state.records)) record.status = 'pending';
for (const clientId of ['C01', 'C02', 'C03', 'C04', 'C05', 'C06']) {
  state.contactRows.set(clientId + '2026-12-28morning', {
    userId: 'owner', clientId, contactDate: '2026-12-28', shift: 'morning', result: 'contacted', updatedAt: '2026-12-28T14:50:00Z'
  });
}
const browser = await chromium.launch();
try {
  for (const width of [390, 1366]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'America/Panama' });
    await fixture.attach(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const clears = [];
    page.on('request', request => { if (request.url().includes('/clear_cxc_v21')) clears.push(request.url()); });
    await page.clock.install({ time: new Date('2026-12-28T14:59:50Z') });
    const before = structuredClone([...state.contactRows]);
    await page.goto('http://127.0.0.1:5174/draft-test?actor=yomira');
    const counter = page.getByRole('button', { name: 'Contacto por la mañana: 12 pendientes', exact: true });
    await counter.waitFor();
    await page.clock.runFor(90_000);
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus')); });
    await counter.waitFor();
    await page.reload();
    await counter.waitFor();
    assert.deepEqual(clears, [], 'Entering, crossing 10am, polling, reconnecting and reloading must not clear checks');
    assert.deepEqual([...state.contactRows], before, 'Confirmed check rows must remain unchanged');
    await page.getByRole('button', { name: 'Limpiar gestión', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Limpiar gestión', exact: true });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Limpiar gestion', exact: true }).isEnabled(), false);
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(clears, [], 'Opening and cancelling the dialog must not invoke the destructive RPC');
    assert.deepEqual([...state.contactRows], before);
    console.log(`PASS Yomira C/E ${width}px: six confirmed checks survive crossing 10am, polling, reconnect, reload and cancelled clear; zero clear RPCs.`);
    await context.close();
  }
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
} finally { await browser.close(); }
