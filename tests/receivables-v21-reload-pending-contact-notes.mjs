import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true, allDue: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
for (const record of Object.values(state.records)) record.status = 'pending';
const cases = [{ actor: 'ambar', group: 'A', width: 1366 }, { actor: 'jose', group: 'B', width: 1366 }, { actor: 'yomira', group: 'C', width: 390 }];
const ready = (page, id) => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
const drive = async (page, condition, message) => {
  for (let attempt = 0; attempt < 70; attempt++) {
    if (await condition()) return;
    await page.clock.runFor(300); await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(message);
};
try {
  for (const test of cases.filter(test => !process.env.CXC_ACTOR || test.actor === process.env.CXC_ACTOR)) {
    const context = await browser.newContext({ viewport: { width: test.width, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context); await fixture.attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(12_000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + test.actor);
    const id = test.group + '01', note = () => page.getByRole('textbox', { name: 'Notas de ' + id, exact: true });
    await ready(page, id);
    state.holdManagement = true; state.holdContacts = true; state.draftsOffline = true;
    state.heldManagement.length = 0; state.heldContacts.length = 0;
    await note().click();
    await drive(page, () => [...state.sessions.values()].some(session => session.active && session.portfolio === test.actor), 'Editing session was not confirmed');
    const initial = 'Primera parte en tránsito de ' + test.actor;
    await note().fill(initial);
    assert.equal(await note().inputValue(), initial);
    await drive(page, () => state.heldManagement.length === 1, 'Initial note did not enter the in-flight save');
    const obsolete = state.heldManagement[0];
    assert.equal(obsolete.p.next[id].supportNote, initial);
    const final = 'Última nota de ' + test.actor + ' escrita con otro guardado pendiente';
    await note().fill(final);
    await page.getByRole('checkbox', { name: 'Mañana: contactado con ' + id, exact: true }).click();
    await drive(page, () => state.heldContacts.length === 1, 'Contact did not enter the in-flight save');
    const before = state.preparations.at(-1);
    await page.waitForFunction(({ id, text }) => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
      .map(([, value]) => JSON.parse(value)).some(row => !row.done && JSON.stringify(row.data).includes(text)
        && row.data.sections.workspace?.value?.contacts?.some(contact => contact.clientId === id && contact.date === '2026-12-26' && contact.shift === 'morning' && contact.result === 'contacted')), { id, text: final });
    assert.notEqual(state.records[id].supportNote, final);
    assert.equal(state.contactRows.has(id + '2026-12-26morning'), false);
    state.heldManagement.length = 0; state.heldContacts.length = 0;
    await page.reload(); await ready(page, id);
    const prepared = state.preparations.at(-1), session = prepared.p_session_id;
    assert.equal(session, before.p_session_id);
    assert.equal(prepared.p_epoch, before.p_epoch + 1);
    assert.equal(state.reservationCalls.length, 0);
    const chooser = page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true });
    await drive(page, async () => await note().inputValue() === final, 'Latest note must recover automatically');
    assert.equal(await chooser.count(), 0, 'No manual recovery is needed');
    await ready(page, id);
    assert.equal(await note().inputValue(), final, 'Latest typing survives the older in-flight note request');
    const newContact = () => state.heldContacts.findIndex(row => row.p.session.session === session);
    const newManagement = () => state.heldManagement.findIndex(row => row.p.session.session === session && row.p.next[id]?.supportNote === final);
    await drive(page, () => newContact() >= 0 && newManagement() >= 0, 'Both pending operations must recover without a unit reservation');
    const contact = state.heldContacts.splice(newContact(), 1)[0], management = state.heldManagement.splice(newManagement(), 1)[0];
    assert.equal(contact.p.clientId, id); assert.equal(contact.p.date, '2026-12-26');
    assert.equal(contact.p.shift, 'morning'); assert.equal(contact.p.result, 'contacted');
    assert.equal(contact.p.session.reservationId, undefined);
    assert.equal(management.p.session.reservationId, undefined);
    assert.equal(management.p.next[id].supportNote, final);
    state.holdManagement = false; state.holdContacts = false;
    for (const [client, value] of Object.entries(management.p.next)) if (JSON.stringify(value) !== JSON.stringify(management.p.previous[client])) state.records[client] = value;
    await management.route.fulfill({ json: Object.fromEntries(Object.keys(management.p.next).map(client => [client, state.records[client] ?? null])) });
    const row = { userId: 'owner', clientId: id, contactDate: contact.p.date, shift: contact.p.shift, result: contact.p.result, updatedAt: '2026-12-26T15:00:00Z' };
    state.contactRows.set(id + row.contactDate + row.shift, row); await contact.route.fulfill({ json: row });
    await drive(page, () => state.records[id].supportNote === final && state.contactRows.get(id + '2026-12-26morning')?.result === 'contacted', 'Recovered values must be confirmed');
    await page.reload(); await page.locator('.ar-essential-unit').waitFor();
    await drive(page, () => page.locator('.cxc-draft-workspace').evaluate(element => !element.inert), 'Confirmed recovery did not finish before consultation');
    await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(id);
    await page.getByRole('button', { name: 'Buscar', exact: true }).click(); await ready(page, id);
    assert.equal(await note().inputValue(), final);
    assert.equal(await page.getByRole('checkbox', { name: 'Mañana: contactado con ' + id, exact: true }).isChecked(), true);
    await context.close();
    console.log('PASS ' + test.actor + ': automatic contact/note recovery retains date, shift and latest typing without unit reservations, and persists after another reload without recovery buttons');
  }
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
} catch (error) {
  for (const context of contexts) for (const page of context.pages()) console.error(JSON.stringify({ body: (await page.locator('body').innerText().catch(() => '')).slice(-2800), heldContacts: state.heldContacts.map(row => row.p), heldNotes: state.heldManagement.map(row => ({ session: row.p.session })) }));
  throw error;
} finally { for (const context of contexts) await context.close(); await browser.close(); }
