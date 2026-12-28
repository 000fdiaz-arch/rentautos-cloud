import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
import { writeFileSync } from 'node:fs';

const fixture = await createDraftHarness({ realManagement: true, sundayReservations: true, allPortfolios: true, allDue: true, strictMode: true });
const { state } = fixture;
for (const id of ['C01', 'C02']) state.records[id].operationalReviewChecks = {
  unitId: id, status: 'activo', whatsAppBalancesReviewed: true, gpsReviewed: false,
  workshopConfirmed: false, billingGroupAbsent: false, updatedAt: '2026-12-28T15:03:30Z'
};
const before = structuredClone(state.records);
const browser = await chromium.launch();
try {
  const scenarios = process.argv.includes('--capture-before') ? [['yomira', 390]]
    : ['ambar', 'jose', 'yomira'].flatMap(actor => [390, 1366].map(width => [actor, width]));
  for (const [actor, width] of scenarios) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'America/Panama' });
  await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-28T16:25:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
  await page.getByRole('button', { name: 'Contacto por la mañana: 0 pendientes', exact: true }).waitFor();
  let failNext = true;
  await page.route('**/fixture/records', route => {
    if (failNext) { failNext = false; return route.abort('failed'); }
    return route.fallback();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('button', { name: 'Reintentar gestión', exact: true }).waitFor();
  assert.deepEqual(state.records, before, 'A failed read must not write to the database');
  await page.getByRole('button', { name: 'Reintentar gestión', exact: true }).click();
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(250);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  if (process.argv.includes('--capture-before')) writeFileSync('artifacts/yomira-read-failure-reproduction-before-20261228.json', JSON.stringify({
    isolated: true, realNetworkWrites: false, trigger: 'Failed cloud management read, followed by retry; no user edit or clear',
    requests: state.managementWrites.map(write => ({ rpc: 'save_cxc_v21_management_protected', count: write.p_changes.length,
      sample: write.p_changes.filter(change => ['C01', 'C02'].includes(change.id)).map(change => ({ id: change.id, expected: change.expected, data: change.data })) })),
    c01After: state.records.C01, c02After: state.records.C02
  }, null, 2));
  assert.deepEqual(state.managementWrites, [], 'Reconnecting a read must not reinterpret fallback data as edits or deletions');
  assert.deepEqual(state.records, before, 'Confirmed statuses, notes and operational checks must survive read failure and retry');
  assert.equal(await page.getByRole('button', { name: 'Contacto por la mañana: 0 pendientes', exact: true }).count(), 1);
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  console.log(`PASS ${actor} ${width}px: cloud management read failure and retry preserve confirmed records and checks without any management write`);
  await context.close();
  }
} finally { await browser.close(); }
