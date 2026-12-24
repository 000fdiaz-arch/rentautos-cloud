import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness(), browser = await chromium.launch({ headless: true });
let failure = { code: '42501', message: 'Temporary test rejection' }, writes = 0, acquisitions = 0;
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Panama' });
  await fixture.attach(context);
  await context.route('**/fixture/activity', async route => {
    if (route.request().postDataJSON().active === true) acquisitions++;
    return route.fallback();
  });
  await context.route('**/fixture/contact', async route => {
    writes++;
    if (failure) { const error = failure; failure = null; return route.fulfill({ status: 409, json: error }); }
    return route.fallback();
  });
  const page = await context.newPage();
  await page.clock.install({ time: new Date('2026-12-19T18:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Ver todas', exact: true }).click();
  await page.getByText('Registrar contacto opcional', { exact: true }).click();
  const checkbox = page.getByRole('checkbox', { name: 'Mañana: contactado con B01', exact: true });
  await checkbox.click();
  const errorText = 'No se pudo guardar el contacto de B01 · Cliente B01 en la nube. El cambio sigue pendiente; pulsa «Reintentar guardado».';
  await page.getByText(errorText, { exact: true }).waitFor();
  const retry = page.getByRole('button', { name: 'Reintentar guardado de B01 · Cliente B01, Mañana, 19 dic 2026', exact: true });
  await retry.click(); await retry.waitFor({ state: 'detached' });
  assert.equal(await page.getByText(errorText, { exact: true }).count(), 0, 'A successful retry removes its obsolete error');
  assert.equal(await checkbox.isChecked(), true);

  failure = { code: '55000', message: 'No se pudo confirmar la gestión en curso.' };
  const before = acquisitions, beforeWrites = writes;
  await checkbox.click();
  await page.getByText('Hay registros de contacto pendientes de guardar en la nube.', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(writes, beforeWrites + 2, 'An expired lease receives one guarded retry');
  assert.equal(acquisitions, before + 1, 'The retry reacquires the lease despite its local cached deadline');
  assert.equal(await checkbox.isChecked(), false);

  failure = { code: '40001', message: 'La gestión se reinició en otro equipo.' };
  const resetWrites = writes, resetAcquisitions = acquisitions;
  await checkbox.click(); await page.getByText(errorText, { exact: true }).waitFor();
  assert.equal(writes, resetWrites + 1); assert.equal(acquisitions, resetAcquisitions);
  assert.equal(await retry.isVisible(), true, 'A reset rejection keeps the draft pending for explicit review');
  assert.equal(await checkbox.isChecked(), false);

  fixture.state.generation = { all: 0, scope: 1 };
  failure = { code: '55000', message: 'Expired lease after another device cleared the portfolio' };
  const fencedWrites = writes, fencedAcquisitions = acquisitions;
  await retry.click(); await page.getByText(errorText, { exact: true }).waitFor();
  assert.equal(writes, fencedWrites + 1, 'Lease recovery cannot write again after discovering a reset');
  assert.equal(acquisitions, fencedAcquisitions, 'An active pending edit never adopts the new reset generation automatically');
  assert.equal(await retry.isVisible(), true); assert.equal(await checkbox.isChecked(), false);
  assert.deepEqual(fixture.state.errors, []); assert.deepEqual(fixture.state.forbidden, []);
  console.log('PASS mobile contact recovery: stale error cleared, real guard renews expired lease once, reset rejection stays pending and never changes the confirmed checkbox. Mock requests only.');
} finally { await browser.close(); }
