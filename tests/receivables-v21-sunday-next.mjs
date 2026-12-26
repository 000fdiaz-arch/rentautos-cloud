import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const harness = await createDraftHarness({ sundayReservations: true, allDue: true }), { state } = harness;
for (const record of Object.values(state.records)) record.status = 'pending';
const browser = await chromium.launch(), contexts = [], pages = [];
const poll = async predicate => {
  const until = Date.now() + 12_000;
  while (!predicate()) {
    assert.ok(Date.now() < until, 'Automatic advance timed out');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const unit = page => page.locator('.ar-essential-unit').innerText();
const waitUnit = (page, id) => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id, id);
const ready = async (page, id) => {
  await page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
  assert.equal(await page.locator('[data-cxc-reservation-controls]').count(), 0);
};
const search = async (page, value, id = value) => {
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(value);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await waitUnit(page, id);
};
const prepare = async (page, id, testState = state) => {
  await page.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).click();
  await poll(() => testState.sessions.get(testState.leases.get(id)?.session_id)?.active === true);
};
const check = async (page, id) => {
  await prepare(page, id);
  await page.getByRole('checkbox', { name: 'Mañana: contactado con ' + id, exact: true }).click();
  await poll(() => state.heldContacts.length > 0);
};
const acknowledge = async () => {
  const { p, route } = state.heldContacts.shift();
  const row = { userId: 'owner', clientId: p.clientId, contactDate: p.date, shift: p.shift, result: p.result, updatedAt: '2026-12-20T15:00:00Z' };
  state.contactRows.set(p.clientId + p.date + p.shift, row);
  await route.fulfill({ json: row });
};

