import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const harness = await createDraftHarness({ realManagement: true, sundayReservations: true, allDue: true });
const { state } = harness, browser = await chromium.launch();
state.records.B01 = { ...state.records.B01, status: 'pending', isRouteTagged: true, routeAssignment: 'WC',
  routeReleaseAmount: 100, managementAmount: 100, managementType: 'solo_cobrar', routeUrgency: 'normal' };
state.routeRows.push({ clientId: 'B01', unitId: 'B01', name: 'Cliente B01', releaseAmount: 100, routeAssignment: 'WC',
  managementType: 'solo_cobrar', urgency: 'normal', publishedAt: '2026-12-18T14:00:00Z', removedAt: '2026-12-19T14:00:00Z', removedReason: 'payment' });
const previousOtherRecord = structuredClone(state.records.B01);
const poll = async predicate => {
  const until = Date.now() + 12000;
  while (!predicate()) { assert.ok(Date.now() < until, 'Timed out waiting for scoped route synchronization'); await new Promise(resolve => setTimeout(resolve, 20)); }
};
try {
  const context = await browser.newContext({ timezoneId: 'America/Panama' });
  await harness.attach(context);
  await context.addInitScript(actor => { if (location.hostname === '127.0.0.1') localStorage.setItem('cxc.v21.view.v2:' + JSON.stringify(['owner', actor, '', 'jose']),
    JSON.stringify({ search: 'B04', contactFilter: 'all' })); }, draftActors.jose);
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B04'
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
  await page.clock.runFor(2500);
  assert.equal(state.managementWrites.length, 0, 'Do not reset another auto route without owning that auto');
  assert.deepEqual(state.records.B01, previousOtherRecord);
  const notes = page.getByRole('textbox', { name: 'Notas de B04', exact: true });
  await notes.click();
  await poll(() => state.sessions.get(state.leases.get('B04')?.session_id)?.active === true);
  await notes.fill('Gestión de B04 sin incluir la ruta retirada de B01');
  await page.clock.runFor(1000);
  await poll(() => state.managementWrites.some(write => write.p_changes?.some(change => change.id === 'B04')));
  assert.ok(state.managementWrites.every(write => write.p_changes.every(change => change.id === 'B04')), 'Current save must not include the unowned route record');
  assert.deepEqual(state.records.B01, previousOtherRecord, 'Saving B04 preserves the management of B01');
  assert.equal(state.records.B04.supportNote, 'Gestión de B04 sin incluir la ruta retirada de B01');
  await page.clock.runFor(1500);
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill('B01');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
  await page.clock.runFor(1200);
  await poll(() => state.records.B01.isRouteTagged === false);
  const cleanup = state.managementWrites.find(write => write.p_changes.some(change => change.id === 'B01'));
  assert.ok(cleanup);
  assert.equal(cleanup.p_changes.length, 1);
  assert.equal(cleanup.p_changes[0].reservationId, state.leases.get('B01').lease_id);
  assert.equal(await page.getByRole('button', { name: /Reservar y trabajar|Liberar auto/ }).count(), 0);
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  await context.close();
  console.log('PASS Route reconciliation is deferred for unowned autos, never contaminates the current save, and runs with the correct automatic lease when that auto opens.');
} finally { await browser.close(); }
