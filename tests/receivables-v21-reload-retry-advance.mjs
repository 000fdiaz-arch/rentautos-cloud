import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const browser = await chromium.launch(), results = [];
const drive = async (page, condition, label) => {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await condition()) return;
    await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(label);
};
try {
  for (const kind of ['review', 'contact']) for (const [actor, unit] of [['ambar', 'A01'], ['jose', 'B01'], ['yomira', 'C01']]) {
    const { state, attach } = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true, allDue: kind === 'contact' });
    for (const record of Object.values(state.records)) record.status = 'pending';
    const context = await browser.newContext({ timezoneId: 'America/Panama', viewport: { width: actor === 'yomira' ? 390 : 1366, height: 844 } });
    await attach(context); const page = await context.newPage(); page.setDefaultTimeout(15000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    const ready = () => page.waitForFunction(unit => document.querySelector('.ar-essential-unit')?.textContent === unit
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), unit);
    await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor); await ready();
    state.draftsOffline = true; state.holdManagement = true; state.holdContacts = true; state.holdAdvance = true;
    const note = page.getByRole('textbox', { name: 'Notas de ' + unit, exact: true });
    const text = 'Nota pendiente tras fallo y recarga de ' + actor;
    const checkbox = kind === 'contact' ? page.getByRole('checkbox', { name: 'Mañana: contactado con ' + unit, exact: true })
      : page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + unit, exact: true });
    if (kind === 'review') {
      await page.getByText('Registrar contacto opcional', { exact: true }).click();
      await note.fill(text);
    }
    await checkbox.click();
    const held = kind === 'contact' ? state.heldContacts : state.heldManagement;
    await drive(page, () => held.length > 0, 'Initial save was not requested');
    await held.shift().route.fulfill({ status: 503, json: { code: '08006', message: 'Fallo controlado antes de recargar' } });
    const retry = page.getByRole('button', { name: kind === 'contact' ? new RegExp('^Reintentar guardado de ' + unit + '.*Mañana') : 'Reintentar guardado', exact: kind !== 'contact' });
    await drive(page, async () => {
      while (held.length) await held.shift().route.fulfill({ status: 503, json: { code: '08006', message: 'Fallo controlado antes de recargar' } });
      return await retry.isVisible();
    }, 'Initial failure did not show its retry');
    const previousLease = state.leases.get(unit).lease_id;
    assert.equal(state.advanceCalls.length, 0);
    held.length = 0;
    await page.reload(); await ready();
    await drive(page, () => held.some(request => request.p.session.reservationId === state.leases.get(unit)?.lease_id), 'Pending work was not automatically recovered');
    if (kind === 'review') assert.equal(await note.inputValue(), text);
    assert.equal(await page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true }).count(), 0);
    assert.notEqual(state.leases.get(unit).lease_id, previousLease);
    const recoveredLease = state.leases.get(unit).lease_id;
    const recovered = held.splice(held.findIndex(request => request.p.session.reservationId === recoveredLease), 1)[0]; assert.equal(recovered.p.session.reservationId, recoveredLease);
    await recovered.route.fulfill({ status: 503, json: { code: '08006', message: 'El guardado sigue fallando tras recargar' } });
    await retry.waitFor(); await page.clock.runFor(6000);
    assert.equal(await page.locator('.ar-essential-unit').innerText(), unit);
    assert.equal(state.advanceCalls.length, 0);
    if (kind === 'review') { assert.equal(await note.inputValue(), text); assert.equal(await checkbox.isChecked(), true); }
    const claimsBefore = state.reservationCalls.filter(call => call.p_action === 'claim').length;
    await retry.click(); await drive(page, () => held.some(request => request.p.session.reservationId === recoveredLease), 'Explicit retry after reload did not save');
    const repeated = held.splice(held.findIndex(request => request.p.session.reservationId === recoveredLease), 1)[0];
    assert.equal(repeated.p.session.reservationId, recoveredLease);
    if (kind === 'contact') assert.deepEqual(repeated.p, recovered.p);
    else { assert.equal(repeated.p.next[unit].supportNote, text); assert.equal(repeated.p.next[unit].operationalReviewChecks?.whatsAppBalancesReviewed, true); }
    assert.equal(state.reservationCalls.filter(call => call.p_action === 'claim').length, claimsBefore);
    assert.equal(state.leases.get(unit).lease_id, recoveredLease);
    assert.equal(state.advanceCalls.length, 0);
    if (kind === 'review') {
      for (const [id, value] of Object.entries(repeated.p.next)) if (JSON.stringify(value) !== JSON.stringify(repeated.p.previous[id])) state.records[id] = value;
      await repeated.route.fulfill({ json: Object.fromEntries(Object.keys(repeated.p.next).map(id => [id, state.records[id] ?? null])) });
      await drive(page, () => state.records[unit].supportNote === text && state.records[unit].operationalReviewChecks?.whatsAppBalancesReviewed === true, 'Recovered note/check was not confirmed');
    } else {
      const p = repeated.p, receipt = { userId: 'owner', clientId: p.clientId, contactDate: p.date, shift: p.shift, result: p.result, updatedAt: '2026-12-26T15:00:00Z' };
      state.contactRows.set(p.clientId + p.date + p.shift, receipt); await repeated.route.fulfill({ json: receipt });
      await retry.waitFor({ state: 'detached' }); assert.equal(await checkbox.isChecked(), true);
    }
    await drive(page, () => state.heldAdvance.length === 1, 'Confirmed retry after reload must automatically advance');
    assert.equal(await page.locator('.ar-essential-unit').innerText(), unit, 'Do not move before the next automatic reservation is acknowledged');
    const advanced = state.heldAdvance.shift(), next = unit.slice(0, 1) + '02';
    assert.equal(advanced.result.reservation.client_id, next);
    assert.equal(state.advanceCalls.length, 1);
    assert.ok(state.advanceCalls[0].p_candidate_client_ids.every(id => ({ ambar: ['A','T'], jose: ['B','D'], yomira: ['C','E'] })[actor].includes(id[0])));
    await advanced.route.fulfill({ json: advanced.result });
    await page.waitForFunction(next => document.querySelector('.ar-essential-unit')?.textContent === next
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'), next);
    await page.clock.runFor(1000); assert.equal(state.advanceCalls.length, 1, 'Advance exactly once');
    assert.equal(await page.getByRole('button', { name: /Reservar y trabajar|Liberar auto|Reintentar reserva/ }).count(), 0);
    assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
    results.push({ actor, kind, failedSaveReloadRetainsWork: true, freshLeaseAutomatic: true, explicitRetryUsesRecoveredLease: true, noManualReservation: true, automaticAdvanceAfterRetry: true, nextLeaseAcknowledged: true, candidatesInOwnPortfolio: true });
    console.log('PASS ' + actor + ' ' + kind + ': failed save, reload, another failure and retry advance once after ACK to the next auto in the same portfolio without reserving');
    await context.close();
  }
  {
    const { state, attach } = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
    state.records.B01.status = 'pending';
    const context = await browser.newContext({ timezoneId: 'America/Panama' }); await attach(context);
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
    await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
    const ready = () => page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
    await ready(); state.holdManagement = true; state.holdAdvance = true; state.draftsOffline = true;
    await page.getByText('Registrar contacto opcional', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Notas de B01', exact: true }).fill('Nota pendiente del equipo original');
    await page.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de B01', exact: true }).click();
    const retry = page.getByRole('button', { name: 'Reintentar guardado', exact: true });
    await drive(page, async () => {
      while (state.heldManagement.length) await state.heldManagement.shift().route.fulfill({ status: 503, json: { code: '08006', message: 'Fallo controlado' } });
      return await retry.isVisible();
    }, 'Initial conflicting case save did not fail');
    state.heldManagement.length = 0;
    state.records.B01 = { ...state.records.B01, supportNote: 'Nota nueva guardada en otro equipo', supportNoteUpdatedAt: '2026-12-26T14:00:00Z' };
    await page.reload(); await ready();
    const conflict = page.getByRole('region', { name: 'Cambio pendiente de B01', exact: true });
    await conflict.getByText('Tu borrador: Nota pendiente del equipo original', { exact: true }).waitFor();
    const token = state.leases.get('B01').lease_id;
    await drive(page, () => state.heldManagement.some(request => request.p.session.reservationId === token), 'Recovered review not received');
    const request = state.heldManagement.splice(state.heldManagement.findIndex(request => request.p.session.reservationId === token), 1)[0];
    for (const [id, value] of Object.entries(request.p.next)) if (JSON.stringify(value) !== JSON.stringify(request.p.previous[id])) state.records[id] = value;
    await request.route.fulfill({ json: Object.fromEntries(Object.keys(request.p.next).map(id => [id, state.records[id] ?? null])) });
    await page.clock.runFor(3000);
    assert.equal(state.advanceCalls.length, 0, 'A confirmed check must not skip an unresolved recovered note conflict');
    assert.equal(await page.locator('.ar-essential-unit').innerText(), 'B01');
    assert.equal(state.records.B01.supportNote, 'Nota nueva guardada en otro equipo');
    await conflict.getByRole('button', { name: 'Conservar lo guardado', exact: true }).click();
    await drive(page, () => state.heldAdvance.length === 1, 'Resolved conflict should resume the confirmed recovered advance');
    const advance = state.heldAdvance.shift(); assert.equal(advance.result.reservation.client_id, 'B02');
    await advance.route.fulfill({ json: advance.result });
    await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B02'
      && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
    assert.equal(state.advanceCalls.length, 1); assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
    results.push({ actor: 'jose', kind: 'conflict', waitsForExplicitConflictResolution: true, newerNotePreserved: true, automaticAdvanceAfterResolution: true });
    await context.close(); console.log('PASS recovered conflict: confirmed review waits for note conflict resolution, preserves the newer note, then advances once.');
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(import.meta.dirname, '../artifacts/cxc-reload-retry-advance-fixture-results.json'), JSON.stringify({ passed: true, results }, null, 2));
