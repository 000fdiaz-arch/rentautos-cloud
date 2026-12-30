import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

const browser = await chromium.launch();
const date = '2026-12-23';
const otherManagement = 'Hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios para limpiar.';

async function eventually(page, condition, message) {
  for (let attempt = 0; attempt < 70; attempt++) {
    await page.clock.runFor(300);
    await new Promise(resolve => setTimeout(resolve, 35));
    if (await condition()) return;
  }
  assert.fail(message);
}

try {
  for (const [actor, width, navigationOffline] of [['jose', 1366, false], ['ambar', 390, true], ['yomira', 390, false]]) {
    const fixture = await createDraftHarness({ sundayReservations: true, allPortfolios: true }), { state } = fixture;
    const contexts = [], pages = [], clearCalls = [];
    let completedPositions = 0;
    const group = actor === 'jose' ? 'B' : actor === 'yomira' ? 'C' : 'A';
    const ownGroups = actor === 'jose' ? ['B','D'] : actor === 'yomira' ? ['C','E'] : ['A','T'];
    const first = group + '01', next = group + '02';
    try {
      for (let device = 0; device < 2; device++) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'America/Panama' });
        contexts.push(context);
        await fixture.attach(context);
        if (device === 0) await context.route('**/fixture/nav/complete', route => {
          completedPositions++;
          return navigationOffline ? route.abort() : route.fallback();
        });
        await context.route('**/fixture/rpc/clear_cxc_v21_portfolio_management_protected', async route => {
          const args = route.request().postDataJSON();
          clearCalls.push(args);
          assert.equal(args.p_portfolio, actor);
          assert.equal(args.p_next, undefined);
          if ([...state.sessions].some(([id, session]) => id !== args.p_session_id && session.active && session.portfolio === actor)) {
            return route.fulfill({ status: 409, json: { code: '55P03', message: 'No puedes limpiar: hay una gestión en curso en otro equipo.' } });
          }
          // Model only the already-tested SQL clear: confirmed notes and other portfolios survive.
          assert.deepEqual(args.p_expected[first], state.records[first]);
          for (const [id, record] of Object.entries(state.records)) if (ownGroups.includes(id[0])) {
            state.records[id] = { status: 'unassigned', comment: '', updatedAt: date + 'T16:00:00Z', supportNote: record.supportNote };
          }
          state.generation = { ...state.generation, scope: state.generation.scope + 1 };
          return route.fulfill({ json: { date: args.p_date, scope: actor, revision: 1, records: state.records } });
        });
        const page = await context.newPage();
        pages.push(page);
        page.setDefaultTimeout(10000);
        await page.clock.install({ time: new Date(date + 'T15:00:00Z') });
        await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
        await eventually(page, () => page.locator('.ar-clear-management').isEnabled(), 'Idle session must allow clearing');
      }
      const [writer, clearer] = pages;
      const signal = async () => {
        await clearer.evaluate(() => {
          for (const listener of window.fixtureSignals ?? []) if (listener.table === 'cxc_v21_management_activity_cloud') listener.callback({});
        });
      };
      // A confirmation opened before the edit must still be rejected by the server guard.
      await clearer.getByRole('button', { name: 'Limpiar gestión', exact: true }).click();
      const modal = clearer.getByRole('dialog', { name: 'Limpiar gestión', exact: true });
      const confirm = modal.getByRole('button', { name: 'Limpiar gestion', exact: true });
      await modal.getByRole('textbox').fill('LIMPIAR GESTION');
      state.holdManagement = true;
      await writer.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + first, exact: true }).click();
      await eventually(writer, () => state.heldManagement.length === 1, 'GPS write must reach the server');
      assert(await writer.locator('.ar-clear-management').isDisabled(), 'Unconfirmed data must block the original device');
      await writer.locator('.ar-clear-management-reason').getByText('Termina y guarda la gestión actual antes de limpiar.', { exact: true }).waitFor();
      const before = structuredClone(state.records);
      await confirm.click();
      await clearer.getByText('No puedes limpiar: hay una gestión en curso en otro equipo.', { exact: true }).waitFor();
      assert.deepEqual(state.records, before, 'A rejected clear must preserve all data');
      await signal();
      await clearer.getByText(otherManagement, { exact: true }).first().waitFor();
      assert(await confirm.isDisabled());

      // A failed write remains protected until its explicit retry is confirmed.
      await state.heldManagement.shift().route.fulfill({ status: 503, json: { code: 'offline', message: 'Guardado interrumpido' } });
      await writer.getByRole('button', { name: 'Reintentar guardado', exact: true }).first().waitFor();
      await writer.locator('.ar-essential-client-name').click();
      await writer.clock.runFor(2500);
      await signal();
      assert(await confirm.isDisabled(), 'Failed saves must keep the other device blocked');
      await writer.getByRole('button', { name: 'Reintentar guardado', exact: true }).first().click();
      await eventually(writer, () => state.heldManagement.length === 1, 'Retry must reach the server');
      const saved = state.heldManagement.shift();
      for (const [id, value] of Object.entries(saved.p.next)) if (JSON.stringify(value) !== JSON.stringify(saved.p.previous[id])) state.records[id] = value;
      await saved.route.fulfill({ json: Object.fromEntries(Object.keys(saved.p.next).map(id => [id, state.records[id] ?? null])) });
      await writer.waitForFunction(id => document.querySelector('.ar-essential-unit')?.textContent === id, next);
      // Keyboard focus alone must not keep a completed write protected forever.
      await writer.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + next, exact: true }).focus();
      await eventually(writer, () => [...state.sessions.values()].every(session => !session.active), 'Saved navigation must release the activity lease');
      assert.equal(await writer.evaluate(() => document.activeElement?.getAttribute('type')), 'checkbox');
      assert(completedPositions > 0, 'Acknowledging a saved unit must not wait for the next GPS review');
      assert(await writer.getByRole('button', { name: 'Siguiente', exact: true }).isDisabled(), 'The next unreviewed unit must retain its navigation guard');
      if (navigationOffline) {
        assert([...state.drafts.values()].some(draft => !draft.done && draft.data.sections.workspace?.value.navigationOnly), 'Offline position must remain recoverable');
      } else {
        await eventually(writer, () => ![...state.drafts.values()].some(draft => !draft.done), 'Confirmed navigation must resolve its draft');
      }
      await clearer.evaluate(({ id, record }) => {
        for (const listener of window.fixtureSignals ?? []) if (listener.table === 'street_management_items_cloud') {
          listener.callback({ eventType: 'UPDATE', new: { client_id: id, data: record } });
        }
      }, { id: first, record: state.records[first] });
      await signal();
      await eventually(clearer, () => confirm.isEnabled(), 'The second device must unlock after data is confirmed, even if position sync fails');
      const otherPortfolio = Object.fromEntries(Object.entries(state.records).filter(([id]) => !ownGroups.includes(id[0])));
      await confirm.click();
      await modal.waitFor({ state: 'detached' });
      assert.equal(clearCalls.length, 2, 'Only the stale rejected clear and the confirmed clear were sent');
      assert.equal(state.records[first].status, 'unassigned');
      assert.equal(state.records[first].supportNote, before[first].supportNote);
      assert.deepEqual(Object.fromEntries(Object.entries(state.records).filter(([id]) => !ownGroups.includes(id[0]))), otherPortfolio);
      assert.deepEqual(state.errors, []);
      assert.deepEqual(state.forbidden, []);
      console.log(`PASS ${actor} ${width}px: pending/failed GPS save blocks both devices; saved auto-advance releases the session; ${navigationOffline ? 'offline' : 'confirmed'} position sync allows clear; notes and other portfolio preserved.`);
    } finally {
      for (const context of contexts) await context.close();
    }
  }
} finally {
  await browser.close();
}
