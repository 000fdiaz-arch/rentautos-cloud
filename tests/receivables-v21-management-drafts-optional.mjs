import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness(), { state } = fixture;
const browser = await chromium.launch({ headless: true });
let context, page;
const chooser = () => page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true });
const saved = () => page.getByRole('button', { name: 'Ver gestiones guardadas', exact: true });
const pendingReads = [];
async function open({ actor = 'jose', local, read = 'normal', width = 390 } = {}) {
  context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'America/Panama' });
  context.setDefaultTimeout(12000);
  await fixture.attach(context);
  if (local) await context.addInitScript(row => {
    if (location.origin !== 'http://127.0.0.1:5174') return;
    localStorage.setItem('cxc.v21.draft.v1:' + JSON.stringify([row.owner, row.actor, row.portfolio]) + ':' + row.id, JSON.stringify(row));
  }, local);
  await context.route('**/fixture/rpc/read_cxc_v21_management_drafts', route => {
    if (read === 'hold') { pendingReads.push(route); return; }
    if (read === 'offline') return route.fulfill({ status: 503, json: { message: 'Lectura de borradores sin conexión', code: 'offline' } });
    return route.fallback();
  });
  page = await context.newPage();
  await page.clock.install({ time: new Date('2026-12-18T18:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor);
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).waitFor();
  assert.equal(await chooser().count(), 0, 'Startup must never open the recovery list');
}
async function close() { await context.close(); context = null; }

try {
  // Produce a real, backed-up route form with the collector UI.
  await open();
  await page.getByRole('button', { name: 'Ver todas', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill('B04');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B04');
  await page.getByRole('button', { name: 'Enviar a ruta', exact: true }).click();
  const routeForm = () => page.getByRole('dialog', { name: 'B04 · Cliente B04', exact: true });
  await routeForm().getByLabel('Monto a cobrar', { exact: true }).fill('212');
  await routeForm().getByLabel(/^Comentario para el cobrador/).fill('Ruta por revisar');
  await page.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('cxc.v21.draft.v1:') && localStorage.getItem(k).includes('Ruta por revisar')));
  const local = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('cxc.v21.draft.v1:')).map(k => JSON.parse(localStorage.getItem(k))).find(row => !row.done && JSON.stringify(row.data).includes('Ruta por revisar')));
  await close();
  // Use the actual saved format as an independent device's cloud backup.
  state.drafts.set(JSON.stringify([local.owner, local.actor, local.id]), local);
  const confirmed = structuredClone(state.records), writes = state.managementWrites.length;

  // A slow cloud read must not block the collector or open a late dialog.
  await open({ read: 'hold', width: 1366 });
  assert.equal(await saved().count(), 0);
  assert.equal(pendingReads.length, 1);
  await pendingReads.shift().fulfill({ json: [local] });
  await saved().waitFor();
  await page.clock.runFor(1000);
  assert.equal(await chooser().count(), 0, 'Late cloud results stay in the background');
  assert.equal(await routeForm().count(), 0, 'A saved route is not automatically resumed');
  assert.deepEqual(state.records, confirmed);
  assert.equal(state.managementWrites.length, writes);
  assert.equal(state.publications.length, 0);
  await saved().click();
  await chooser().getByText('Unidad B04', { exact: true }).waitFor();
  await chooser().getByRole('button', { name: 'Retomar gestión', exact: true }).first().click();
  await chooser().waitFor({ state: 'detached' });
  assert.equal(await routeForm().getByLabel('Monto a cobrar', { exact: true }).inputValue(), '212');
  assert.equal(await routeForm().getByLabel(/^Comentario para el cobrador/).inputValue(), 'Ruta por revisar');
  assert.equal(state.publications.length, 0, 'Manual recovery still requires reviewing and sending the route');
  await close();

  // Local recovery remains optional during a cloud error, and fresh work is protected.
  await open({ local, read: 'offline' });
  await saved().waitFor();
  await page.getByRole('button', { name: 'Ver todas', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill('B07');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B07');
  await page.getByText('Registrar contacto opcional', { exact: true }).click();
  state.holdManagement = true;
  await page.getByRole('textbox', { name: 'Notas de B07', exact: true }).fill('Trabajo nuevo protegido sin retomar');
  await page.waitForFunction(() => Object.keys(localStorage).filter(k => k.startsWith('cxc.v21.draft.v1:')).map(k => JSON.parse(localStorage.getItem(k))).some(row => !row.done && JSON.stringify(row.data).includes('Trabajo nuevo protegido sin retomar')));
  assert.equal(await chooser().count(), 0, 'Cloud errors do not interrupt new work');
  const original = await page.evaluate(id => Object.keys(localStorage).filter(k => k.endsWith(id)).map(k => JSON.parse(localStorage.getItem(k)))[0], local.id);
  assert.equal(original.done, false);
  assert.deepEqual(original.data, local.data, 'Starting fresh does not discard the older route draft');
  assert.equal(await saved().isDisabled(), true, 'Pending new edits cannot be replaced by a recovered draft');
  await close();
  state.holdManagement = false;

  // A read failure without local drafts also stays passive and offers manual retry.
  await open({ read: 'offline' });
  await saved().waitFor();
  assert.equal(await chooser().count(), 0);
  await saved().click();
  await chooser().getByText('Lectura de borradores sin conexión', { exact: true }).waitFor();
  await chooser().getByRole('button', { name: 'Continuar sin retomar', exact: true }).click();
  assert.equal(await chooser().count(), 0);
  await close();

  await open({ actor: 'ambar' });
  await page.clock.runFor(1000);
  assert.equal(await saved().count(), 0, 'Another collector cannot access these drafts');
  assert([...state.drafts.values()].every(row => row.actor === draftActors.jose));
  assert.equal(state.publications.length, 0);
  assert.deepEqual(state.errors, []);
  assert.deepEqual(state.forbidden, []);
  console.log('PASS optional draft recovery: mobile and desktop startup, slow cloud response, local and cloud copies, read failure, new durable work, manual route recovery without publication, original draft preservation and collector isolation.');
} finally {
  if (context) await context.close();
  await browser.close();
}
