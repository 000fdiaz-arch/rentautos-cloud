import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

const browser = await chromium.launch();
const poll = async (predicate, message) => {
  const until = Date.now() + 8000;
  while (!predicate()) { assert.ok(Date.now() < until, message); await new Promise(resolve => setTimeout(resolve, 20)); }
};
try {
  for (const [actor, first, next] of [['ambar', 'A01', 'A02'], ['jose', 'B01', 'B02'], ['yomira', 'C01', 'C02']]) {
    const { state, attach } = await createDraftHarness({ realManagement: true, sundayReservations: true, allPortfolios: true, allDue: true });
    for (const record of Object.values(state.records)) record.status = 'pending';
    const context = await browser.newContext({ timezoneId: 'America/Panama', viewport: { width: 390, height: 844 } });
    await attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
    await page.waitForFunction(unit => document.querySelector('.ar-essential-unit')?.textContent === unit
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), first);
    const note = page.getByRole('textbox', { name: 'Notas de ' + first, exact: true });
    await note.click();
    await poll(() => state.sessions.get(state.leases.get(first)?.session_id)?.active, 'Management session not active');
    const text = 'Texto conservado al fallar el contacto de ' + first;
    await note.fill(text); await page.clock.runFor(1000);
    await poll(() => state.records[first].supportNote === text, 'Initial note not saved');
    state.holdContacts = true; state.holdAdvance = true;
    const lease = state.leases.get(first).lease_id;
    const checkbox = page.getByRole('checkbox', { name: 'Mañana: contactado con ' + first, exact: true });
    await checkbox.click(); await poll(() => state.heldContacts.length === 1, 'Contact save not requested');
    const failed = state.heldContacts.shift();
    await failed.route.fulfill({ status: 503, json: { code: '08006', message: 'Fallo controlado del guardado' } });
    const retry = page.getByRole('button', { name: new RegExp('^Reintentar guardado de ' + first + '.*Mañana') });
    await retry.waitFor(); await page.clock.runFor(6000);
    assert.equal(await page.locator('.ar-essential-unit').innerText(), first);
    assert.equal(await note.inputValue(), text);
    assert.equal(state.advanceCalls.length, 0);
    assert.equal(state.leases.get(first).lease_id, lease);
    assert.equal(await page.getByRole('button', { name: /Reservar y trabajar|Liberar auto/ }).count(), 0);
    await retry.click(); await poll(() => state.heldContacts.length === 1, 'Explicit retry did not reuse the pending contact');
    const repeated = state.heldContacts.shift();
    assert.deepEqual(repeated.p, failed.p, 'Retry must preserve the original contact and reservation');
    assert.equal(await page.locator('.ar-essential-unit').innerText(), first);
    assert.equal(state.advanceCalls.length, 0);
    const p = repeated.p, receipt = { userId: 'owner', clientId: p.clientId, contactDate: p.date, shift: p.shift, result: p.result, updatedAt: '2026-12-26T15:00:00Z' };
    state.contactRows.set(p.clientId + p.date + p.shift, receipt);
    await repeated.route.fulfill({ json: receipt });
    await poll(() => state.heldAdvance.length === 1, 'Confirmed explicit contact retry must automatically advance');
    assert.equal(await page.locator('.ar-essential-unit').innerText(), first);
    const advanced = state.heldAdvance.shift(); assert.equal(advanced.result.reservation.client_id, next);
    await advanced.route.fulfill({ json: advanced.result });
    await page.waitForFunction(unit => document.querySelector('.ar-essential-unit')?.textContent === unit
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), next);
    assert.equal(state.advanceCalls.length, 1); assert.equal(state.records[first].supportNote, text);
    assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
    await context.close();
    console.log('PASS ' + actor + ': failed save retains auto/note/contact/lease; explicit retry waits for confirmation and advances exactly once without reserving.');
  }
} finally { await browser.close(); }
