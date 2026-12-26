import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
const drive = async (page, condition, message) => {
  for (let i = 0; i < 80; i++) {
    if (await condition()) return;
    await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(message);
};
try {
  for (const [actor, id, width] of [['ambar', 'A01', 1366], ['jose', 'B01', 1366], ['yomira', 'C01', 390]]) {
    state.holdManagement = false; state.draftsOffline = false; state.heldManagement.length = 0;
    const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'America/Panama' });
    contexts.push(context); await fixture.attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(15_000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    const ready = () => page.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), id);
    const note = page.getByRole('textbox', { name: 'Notas de ' + id, exact: true });
    const check = page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + id, exact: true });
    const showNote = async () => {
      if (!await note.isVisible()) await page.getByText('Registrar contacto opcional', { exact: true }).click();
    };
    const search = async () => {
      await page.getByRole('searchbox').fill(id);
      await page.getByRole('button', { name: 'Buscar', exact: true }).click(); await ready();
    };
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor); await ready(); await showNote();
    await note.fill('Nota confirmada antes de borrarla: ' + actor);
    await drive(page, () => state.records[id].supportNote?.includes(actor), 'Typing did not autosave');
    await check.check();
    await drive(page, () => state.records[id].operationalReviewChecks?.whatsAppBalancesReviewed === true, 'Checking did not autosave');
    await search(); await showNote();

    state.holdManagement = true; state.draftsOffline = true;
    await check.uncheck(); await note.fill('');
    await page.waitForFunction(id => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
      .map(([, value]) => JSON.parse(value)).some(row => {
        const ops = row.data?.sections?.workspace?.value?.changes?.[id] ?? [];
        return !row.done && ops.some(op => op.path?.[0] === 'supportNote' && op.value === '')
          && ops.some(op => op.path?.at(-1) === 'whatsAppBalancesReviewed' && op.value === false);
      }), id);
    assert.equal(state.records[id].operationalReviewChecks.whatsAppBalancesReviewed, true);
    assert.notEqual(state.records[id].supportNote, '');
    const before = state.preparations.at(-1);
    state.heldManagement.length = 0;
    await page.reload(); await ready(); await showNote();
    const prepared = state.preparations.at(-1), session = prepared.p_session_id;
    assert.equal(session, before.p_session_id);
    assert.equal(prepared.p_epoch, before.p_epoch + 1);
    assert.equal(state.reservationCalls.length, 0);
    const recovered = () => state.heldManagement.findIndex(request => request.p.session.session === session
      && request.p.next[id]?.supportNote === '' && request.p.next[id]?.operationalReviewChecks?.whatsAppBalancesReviewed === false);
    await drive(page, () => recovered() >= 0, 'Pending empty note and unchecked intent did not recover automatically');
    await showNote();
    assert.equal(await note.inputValue(), ''); assert.equal(await check.isChecked(), false);
    assert.equal(await page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true }).count(), 0);

    const request = state.heldManagement.splice(recovered(), 1)[0]; state.holdManagement = false;
    for (const [client, value] of Object.entries(request.p.next)) if (JSON.stringify(value) !== JSON.stringify(request.p.previous[client])) state.records[client] = value;
    await request.route.fulfill({ json: Object.fromEntries(Object.keys(request.p.next).map(client => [client, state.records[client] ?? null])) });
    await page.reload(); await page.locator('.ar-essential-unit').waitFor(); await search(); await showNote();
    assert.equal(await note.inputValue(), '', 'Confirmed deletion must survive another reload');
    assert.equal(await check.isChecked(), false, 'Confirmed uncheck must survive another reload');
    await context.close();
    console.log('PASS ' + actor + ': automatic save; empty note and unchecked check survive offline immediate reload, recovery without a unit reservation, cloud confirmation and a second reload');
  }
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []); assert.deepEqual(state.publications, []);
} finally { for (const context of contexts) await context.close(); await browser.close(); }
