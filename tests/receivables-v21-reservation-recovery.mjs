import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true });
const { state } = fixture;
const browser = await chromium.launch();
const context = await browser.newContext({ timezoneId: 'America/Panama' });
await fixture.attach(context);
const page = await context.newPage();
page.setDefaultTimeout(8_000);
const waitReady = () => page.waitForFunction(() =>
  document.querySelector('.ar-essential-unit')?.textContent === 'A01'
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
const waitSaved = async value => {
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.clock.runFor(300);
    await new Promise(resolve => setTimeout(resolve, 25));
    if (state.records.A01.operationalReviewChecks?.whatsAppBalancesReviewed === value) return;
  }
  assert.fail('Balance review did not save');
};
try {
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=ambar');
  await waitReady();
  const lease = structuredClone(state.leases.get('A01'));
  assert.equal(lease.actor_id, draftActors.ambar);
  await page.reload();
  await page.locator('.ar-essential-unit').waitFor();
  await page.clock.runFor(1_000);
  await waitReady();
  assert.equal(state.leases.get('A01').session_id, lease.session_id, 'Reload recovers the same session');
  const recoveredLease = structuredClone(state.leases.get('A01'));
  assert.equal(await page.getByText('Ambar está gestionando A01', { exact: true }).count(), 0);
  const check = page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de A01', exact: true });
  assert.equal(await check.isEnabled(), true);

  // Simulate a duplicated tab, including the browser's copy of sessionStorage.
  const stored = await page.evaluate(() => Object.entries(sessionStorage));
  const duplicate = await context.newPage();
  await duplicate.addInitScript(entries => { for (const [key, value] of entries) sessionStorage.setItem(key, value); }, stored);
  await duplicate.goto('http://127.0.0.1:5174/draft-test?actor=ambar');
  await duplicate.getByText('Ambar está gestionando A01', { exact: true }).waitFor();
  assert.equal(await duplicate.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de A01', exact: true }).isDisabled(), true);
  const duplicateSession = await duplicate.evaluate(() => Object.entries(sessionStorage).find(([key]) => key.startsWith('cxc.v21.management-session:'))?.[1]);
  assert.notEqual(duplicateSession, lease.session_id, 'Copied sessionStorage cannot share an editing session');
  assert.equal(state.leases.get('A01').session_id, lease.session_id, 'The other tab cannot take the active lease');

  // Confirm the actual balance check can be saved again after recovery.
  await check.click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Saldos revisados en el grupo de WhatsApp de A01"]')?.checked);
  await waitSaved(true);
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'A02');
  assert.equal(state.records.A01.operationalReviewChecks.whatsAppBalancesReviewed, true);
  assert.equal(state.managementWrites.at(-1).session.reservationId, recoveredLease.lease_id);
  console.log('PASS reload recovers its own lease, saves the balance check and automatically advances; a duplicated tab stays locked with a separate session');
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
} finally {
  await context.close();
  await browser.close();
}
