import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';

const fixture = await createDraftHarness(), state = fixture.state, profiles = [];
let context, page;
const profile = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'rentautos-cxc-autobackup-')); profiles.push(p); return p; };
const mobile = profile(), desktop = profile();
const mobileText = 'Nota pendiente del celular sin internet', desktopText = 'Otro borrador de la computadora';
const poll = async fn => { const until = Date.now() + 12000; while (!fn()) { assert(Date.now() < until, 'Automatic backup timeout'); await new Promise(r => setTimeout(r, 20)); } };
const chooser = () => page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true });
async function open(directory, actor = 'jose', query = '') {
  context = await chromium.launchPersistentContext(directory, { headless: true, viewport: { width: directory === mobile ? 390 : 1366, height: 844 }, timezoneId: 'America/Panama' });
  context.setDefaultTimeout(12000); await fixture.attach(context); page = context.pages()[0];
  await page.clock.install({ time: new Date('2026-12-18T18:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor + query);
}
async function close() { await context.close(); context = null; }
async function edit(text) {
  await chooser().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Ver todas', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).fill('B07');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B07');
  await page.getByText('Registrar contacto opcional', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Notas de B07', exact: true }).fill(text);
  await page.waitForFunction(text => Object.keys(localStorage).some(k => k.startsWith('cxc.v21.draft.v1:') && localStorage.getItem(k).includes(text)), text);
}
const findDraft = text => [...state.drafts.values()].find(v => !v.done && JSON.stringify(v.data).includes(text));

try {
  await open(mobile); await chooser().waitFor({ state: 'detached' }); state.holdManagement = true; state.draftsOffline = true;
  await edit(mobileText);
  const local = await page.evaluate(text => Object.keys(localStorage).filter(k => k.startsWith('cxc.v21.draft.v1:')).map(k => JSON.parse(localStorage.getItem(k))).find(v => !v.done && JSON.stringify(v.data).includes(text)), mobileText);
  await close(); assert.equal(findDraft(mobileText), undefined);

  state.draftsOffline = false;
  await open(desktop); await edit(desktopText); await page.clock.runFor(800); await poll(() => findDraft(desktopText));
  await close(); const other = structuredClone(findDraft(desktopText));
  assert.notEqual(other.id, local.id);
  state.holdManagement = false;
  state.records.B07 = { ...state.records.B07, supportNote: 'Nota confirmada desde la computadora', paymentPromiseDate: '2026-12-25' };
  const confirmed = structuredClone(state.records), writes = state.managementWrites.length;

  // The authenticated app backs up even when it reopens on a different page.
  state.draftsOffline = true; await open(mobile, 'jose', '&backupOnly=1');
  await page.getByText('Otra pantalla de la aplicación', { exact: true }).waitFor();
  state.draftsOffline = false; await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await poll(() => findDraft(mobileText)); assert.equal(await chooser().count(), 0);
  assert.deepEqual(findDraft(desktopText), other); assert.deepEqual(state.records, confirmed);
  assert.equal(state.managementWrites.length, writes); await close();
  state.drafts.delete([...state.drafts].find(([, v]) => v.id === local.id)[0]);

  // Recovery is opened explicitly; online retries back up without resuming.
  state.draftsOffline = true; await open(mobile);
  assert.equal(await chooser().count(), 0); await page.getByRole('button',{name:'Ver gestiones guardadas',exact:true}).click();
  await chooser().getByText('Unidad B07', { exact: true }).first().waitFor();
  await chooser().getByText(/Respaldo pendiente/).waitFor();
  state.draftsOffline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await poll(() => findDraft(mobileText));
  assert.equal(await chooser().isVisible(), true, 'Backing up does not resume the form');
  assert.equal(findDraft(mobileText).id, local.id, 'Uploading reuses the durable copy, without cloning or merging');
  assert.equal(findDraft(mobileText).sequence, local.sequence);
  assert.deepEqual(findDraft(desktopText), other, 'The other device keeps its independent pending work');
  assert.deepEqual(state.records, confirmed); assert.equal(state.managementWrites.length, writes);
  assert.equal(state.contacts.length, 0);
  const ackWrites = state.backupWrites;
  await page.clock.runFor(16000); assert.equal(state.backupWrites, ackWrites, 'Acknowledged copies are not sent every retry interval');
  await close();

  // With internet available on startup, local work is uploaded even before any recovery action.
  const mobileKey = [...state.drafts].find(([, v]) => v.id === local.id)[0]; state.drafts.delete(mobileKey);
  await open(mobile); await poll(() => findDraft(mobileText));
  assert.equal(await chooser().count(), 0); await page.getByRole('button',{name:'Ver gestiones guardadas',exact:true}).click();
  await chooser().waitFor(); assert.equal(await chooser().isVisible(), true);
  await page.waitForFunction(() => document.querySelectorAll('.cxc-draft-choice').length === 2);
  assert.deepEqual(findDraft(desktopText), other); assert.deepEqual(state.records, confirmed);
  await chooser().getByRole('button', { name: 'Continuar sin retomar', exact: true }).click();
  await chooser().waitFor({ state: 'detached' }); await page.clock.runFor(800);
  assert(findDraft(mobileText)); assert(findDraft(desktopText)); assert.equal(state.managementWrites.length, writes);
  await close();

  // A stale local checkpoint cannot replace a newer server version of that same copy.
  state.drafts.set(mobileKey, { ...findDraft(mobileText), sequence: local.sequence + 10, done: true, data: {} });
  await open(mobile); await page.getByRole('button',{name:'Ver gestiones guardadas',exact:true}).click();await chooser().getByText('Unidad B07', { exact: true }).first().waitFor();
  await page.waitForFunction(id => Object.keys(localStorage).some(k => k.endsWith(id) && JSON.parse(localStorage.getItem(k)).done), local.id);
  await page.waitForFunction(() => document.querySelectorAll('.cxc-draft-choice').length === 1);
  assert.equal(state.drafts.get(mobileKey).done, true);
  assert.equal(state.drafts.get(mobileKey).sequence, local.sequence + 10);
  assert.deepEqual(findDraft(desktopText), other); assert.deepEqual(state.records, confirmed);
  await close();

  // The same local profile must not upload José's private work as another collector.
  const beforeAmbar = state.backupWrites; await open(mobile, 'ambar'); await chooser().waitFor({ state: 'detached' });
  await page.clock.runFor(16000); assert.equal(state.backupWrites, beforeAmbar);
  assert([...state.drafts.values()].every(v => v.actor === draftActors.jose));
  await close();

  // All this collector's local portfolios are covered; read-only and foreign sessions do not upload them.
  await open(mobile, 'jose', '&backupOnly=1&readonly=1');
  const archived = { ...local, id: 'fecc18aa-ec5a-4aba-8012-000000000001', portfolio: 'previous-portfolio' };
  await page.evaluate(row => localStorage.setItem('cxc.v21.draft.v1:' + JSON.stringify([row.owner, row.actor, row.portfolio]) + ':' + row.id, JSON.stringify(row)), archived);
  const beforeReadOnly = state.backupWrites; await page.clock.runFor(16000); assert.equal(state.backupWrites, beforeReadOnly); await close();
  await open(mobile, 'ambar', '&backupOnly=1'); await page.clock.runFor(16000);
  assert.equal(state.backupWrites, beforeReadOnly); await close();
  await open(mobile, 'jose', '&backupOnly=1'); await poll(() => [...state.drafts.values()].some(v => v.id === archived.id));
  assert.deepEqual(state.records, confirmed); assert.equal(state.managementWrites.length, writes);
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
  console.log('PASS automatic durable draft backup: real offline close/reopen on CXC or another page, online startup and reconnect without resuming, all own portfolios, read-only/collector isolation, no financial writes, independent other-device draft and confirmed fields preserved, no repeated acknowledged uploads and stale completion protection.');
} finally {
  if (context) await context.close();
  for (const p of profiles) {
    assert.equal(path.dirname(path.resolve(p)), path.resolve(os.tmpdir())); assert(path.basename(p).startsWith('rentautos-cxc-autobackup-'));
    fs.rmSync(p, { recursive: true, force: true });
  }
}
