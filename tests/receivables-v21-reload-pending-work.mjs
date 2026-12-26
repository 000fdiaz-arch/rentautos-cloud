import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
const cases = [{ actor: 'ambar', group: 'A', width: 1366 }, { actor: 'jose', group: 'B', width: 1366 }, { actor: 'yomira', group: 'C', width: 390 }];
const ready = (page, id) => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
const note = (page, id) => page.getByRole('textbox', { name: 'Notas de ' + id, exact: true });
const check = (page, id) => page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + id, exact: true });
const drive = async (page, condition, message) => {
  for (let attempt = 0; attempt < 70; attempt++) {
    if (await condition()) return;
    await page.clock.runFor(300); await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(message);
};
const search = async (page, id) => {
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(id);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click(); await ready(page, id);
};
const showNote = async (page, id) => {
  if (!await note(page, id).isVisible()) await page.getByText('Registrar contacto opcional', { exact: true }).click();
  await note(page, id).waitFor();
};
const copies = (page, text) => page.evaluate(text => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
  .map(([, value]) => JSON.parse(value)).filter(row => !row.done && JSON.stringify(row.data).includes(text)), text);

try {
  for (const test of cases) {
    state.draftsOffline = false; state.holdManagement = false;
    const context = await browser.newContext({ viewport: { width: test.width, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context); await fixture.attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(12_000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + test.actor);
    const savedId = test.group + '01', pendingId = test.group + '02';
    await ready(page, savedId); await showNote(page, savedId);
    const savedNote = 'Nota confirmada de ' + test.actor;
    await note(page, savedId).fill(savedNote);
    await drive(page, () => state.records[savedId].supportNote === savedNote, 'Saved note was not confirmed');
    await check(page, savedId).click();
    await drive(page, () => state.records[savedId].operationalReviewChecks?.whatsAppBalancesReviewed === true, 'Saved balance check was not confirmed');
    await search(page, savedId); await page.reload(); await page.locator('.ar-essential-unit').waitFor();
    await search(page, savedId); await showNote(page, savedId);
    assert.equal(await note(page, savedId).inputValue(), savedNote);
    assert.equal(await check(page, savedId).isChecked(), true);

    await search(page, pendingId); await showNote(page, pendingId);
    state.holdManagement = true; state.draftsOffline = true;
    const pendingNote = 'Última nota pendiente de ' + test.actor + ' antes de recargar';
    await note(page, pendingId).fill(pendingNote);
    await check(page, pendingId).click();
    await page.waitForFunction(({ text, id }) => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
      .map(([, value]) => JSON.parse(value)).some(row => !row.done && JSON.stringify(row.data).includes(text)
        && row.data.sections.workspace?.value?.changes?.[id]?.some(op => op.path?.at(-1) === 'whatsAppBalancesReviewed' && op.value === true)), { text: pendingNote, id: pendingId });
    const before = await copies(page, pendingNote), oldPreparation = state.preparations.at(-1);
    assert.ok(before.length);
    assert.notEqual(state.records[pendingId].supportNote, pendingNote);
    assert.notEqual(state.records[pendingId].operationalReviewChecks?.whatsAppBalancesReviewed, true);
    state.heldManagement.length = 0;
    // Reload immediately: no debounce or successful backup is needed for safety.
    await page.reload(); await page.locator('.ar-sunday-reservation-fields:enabled').waitFor();
    const after = await copies(page, pendingNote);
    assert.ok(after.some(row => before.some(old => old.id === row.id)), 'Original pending copy survives the reload');
    const chooser = page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true });
    await page.waitForFunction(({ id, text }) => document.querySelector(`textarea[aria-label="Notas de ${id}"]`)?.value === text
      || [...document.querySelectorAll('textarea,input')].some(input => input.getAttribute('aria-label') === 'Notas de ' + id && input.value === text), { id: pendingId, text: pendingNote });
    assert.equal(await chooser.count(), 0, 'Reload restores the draft without the manual recovery dialog');
    await ready(page, pendingId); await showNote(page, pendingId);
    assert.equal(await note(page, pendingId).inputValue(), pendingNote, 'Pending note is restored exactly');
    assert.equal(await check(page, pendingId).isChecked(), true, 'Pending balance check is restored');
    const session = state.preparations.at(-1).p_session_id;
    assert.equal(session, oldPreparation.p_session_id);
    assert.equal(state.preparations.at(-1).p_epoch, oldPreparation.p_epoch + 1);
    const freshRequest = () => state.heldManagement.findIndex(row => row.p.session.session === session && row.p.next[pendingId]?.supportNote === pendingNote);
    await drive(page, () => freshRequest() >= 0, 'Recovered work did not request a confirmed save');
    const request = state.heldManagement.splice(freshRequest(), 1)[0];
    assert.equal(request.p.session.reservationId, undefined, 'Recovery does not reserve the unit');
    state.holdManagement = false;
    for (const [id, value] of Object.entries(request.p.next)) if (JSON.stringify(value) !== JSON.stringify(request.p.previous[id])) state.records[id] = value;
    await request.route.fulfill({ json: Object.fromEntries(Object.keys(request.p.next).map(id => [id, state.records[id] ?? null])) });
    await drive(page, () => state.records[pendingId].supportNote === pendingNote && state.records[pendingId].operationalReviewChecks?.whatsAppBalancesReviewed === true, 'Recovered work was not confirmed');
    assert.equal(before[0].actor, draftActors[test.actor]);
    await context.close();
    console.log('PASS ' + test.actor + ': automatic reload restores pending balance checks and notes without recovery buttons or unit reservations, even with backup offline');
  }
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
} catch (error) {
  for (const context of contexts) for (const page of context.pages()) console.error(JSON.stringify({ body: (await page.locator('body').innerText().catch(() => '')).slice(-2800), drafts: (await copies(page, 'pendiente').catch(() => [])).map(row => ({ id: row.id, sections: row.data.sections })) }));
  throw error;
} finally { for (const context of contexts) await context.close(); await browser.close(); }
