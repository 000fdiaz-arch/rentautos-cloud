import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const harness = await createDraftHarness({ sundayReservations: true }), { state } = harness;
const browser = await chromium.launch(), contexts = [], pages = [];
const actors = ['ambar', 'jose', 'yomira'];
const poll = async condition => {
  const until = Date.now() + 12_000;
  while (!condition()) {
    assert.ok(Date.now() < until, 'Timed out waiting for automatic reservation/save');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const signal = async (targets = pages) => {
  for (const page of targets) await page.evaluate(() => {
    for (const listener of window.fixtureSignals ?? []) if (listener.table === 'cxc_sunday_unit_reservations') listener.callback({});
  });
};
const note = (page, unit = 'B04') => page.getByRole('textbox', { name: 'Notas de ' + unit, exact: true });
const ready = async (page, unit) => {
  await page.waitForFunction(unit => document.querySelector('.ar-essential-unit')?.textContent === unit
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), unit);
  assert.equal(await page.locator('[data-cxc-reservation-controls]').count(), 0, 'The usual workflow has no reservation banner');
};
const search = async (page, value) => {
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(value);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(value => document.querySelector('.ar-essential-unit')?.textContent === value, value);
};
const fillNote = async (page, value) => {
  await note(page).click();
  await poll(() => state.sessions.get(state.leases.get('B04')?.session_id)?.active === true);
  await note(page).fill(value);
  assert.equal(await note(page).inputValue(), value);
};

try {
  for (const actor of actors) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context);
    await harness.attach(context);
    const page = await context.newPage();
    pages.push(page);
    page.setDefaultTimeout(12_000);
    await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
  }
  // Each collector starts inside their own portfolio and can immediately edit.
  await ready(pages[0], 'A01');
  await ready(pages[1], 'B01');
  assert.equal(state.leases.get('A01').actor_id, draftActors.ambar);
  assert.equal(state.leases.get('B01').actor_id, draftActors.jose);
  for (const request of state.reservationCalls.filter(p => p.p_action === 'claim')) {
    assert.ok(request.p_portfolio_id === 'ambar' && request.p_client_id.startsWith('A')
      || request.p_portfolio_id === 'jose' && request.p_client_id.startsWith('B'), 'Automatic claims respect the selected portfolio');
  }

  // Reading a portfolio must never claim an auto or block a collector.
  const beforeReadOnly = state.reservationCalls.filter(p => p.p_action === 'claim').length;
  const readContext = await browser.newContext();
  contexts.push(readContext);
  await harness.attach(readContext);
  const readPage = await readContext.newPage();
  await readPage.goto('http://127.0.0.1:5174/draft-test?actor=jose&readonly');
  await readPage.locator('.ar-essential-unit').waitFor();
  assert.equal(state.reservationCalls.filter(p => p.p_action === 'claim').length, beforeReadOnly);
  assert.equal(await readPage.locator('[data-cxc-reservation-controls]').count(), 0);

  // Full-portfolio access still prevents two collectors editing the same auto.
  for (const page of pages) {
    await page.getByRole('button', { name: 'Gestionar toda la cartera', exact: true }).click();
    await search(page, 'B04');
  }
  await ready(pages[0], 'B04');
  await signal();
  for (const page of pages.slice(1)) {
    await page.getByText('Ambar está gestionando B04', { exact: true }).waitFor();
    assert.equal(await note(page).isDisabled(), true);
  }
  for (const page of pages) assert.equal(await page.getByRole('button', { name: /Reservar y trabajar|Liberar auto|Reintentar reserva/ }).count(), 0);

  state.holdManagement = true;
  await fillNote(pages[0], 'Gestión automática de Ambar');
  await pages[0].clock.runFor(1_000);
  await poll(() => state.heldManagement.length === 1);
  const lease = state.leases.get('B04');
  assert.equal(state.managementWrites.at(-1).session.reservationId, lease.lease_id, 'Automatic acquisition passes its token to the actual save');
  assert.equal(state.leases.get('B04').lease_id, lease.lease_id, 'Pending writes retain their lease');
  const held = state.heldManagement.shift();
  state.holdManagement = false;
  for (const [id, value] of Object.entries(held.p.next)) if (JSON.stringify(value) !== JSON.stringify(held.p.previous[id])) state.records[id] = value;
  await held.route.fulfill({ json: Object.fromEntries(Object.keys(held.p.next).map(id => [id, state.records[id] ?? null])) });
  await pages[0].clock.runFor(2_000);

  // Navigation releases the old auto; a waiting collector acquires it without clicking.
  await search(pages[0], 'B05');
  await ready(pages[0], 'B05');
  await poll(() => !state.leases.has('B04'));
  await signal();
  await poll(() => state.leases.has('B04'));
  const winnerIndex = actors.findIndex(actor => draftActors[actor] === state.leases.get('B04').actor_id);
  assert.ok(winnerIndex > 0);
  const winner = pages[winnerIndex];
  await ready(winner, 'B04');
  await signal();
  for (let i = 1; i < pages.length; i++) assert.equal(await note(pages[i]).isDisabled(), i !== winnerIndex);

  // An outage blocks editing while keeping text, and another collector can take over after expiry.
  state.holdManagement = true;
  await fillNote(winner, 'Borrador que debe sobrevivir a perder la conexión');
  await winner.clock.runFor(1_000);
  await poll(() => state.heldManagement.length === 1);
  state.reservationOffline = true;
  await signal();
  await winner.getByText('No se pudo habilitar la gestión', { exact: true }).waitFor();
  assert.equal(await note(winner).isDisabled(), true);
  assert.equal(await note(winner).inputValue(), 'Borrador que debe sobrevivir a perder la conexión');
  state.reservationOffline = false;
  state.reservationNow += 301_000;
  const nextIndex = winnerIndex === 1 ? 2 : 1, next = pages[nextIndex];
  await signal([next]);
  await poll(() => state.leases.get('B04')?.actor_id === draftActors[actors[nextIndex]]);
  await ready(next, 'B04');
  await signal([winner]);
  await winner.getByText(`${state.leases.get('B04').collector_name} está gestionando B04`, { exact: true }).waitFor();
  const stale = state.heldManagement.shift();
  state.holdManagement = false;
  await stale.route.fulfill({ status: 409, json: { code: '55P03', message: 'Reserva el auto antes de guardar.' } });
  assert.equal(await note(winner).inputValue(), 'Borrador que debe sobrevivir a perder la conexión');
  assert.equal(await note(winner).isDisabled(), true);

  await next.setViewportSize({ width: 390, height: 844 });
  assert.equal(await next.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  fs.mkdirSync('artifacts', { recursive: true });
  await next.screenshot({ path: 'artifacts/cxc-automatic-management-mobile.png', fullPage: true });
  await search(next, 'B06');
  await ready(next, 'B06');
  await poll(() => !state.leases.has('B04'));
  // A delayed response cannot apply an old acquisition after an A -> B -> A move.
  state.holdReservationClaims = true;
  await search(next, 'B07');
  await poll(() => state.heldReservationClaims.length === 1);
  const delayed = state.heldReservationClaims.shift(), oldToken = delayed.result.reservation.lease_id;
  await search(next, 'B08');
  await search(next, 'B07');
  state.holdReservationClaims = false;
  await delayed.route.fulfill({ json: delayed.result });
  await ready(next, 'B07');
  assert.notEqual(state.leases.get('B07').lease_id, oldToken);
  assert.ok(state.reservationCalls.some(p => p.p_action === 'release' && p.p_reservation_id === oldToken));
  assert.equal(state.leases.has('B08'), false);
  // A failed navigation release is retried after reconnecting before claiming the new auto.
  state.reservationOffline = true;
  await search(next, 'B08');
  await next.getByText('No se pudo habilitar la gestión', { exact: true }).waitFor();
  state.reservationOffline = false;
  await signal([next]);
  await ready(next, 'B08');
  assert.equal(state.leases.has('B07'), false);
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
  console.log('PASS Automatic management UI: separate portfolios, read-only access without claims, no manual controls/banner, exclusive shared auto, token on save, navigation release, automatic takeover, outage preserves draft, expiry and mobile. Isolated transport only.');
} catch (error) {
  for (let i = 0; i < pages.length; i++) console.error(JSON.stringify({ page: i, body: (await pages[i].locator('body').innerText().catch(() => '')).slice(0, 1600), errors: state.errors, requests: state.reservationCalls.slice(-4) }));
  throw error;
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
}
