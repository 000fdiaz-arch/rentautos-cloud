import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
const text = 'Última nota pendiente que se respalda al volver la conexión';
const open = async (storageState, query = '') => {
  const context = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, timezoneId: 'America/Panama' });
  contexts.push(context); await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(15_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose' + query);
  return page;
};
try {
  const producer = await open();
  await producer.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
    && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
  await producer.getByText('Registrar contacto opcional', { exact: true }).click();
  const confirmed = structuredClone(state.records.B01);
  state.holdManagement = true; state.draftsOffline = true;
  await producer.getByRole('textbox', { name: 'Notas de B01', exact: true }).fill(text);
  await producer.waitForFunction(text => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
    .map(([, value]) => JSON.parse(value)).some(row => !row.done && JSON.stringify(row.data).includes(text)), text);
  const copy = await producer.evaluate(text => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
    .map(([, value]) => JSON.parse(value)).find(row => !row.done && JSON.stringify(row.data).includes(text)), text);
  const storage = await producer.context().storageState(); await producer.context().close();
  const writesBefore = state.managementWrites.length;
  const reopened = await open(storage, '&backupOnly=1');
  await reopened.getByText('Otra pantalla de la aplicación', { exact: true }).waitFor();
  assert.equal([...state.drafts.values()].some(row => row.id === copy.id), false);
  state.draftsOffline = false;
  await reopened.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 80 && ![...state.drafts.values()].some(row => row.id === copy.id); i++) {
    await reopened.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25));
  }
  const saved = [...state.drafts.values()].find(row => row.id === copy.id);
  assert.ok(saved, 'Reconnection must back up the durable local copy without reopening management');
  assert.equal(saved.sequence, copy.sequence); assert.equal(saved.actor, copy.actor);
  assert.ok(JSON.stringify(saved.data).includes(text));
  assert.deepEqual(state.records.B01, confirmed);
  assert.equal(state.managementWrites.length, writesBefore, 'Backup cannot apply management changes by itself');
  const acknowledgedWrites = state.backupWrites;
  await reopened.clock.runFor(16_000);
  assert.equal(state.backupWrites, acknowledgedWrites, 'Confirmed backup is not repeatedly uploaded');
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  assert.deepEqual(state.contacts, []); assert.deepEqual(state.publications, []);
  console.log('PASS autosave backup: pending latest note survives closing, automatically backs up on reconnect from another app page, retains its exact version and never applies unreviewed management');
} finally { for (const context of contexts) await context.close(); await browser.close(); }
