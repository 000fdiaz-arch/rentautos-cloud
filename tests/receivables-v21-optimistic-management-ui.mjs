import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const harness = await createDraftHarness({ realManagement: true, sundayReservations: true });
const { state } = harness;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: 'America/Panama' });
await harness.attach(context);
const pages = [await context.newPage(), await context.newPage()];
const poll = async (condition, message = 'Timed out') => {
  const until = Date.now() + 15000;
  while (!await condition()) { assert.ok(Date.now() < until, message);await new Promise(resolve => setTimeout(resolve, 30)); }
};
const unit = page => page.locator('.ar-essential-unit');
const note = (page, id) => page.getByRole('textbox', { name: 'Notas de ' + id, exact: true });
const search = async (page, id) => {
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill(id);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await poll(async () => await unit(page).textContent() === id, 'Search did not select ' + id);
  const optional = page.getByText('Registrar contacto opcional', { exact: true });
  if (await optional.count() && !await note(page, id).isVisible()) await optional.click();
};
const release = async held => {
  for (const change of held.p.p_changes) {
    assert.deepEqual(change.expected, state.records[change.id] ?? null);
    if (change.data === null) delete state.records[change.id]; else state.records[change.id] = change.data;
  }
  await held.route.fulfill({ json: null });
};
try {
  for (const page of pages) {
    page.setDefaultTimeout(15000);
    await page.clock.setFixedTime(new Date('2026-12-26T15:00:00Z'));
    await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
    await unit(page).waitFor();
  }
  await search(pages[0], 'B07');await search(pages[1], 'B07');
  for (const page of pages) {
    assert.equal(await note(page, 'B07').isEnabled(), true, 'The same collector can edit the unit in both tabs');
    assert.equal(await page.locator('[data-cxc-reservation-controls]').count(), 0);
  }
  assert.equal(state.reservationCalls.length, 0, 'Opening cards performs no reservation reads, claims or heartbeats');
  // The second tab keeps its original note baseline while the first tab saves.
  state.holdManagement = true;
  await note(pages[1], 'B07').fill('Texto pendiente en la segunda pestaña');
  await poll(() => state.heldManagement.length === 1);
  await note(pages[0], 'B07').fill('Nota confirmada de la primera pestaña');
  await poll(() => state.heldManagement.length === 2);
  state.holdManagement = false;
  await release(state.heldManagement.pop());
  await poll(() => state.records.B07.supportNote === 'Nota confirmada de la primera pestaña');
  await pages[1].getByRole('button', { name: 'Guardar y siguiente', exact: true }).click();
  await state.heldManagement.shift().route.fulfill({ status: 409, json: { code: '40001', message: 'La gestión cambió; reintenta el guardado.' } });
  await pages[1].getByText('Tu borrador: Texto pendiente en la segunda pestaña', { exact: true }).waitFor();
  assert.equal(state.records.B07.supportNote, 'Nota confirmada de la primera pestaña');
  assert.equal(await unit(pages[1]).textContent(), 'B07', 'A write conflict never advances the unit');
  await pages[1].getByRole('button', { name: 'Usar el borrador', exact: true }).click();
  await poll(() => state.records.B07.supportNote === 'Texto pendiente en la segunda pestaña');

  // Save and next waits for the actual acknowledgement, including notes typed
  // while an earlier request is in flight; double clicks do not skip a unit.
  await pages[0].getByRole('button', { name: 'Ver todas', exact: true }).click();
  if (await pages[0].getByRole('button', { name: 'Limpiar búsqueda', exact: true }).count()) await pages[0].getByRole('button', { name: 'Limpiar búsqueda', exact: true }).click();
  await poll(async () => await unit(pages[0]).textContent() !== 'B07');
  const source = await unit(pages[0]).textContent();
  const optional = pages[0].getByText('Registrar contacto opcional', { exact: true });
  if (await optional.count()) await optional.click();
  state.holdManagement = true;
  await note(pages[0], source).fill('Primera parte pendiente');
  await poll(() => state.heldManagement.length > 0);
  await note(pages[0], source).fill('Nota final escrita durante el guardado');
  await pages[0].getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de ' + source, exact: true }).check();
  await pages[0].getByRole('button', { name: 'Guardar y siguiente', exact: true }).click();
  assert.equal(await unit(pages[0]).textContent(), source);
  const saving = pages[0].getByRole('button', { name: 'Guardando…', exact: true });
  assert.equal(await saving.isDisabled(), true);
  await release(state.heldManagement.shift());
  await poll(() => state.heldManagement.length > 0);
  assert.equal(await unit(pages[0]).textContent(), source, 'A newer pending note prevents premature advancement');
  state.holdManagement = false;
  await release(state.heldManagement.shift());
  await poll(async () => await unit(pages[0]).textContent() !== source, 'Save and next did not advance');
  assert.equal(state.records[source].supportNote, 'Nota final escrita durante el guardado');

  // A rejected save keeps the unit and its text. The explicit retry confirms
  // the note; saving the last search result does not wrap back to the start.
  await search(pages[0], source);
  state.holdManagement = true;
  const retryText = 'Nota conservada después de un guardado rechazado';
  await note(pages[0], source).fill(retryText);
  await pages[0].getByRole('button', { name: 'Guardar y siguiente', exact: true }).click();
  await poll(() => state.heldManagement.length > 0);
  state.holdManagement = false;
  await state.heldManagement.shift().route.fulfill({ status: 403, json: { code: '42501', message: 'Guardado rechazado para esta prueba' } });
  await pages[0].getByText('No se pudo confirmar todo el guardado. Tus cambios pendientes se conservan; revisa el aviso y vuelve a intentarlo.', { exact: true }).waitFor();
  assert.equal(await unit(pages[0]).textContent(), source);assert.equal(await note(pages[0], source).inputValue(), retryText);
  await pages[0].getByRole('button', { name: 'Guardar y siguiente', exact: true }).click();
  await poll(() => state.records[source].supportNote === retryText);
  await pages[0].getByText('Guardado. Llegaste a la última unidad de esta lista.', { exact: true }).waitFor();
  assert.equal(await unit(pages[0]).textContent(), source);

  // A stale tab's attempted uncheck is rejected and kept as a reviewable draft.
  await search(pages[0], 'B04');await search(pages[1], 'B04');
  const key = 'B042026-12-26morning';
  state.contactRows.set(key, { userId: 'owner', clientId: 'B04', contactDate: '2026-12-26', shift: 'morning', result: 'contacted', updatedAt: '2026-12-26T15:00:01.123456Z' });
  const signal = async page => page.evaluate(() => {
    for (const listener of window.fixtureSignals ?? []) if (listener.table === 'daily_contact_attempts_cloud') listener.callback({ eventType: 'UPDATE', new: {
      user_id: 'owner', client_id: 'B04', contact_date: '2026-12-26', shift: 'morning', result: 'contacted', updated_at: '2026-12-26T15:00:01.123456Z'
    } });
  });
  await signal(pages[1]);
  const morning = pages[1].getByRole('checkbox', { name: /Mañana.*B04|B04.*Mañana/ });
  await poll(async () => await morning.isChecked(), 'The other tab did not receive the saved check');
  // The server check changed away and back since this displayed version.
  state.contactRows.get(key).updatedAt = '2026-12-26T15:00:02.234567Z';
  await morning.click();
  await pages[1].getByRole('button', { name: 'Conservar check guardado', exact: true }).waitFor();
  assert.equal(state.contactRows.get(key).result, 'contacted', 'Stale uncheck cannot erase a confirmed check');
  await pages[1].getByRole('button', { name: 'Aplicar mi cambio al check', exact: true }).click();
  await poll(() => state.contactRows.get(key).result === 'pending', 'Explicit check resolution failed');
  assert.equal(await unit(pages[1]).textContent(), 'B04');

  await pages[1].setViewportSize({ width: 390, height: 844 });
  await pages[1].screenshot({ path: 'artifacts/cxc-optimistic-management-mobile.png', fullPage: true });
  assert.ok(await pages[1].evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'The save action must fit mobile width');
  await pages[0].screenshot({ path: 'artifacts/cxc-optimistic-management-desktop.png', fullPage: true });
  assert.equal(state.reservationCalls.length, 0);
  assert.deepEqual(state.errors, []);assert.deepEqual(state.forbidden, []);
  await fs.promises.writeFile('artifacts/cxc-optimistic-management-ui.json', JSON.stringify({ passed: true, reservationCalls: 0, checks: ['same-user tabs', 'note conflict and resolution', 'save acknowledgement', 'newer in-flight typing', 'failed save and explicit retry', 'last unit', 'stale check and explicit resolution', 'mobile layout'] }, null, 2));
  console.log('PASS optimistic UI: same-unit tabs remain editable without reservation traffic; conflicts retain both notes/checks; Save and next waits for every acknowledgement and newer typing; mobile layout fits. Fixture requests only.');
} catch (error) {
  console.error(await pages[0].locator('.ar-ledger-unit-navigation').innerText().catch(() => 'No unit navigation'));
  await pages[0].screenshot({ path: 'artifacts/cxc-optimistic-management-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally { await context.close();await browser.close(); }
