import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
const cases = [{ actor: 'ambar', group: 'A' }, { actor: 'jose', group: 'B' }, { actor: 'yomira', group: 'C' }];
const legacy = new Map();
for (const test of cases) {
  const id = test.group + '01', row = { unit_key: id, client_id: id, actor_id: draftActors[test.actor], session_id: randomUUID(),
    lease_id: randomUUID(), collector_name: test.actor, expires_at: new Date(state.reservationNow + 300_000).toISOString() };
  state.leases.set(id, row); legacy.set(test.actor, structuredClone(row));
  state.sessions.set(row.session_id, { active: true, portfolio: test.actor });
}
const ready = (page, id) => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
const open = async (actor, readonly = false) => {
  const context = await browser.newContext({ viewport: { width: actor === 'yomira' ? 390 : 1366, height: 844 }, timezoneId: 'America/Panama' });
  contexts.push(context); await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor + (readonly ? '&readonly' : ''));
  return page;
};
try {
  for (const [index, test] of cases.entries()) {
    const first = test.group + '01', second = test.group + '02';
    if (test.actor === 'yomira') state.losePrepareResponse = true;
    const page = await open(test.actor);
    if (test.actor === 'yomira') {
      await page.getByRole('button', { name: 'Reintentar preparación', exact: true }).waitFor();
      assert.equal(await page.locator('.ar-essential-unit').count(), 0, 'No editing before recovery is confirmed');
      assert.equal(state.leases.has(first), false, 'A lost response can follow a successful cleanup');
      await page.getByRole('button', { name: 'Reintentar preparación', exact: true }).click();
    }
    await ready(page, first);
    const before = structuredClone(state.leases.get(first));
    assert.notEqual(before.lease_id, legacy.get(test.actor).lease_id);
    assert.equal(state.lifecycle.get(draftActors[test.actor] + '|' + legacy.get(test.actor).session_id).retired, true);
    assert.equal(state.sessions.has(legacy.get(test.actor).session_id), false);
    assert.equal(state.reservationNow, Date.parse('2026-12-20T15:00:00Z'), 'No server clock advance or five-minute expiry');
    for (const remaining of cases.slice(index + 1)) assert.equal(state.leases.get(remaining.group + '01').lease_id, legacy.get(remaining.actor).lease_id, 'Other collectors keep their legacy reservations');

    const device = await open(test.actor);
    await device.locator('.ar-essential-unit').waitFor();
    await device.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(second);
    await device.getByRole('button', { name: 'Buscar', exact: true }).click();
    await ready(device, second);
    const otherLease = structuredClone(state.leases.get(second));
    assert.equal(state.leases.get(first).lease_id, before.lease_id, 'Opening another registered device does not release active work');
    await page.reload(); await page.locator('.ar-essential-unit').waitFor(); await page.clock.runFor(1_000);
    // Position is shared across this user's devices. Return from the other
    // device's consulted unit before checking that our own lease is available.
    await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(test.group + '0');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await ready(page, first);
    const after = structuredClone(state.leases.get(first));
    assert.equal(after.session_id, before.session_id);
    assert.notEqual(after.lease_id, before.lease_id, 'Reload replaces its own old token immediately');
    assert.equal(state.leases.get(second).lease_id, otherLease.lease_id, 'Reload preserves another registered device');
    const preparations = state.preparations.filter(p => p.p_session_id === after.session_id);
    assert.equal(preparations.at(-1).p_epoch, preparations[0].p_epoch + 1);
    await page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + first, exact: true }).click();
    for (let attempt = 0; attempt < 40 && !state.records[first].operationalReviewChecks?.whatsAppBalancesReviewed; attempt++) {
      await page.clock.runFor(300); await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(state.records[first].operationalReviewChecks.whatsAppBalancesReviewed, true);
    await ready(page, test.group + '03');
    assert.equal(state.leases.get(second).lease_id, otherLease.lease_id, 'Automatic advance skips the active other device');
    console.log('PASS ' + test.actor + ': legacy cleanup without waiting, reload rotates own lease, other device preserved, balance check and automatic advance');
  }
  const count = state.preparations.length, leases = JSON.stringify([...state.leases]);
  state.prepareOffline = true;
  const reader = await open('jose', true);
  await reader.locator('.ar-essential-unit').waitFor();
  assert.equal(state.preparations.length, count, 'Readonly users never prepare or release sessions');
  assert.equal(JSON.stringify([...state.leases]), leases);
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  console.log('PASS immediate cleanup UI: three collectors, lost-response retry, active devices, readonly access, StrictMode and mobile');
} catch (error) {
  console.error(JSON.stringify({ preparations: state.preparations.slice(-5), leases: [...state.leases.values()].map(r => ({ unit: r.unit_key, session: r.session_id })) }));
  throw error;
} finally { for (const context of contexts) await context.close(); await browser.close(); }