try {
  for (const [index, actor] of ['ambar', 'jose', 'yomira'].entries()) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context);
    await harness.attach(context);
    const page = await context.newPage();
    pages.push(page);
    page.setDefaultTimeout(12_000);
    await page.clock.install({ time: new Date('2026-12-20T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
    await page.getByRole('button', { name: 'Gestionar toda la cartera', exact: true }).click();
    await search(page, index === 0 ? 'B' : index === 1 ? 'B02' : 'B03', ['B01', 'B02', 'B03'][index]);
    await ready(page, ['B01', 'B02', 'B03'][index]);
  }
  const [ambar, jose, yomira] = pages;
  state.holdContacts = true;
  state.holdAdvance = true;
  await check(ambar, 'B01');
  assert.equal(state.advanceCalls.length, 0);
  const failed = state.heldContacts.shift();
  await failed.route.fulfill({ status: 503, json: { code: 'offline', message: 'No se confirmó el check' } });
  await ambar.getByText('Error al guardar. Intenta otra vez.', { exact: true }).waitFor();
  assert.equal(state.advanceCalls.length, 0);
  assert.equal(state.leases.get('B01').actor_id, draftActors.ambar);
  await check(ambar, 'B01');
  await acknowledge();
  await poll(() => state.heldAdvance.length === 1);
  assert.equal(await unit(ambar), 'B01', 'Wait for the next acquisition acknowledgement');
  assert.equal(state.heldAdvance[0].result.reservation.client_id, 'B04', 'Skip both other collectors');
  const first = state.heldAdvance.shift();
  state.holdAdvance = false;
  await first.route.fulfill({ json: first.result });
  await ready(ambar, 'B04');
  assert.equal(state.leases.has('B01'), false);
  assert.equal(state.leases.get('B02').actor_id, draftActors.jose);
  assert.equal(state.leases.get('B03').actor_id, draftActors.yomira);
  await ambar.clock.runFor(900);
  assert.equal(state.advanceCalls.length, 1, 'A confirmed completion advances once');

  await search(yomira, 'B05');
  await ready(yomira, 'B05');
  state.loseAdvanceResponse = true;
  await check(ambar, 'B04');
  await acknowledge();
  await ambar.getByText('No se pudo confirmar el avance. Tu gestión guardada se conserva.', { exact: true }).waitFor();
  assert.equal(await unit(ambar), 'B04');
  const recovered = state.leases.get('B06').lease_id;
  await ambar.clock.runFor(6_000);
  assert.equal(state.leases.has('B04'), false, 'Background polling cannot reclaim a finished unit after a lost response');
  await ambar.getByRole('button', { name: 'Buscar siguiente disponible', exact: true }).click();
  await ready(ambar, 'B06');
  assert.equal(state.leases.get('B06').lease_id, recovered, 'Retry restores the successor without skipping twice');
  await check(ambar, 'B06');
  await acknowledge();
  await ready(ambar, 'B07');

  await search(jose, 'B08');
  await ready(jose, 'B08');
  await search(yomira, 'B09');
  await ready(yomira, 'B09');
  await check(ambar, 'B07');
  await acknowledge();
  await ambar.getByText('No hay otro auto disponible: los siguientes están reservados.', { exact: true }).waitFor();
  await ambar.clock.runFor(6_000);
  assert.equal(await unit(ambar), 'B07');
  assert.equal(state.leases.has('B07'), false, 'Do not reacquire a completed auto while all successors are busy');
  await yomira.evaluate(() => window.fixtureUnmount());
  await poll(() => !state.leases.has('B09'));
  await ambar.getByRole('button', { name: 'Buscar siguiente disponible', exact: true }).click();
  await ready(ambar, 'B09');
  await check(ambar, 'B09');
  await acknowledge();
  await ambar.getByText('Llegaste al último auto de esta lista.', { exact: true }).waitFor();
  await ambar.clock.runFor(6_000);
  assert.equal(await unit(ambar), 'B09');
  assert.equal(state.leases.has('B09'), false);
  assert.equal(state.leases.has('B01'), false, 'Never wrap to the beginning');

  // A late handoff cannot override a new search or leave an invisible reservation.
  await search(ambar, 'B0', 'B01');
  await ready(ambar, 'B01');
  await check(ambar, 'B01'); // Uncheck the saved morning contact.
  await acknowledge();
  await poll(() => state.contactRows.get('B012026-12-20morning')?.result === 'pending');
  state.holdAdvance = true;
  await check(ambar, 'B01');
  await acknowledge();
  await poll(() => state.heldAdvance.length === 1);
  const cancelled = state.heldAdvance.shift(), reserved = cancelled.result.reservation.client_id;
  await search(ambar, 'A', 'A01');
  state.holdAdvance = false;
  await cancelled.route.fulfill({ json: cancelled.result });
  await ready(ambar, 'A01');
  await poll(() => !state.leases.has(reserved));
  assert.equal(await unit(ambar), 'A01');

  // Operational reviews wait for every required check and its confirmed save.
  const reviewHarness = await createDraftHarness({ sundayReservations: true, allDue: true, freeReview: true });
  const reviewState = reviewHarness.state, reviewContext = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Panama' });
  contexts.push(reviewContext);
  await reviewHarness.attach(reviewContext);
  const review = await reviewContext.newPage();
  review.setDefaultTimeout(12_000);
  await review.clock.install({ time: new Date('2026-12-20T15:00:00Z') });
  await review.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await search(review, 'B03');
  await ready(review, 'B03');
  await prepare(review, 'B03', reviewState);
  reviewState.holdManagement = true;
  for (const [index, label] of ['GPS revisado de B03', 'Sin grupo de facturación de B03', 'Confirmo que el auto B03 está en el taller'].entries()) {
    await review.getByRole('checkbox', { name: label, exact: true }).click();
    await review.clock.runFor(900);
    await poll(() => reviewState.heldManagement.length === 1);
    assert.equal(reviewState.advanceCalls.length, 0, 'Partial or unconfirmed reviews cannot advance');
    const pending = reviewState.heldManagement.shift();
    for (const [id, value] of Object.entries(pending.p.next)) if (JSON.stringify(value) !== JSON.stringify(pending.p.previous[id])) reviewState.records[id] = value;
    await pending.route.fulfill({ json: Object.fromEntries(Object.keys(pending.p.next).map(id => [id, reviewState.records[id] ?? null])) });
    await review.clock.runFor(500);
    if (index < 2) assert.equal(reviewState.advanceCalls.length, 0);
  }
  await poll(() => reviewState.advanceCalls.length === 1);
  await review.clock.runFor(6_000);
  assert.equal(reviewState.leases.has('B03'), false);
  assert.equal(await review.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  fs.mkdirSync('artifacts', { recursive: true });
  await review.screenshot({ path: 'artifacts/cxc-automatic-next-mobile.png', fullPage: true });
  assert.deepEqual(reviewState.errors, []);
  assert.deepEqual(reviewState.forbidden, []);
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
  console.log('PASS Automatic next: confirmed save/acquisition, occupied successors, lost-response retry without reclaim, all-busy retry, final no-wrap, changed-search cancellation, complete operational review and mobile. Isolated transport only.');
} catch (error) {
  console.error(JSON.stringify({ message: error.message, advances: state.advanceCalls.slice(-3), leases: [...state.leases.values()].map(r => ({ client: r.client_id, name: r.collector_name })), body: pages[0] ? (await pages[0].locator('body').innerText()).slice(-2200) : '', errors: state.errors }));
  throw error;
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
}
