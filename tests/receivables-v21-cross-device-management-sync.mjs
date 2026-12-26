import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const contactsMode = process.argv.includes('--contacts');
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true, allDue: contactsMode });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
if (contactsMode) for (const record of Object.values(state.records)) record.status = 'pending';
const drive = async (page, condition, message) => {
  for (let i = 0; i < 85; i++) {
    if (await condition()) return;
    await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(message);
};
const open = async (actor, id, readonly = false) => {
  const context = await browser.newContext({ viewport: { width: readonly ? 390 : 1366, height: 844 }, timezoneId: 'America/Panama' });
  contexts.push(context); await fixture.attach(context);
  await context.addInitScript(() => { if (location.hostname === '127.0.0.1') window.initialDraftCount = Object.keys(localStorage).filter(key => key.startsWith('cxc.v21.draft.v1:')).length; });
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor + (readonly ? '&readonly' : ''));
  await page.locator('.ar-essential-unit').waitFor();
  await page.getByRole('searchbox').fill(id); await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id, id);
  if (!readonly) await page.locator('.ar-sunday-reservation-fields:enabled').waitFor();
  return page;
};
const note = (page, id) => page.locator(`textarea[aria-label="Notas de ${id}"]`);
const check = (page, id) => page.getByRole('checkbox', { name: contactsMode ? 'Mañana: contactado con ' + id : 'Saldos revisados en el grupo de WhatsApp de ' + id, exact: true });
const broadcast = (page, table, payload) => page.evaluate(({ table, payload }) => {
  for (const signal of window.fixtureSignals ?? []) if (signal.table === table) signal.callback(payload);
}, { table, payload });
try {
  for (const [actor, id] of [['ambar', 'A01'], ['jose', 'B01'], ['yomira', 'C01']]) {
    state.holdManagement = false; state.heldManagement.length = 0;
    const producer = await open(actor, id), observer = await open(actor, id, true);
    assert.equal(await observer.evaluate(() => window.initialDraftCount), 0);
    if (!contactsMode) await producer.getByText('Registrar contacto opcional', { exact: true }).click();
    await producer.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).click();
    await drive(producer, () => [...state.sessions.values()].some(session => session.portfolio === actor && session.active), 'Editing session was not confirmed');
    const text = 'Nota sincronizada entre equipos: ' + actor;
    await producer.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).fill(text);
    await drive(producer, () => state.records[id].supportNote === text, 'Automatic note save was not confirmed');
    await check(producer, id).check();
    await drive(producer, () => contactsMode ? state.contactRows.get(id + '2026-12-26morning')?.result === 'contacted'
      : state.records[id].operationalReviewChecks?.whatsAppBalancesReviewed === true, 'Automatic check save was not confirmed');
    await broadcast(observer, 'street_management_items_cloud', { eventType: 'UPDATE', new: { user_id: 'owner', client_id: id, data: state.records[id] } });
    if (contactsMode) await broadcast(observer, 'daily_contact_attempts_cloud', { eventType: 'INSERT', new: {
      user_id: 'owner', client_id: id, contact_date: '2026-12-26', shift: 'morning', result: 'contacted', updated_at: '2026-12-26T15:00:00Z' } });
    await drive(observer, async () => await note(observer, id).inputValue() === text && await check(observer, id).isChecked(), 'Another open device did not receive the confirmed check and note');
    const fresh = await open(actor, id, true);
    await drive(fresh, async () => await note(fresh, id).inputValue() === text && await check(fresh, id).isChecked(), 'A fresh device could not hydrate confirmed management from the cloud');
    assert.equal(await fresh.evaluate(() => window.initialDraftCount), 0);

    // Drop the realtime event: reconnect/focus must recover committed changes.
    const missedText = 'Cambio confirmado mientras otro equipo estaba desconectado: ' + actor;
    state.records[id] = { ...state.records[id], supportNote: missedText, supportNoteUpdatedAt: '2026-12-26T15:01:00Z', updatedAt: '2026-12-26T15:01:00Z',
      operationalReviewChecks: { ...state.records[id].operationalReviewChecks, whatsAppBalancesReviewed: false } };
    if (contactsMode) state.contactRows.set(id + '2026-12-26morning', { ...state.contactRows.get(id + '2026-12-26morning'), result: 'pending', updatedAt: '2026-12-26T15:01:00Z' });
    await observer.evaluate(() => window.dispatchEvent(new Event('online')));
    await drive(observer, async () => await note(observer, id).inputValue() === missedText && !await check(observer, id).isChecked(), 'Reconnect did not recover a missed note/check update');
    await fresh.evaluate(() => window.dispatchEvent(new Event('focus')));
    await drive(fresh, async () => await note(fresh, id).inputValue() === missedText && !await check(fresh, id).isChecked(), 'Returning to an old device did not refresh confirmed management');
    // A completed unit releases its lease; reopen it through another unit
    // before starting the next edit, as an operator would.
    for (const unit of [id.slice(0, 1) + '02', id]) {
      await producer.getByRole('searchbox').fill(unit); await producer.getByRole('button', { name: 'Buscar', exact: true }).click();
      await producer.waitForFunction(unit => document.querySelector('.ar-essential-unit')?.textContent === unit
        && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), unit);
    }
    if (!await producer.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).isVisible())
      await producer.getByText('Registrar contacto opcional', { exact: true }).click();
    state.holdManagement = true;
    const localText = 'Trabajo local pendiente que no debe reemplazar la sincronización: ' + actor;
    await producer.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).click();
    await drive(producer, () => [...state.sessions.values()].some(session => session.portfolio === actor && session.active), 'Second editing session was not confirmed');
    await producer.getByRole('textbox', { name: 'Notas de ' + id, exact: true }).fill(localText);
    await drive(producer, () => state.heldManagement.length > 0, 'Pending local save was not exercised');
    await broadcast(producer, 'street_management_items_cloud', { eventType: 'UPDATE', new: { user_id: 'owner', client_id: id, data: state.records[id] } });
    await producer.evaluate(() => window.dispatchEvent(new Event('online')));
    await producer.clock.runFor(1500);
    assert.equal(await note(producer, id).inputValue(), localText, 'Refreshing another device must not erase an unfinished local note');
    for (const page of [producer, observer, fresh]) await page.context().close();
    console.log('PASS ' + actor + (contactsMode ? ' contacts' : ' balance review') + ': independent devices receive confirmed notes/checks through realtime, fresh cloud reads, reconnect and focus; unfinished local notes remain protected');
  }
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []); assert.deepEqual(state.publications, []);
} catch (error) {
  for (const context of contexts) for (const page of context.pages()) console.error((await page.locator('body').innerText().catch(() => '')).slice(-1500));
  throw error;
} finally { for (const context of contexts) await context.close(); await browser.close(); }
