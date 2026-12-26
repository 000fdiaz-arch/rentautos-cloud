import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture;
const browser = await chromium.launch();
const cases = [
  { actor: 'ambar', name: 'Ambar', groups: ['A', 'T'], width: 1366 },
  { actor: 'yomira', name: 'Yomira', groups: ['C', 'E'], width: 390 },
  { actor: 'jose', name: 'José', groups: ['B', 'D'], width: 1366 },
];
const contexts = [], pages = new Map();
const poll = async (page, condition) => {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (condition()) return;
    await page.clock.runFor(300);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('Timed out waiting for reservation or save');
};
const unit = page => page.locator('.ar-essential-unit').innerText();
const ready = (page, id) => page.waitForFunction(id =>
  document.querySelector('.ar-essential-unit')?.textContent === id
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
const checkbox = (page, id) => page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + id, exact: true });
const confirm = async pending => {
  for (const [id, value] of Object.entries(pending.p.next)) {
    if (JSON.stringify(value) !== JSON.stringify(pending.p.previous[id])) state.records[id] = value;
  }
  await pending.route.fulfill({ json: Object.fromEntries(Object.keys(pending.p.next).map(id => [id, state.records[id] ?? null])) });
};

try {
  // All three collectors remain open together, inside their actual letter groups.
  for (const test of cases) {
    const context = await browser.newContext({ viewport: { width: test.width, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context);
    await fixture.attach(context);
    const page = await context.newPage();
    pages.set(test.actor, page);
    page.setDefaultTimeout(12_000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + test.actor);
    await ready(page, test.groups[0] + '01');
  }
  assert.equal(new Set([...state.leases.values()].map(row => row.session_id)).size, 3);

  for (const test of cases) {
    const page = pages.get(test.actor), id = test.groups[0] + '01';
    const before = structuredClone(state.leases.get(id));
    assert.equal(before.actor_id, draftActors[test.actor]);
    await page.reload();
    await page.locator('.ar-essential-unit').waitFor();
    await page.clock.runFor(1_000);
    await ready(page, id);
    const recovered = structuredClone(state.leases.get(id));
    assert.equal(recovered.session_id, before.session_id, test.name + ' recovers the same session');
    assert.equal(await page.locator('[data-cxc-reservation-controls]').count(), 0);
    assert.equal(await checkbox(page, id).isEnabled(), true);

    // Duplicated tabs may copy sessionStorage but must keep a separate session.
    const stored = await page.evaluate(() => Object.entries(sessionStorage));
    const duplicate = await page.context().newPage();
    await duplicate.addInitScript(entries => { for (const [key, value] of entries) sessionStorage.setItem(key, value); }, stored);
    await duplicate.goto('http://127.0.0.1:5174/draft-test?actor=' + test.actor);
    await duplicate.getByText(test.name + ' está gestionando ' + id, { exact: true }).waitFor();
    assert.equal(await checkbox(duplicate, id).isDisabled(), true);
    const duplicateSession = await duplicate.evaluate(() => Object.entries(sessionStorage).find(([key]) => key.startsWith('cxc.v21.management-session:'))?.[1]);
    assert.notEqual(duplicateSession, before.session_id);
    assert.equal(state.leases.get(id).session_id, before.session_id);
    await duplicate.close();

    state.holdManagement = true;
    await checkbox(page, id).click();
    await poll(page, () => state.heldManagement.length === 1);
    assert.equal(await unit(page), id, 'Never advance on an optimistic check');
    assert.equal(state.records[id].operationalReviewChecks?.whatsAppBalancesReviewed, undefined);
    let pending = state.heldManagement.shift();
    assert.equal(pending.p.session.reservationId, recovered.lease_id);
    assert.equal(pending.p.session.portfolio, test.actor);

    if (test.actor === 'yomira') {
      await pending.route.fulfill({ status: 503, json: { code: 'offline', message: 'Guardado interrumpido' } });
      await page.getByRole('button', { name: 'Reintentar guardado', exact: true }).first().waitFor();
      assert.equal(await unit(page), id, 'Failed saves cannot advance Yomira');
      assert.equal(await checkbox(page, id).isChecked(), true, 'Keep her pending check');
      await page.getByRole('button', { name: 'Reintentar guardado', exact: true }).first().click();
      await poll(page, () => state.heldManagement.length === 1);
      pending = state.heldManagement.shift();
    }
    state.holdManagement = false;
    await confirm(pending);
    await ready(page, test.groups[0] + '02');
    assert.equal(state.records[id].operationalReviewChecks.whatsAppBalancesReviewed, true);
    assert.equal(state.leases.get(test.groups[0] + '02').actor_id, draftActors[test.actor]);

    // Verify the second assigned letter with the same balance check.
    const secondId = test.groups[1] + '01';
    await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(test.groups[1] + '0');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await ready(page, secondId);
    await checkbox(page, secondId).click();
    await poll(page, () => state.records[secondId].operationalReviewChecks?.whatsAppBalancesReviewed === true);
    await ready(page, test.groups[1] + '02');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    console.log(`PASS ${test.name}: ${test.groups.join('/')}, reload, own-session recovery, duplicate exclusion, confirmed balances and automatic advance${test.actor === 'yomira' ? ', failed-save retry and mobile' : ''}`);
  }
  for (const request of state.reservationCalls.filter(p => p.p_action === 'claim')) {
    const test = cases.find(test => draftActors[test.actor] === request.__actor);
    assert.equal(request.p_portfolio_id, test.actor);
    assert.ok(test.groups.includes(request.p_client_id[0]), 'A collector cannot claim another portfolio');
  }
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
  console.log('PASS all three collectors simultaneously, six letter groups, StrictMode, no external business writes');
} catch (error) {
  for (const [actor, page] of pages) console.error(JSON.stringify({ actor, body: (await page.locator('body').innerText().catch(() => '')).slice(-1600) }));
  throw error;
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
}
