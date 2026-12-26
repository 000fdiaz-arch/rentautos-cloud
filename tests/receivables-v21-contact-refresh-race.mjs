import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true, allDue: true });
const { state } = fixture, browser = await chromium.launch();
for (const record of Object.values(state.records)) record.status = 'pending';
const drive = async (page, condition, label) => {
  for (let i = 0; i < 80; i++) { if (await condition()) return; await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.fail(label);
};
try {
  const context = await browser.newContext({ timezoneId: 'America/Panama' }); await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
  await page.getByRole('searchbox').fill('B01');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  let oldRead;
  await page.route('**/fixture/contacts', route => { if (!oldRead) { oldRead = route; return; } return route.fallback(); });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await drive(page, () => Boolean(oldRead), 'Background contact refresh did not start');
  await page.getByRole('textbox', { name: 'Notas de B01', exact: true }).click();
  await drive(page, () => [...state.sessions.values()].some(session => session.portfolio === 'jose' && session.active), 'Editing session was not confirmed');
  state.holdContacts = true;
  const check = page.getByRole('checkbox', { name: 'Mañana: contactado con B01', exact: true });
  await check.click(); await drive(page, () => state.heldContacts.length > 0, 'Pending contact save was not exercised');
  assert.equal(await check.getAttribute('aria-busy'), 'true');
  assert.equal(state.contactRows.has('B012026-12-26morning'), false, 'The assertion runs before cloud confirmation');
  const saved = { userId: 'owner', clientId: 'B01', contactDate: '2026-12-26', shift: 'morning', result: 'contacted', updatedAt: '2026-12-26T15:00:00Z' };
  state.contactRows.set('B012026-12-26morning', saved);
  await state.heldContacts.shift().route.fulfill({ json: saved });
  await drive(page, () => check.isChecked(), 'Cloud confirmation did not show the saved check');
  await oldRead.fulfill({ json: [] }); await page.clock.runFor(1200);
  assert.equal(await check.isChecked(), true, 'A refresh started before editing must not erase a newer confirmed check');
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []); assert.deepEqual(state.publications, []);
  console.log('PASS late background refresh preserves a newer confirmed contact check and its pending save state');
  await context.close();
} finally { await browser.close(); }
