import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createDraftHarness, draftActors } from './fixtures/cxc-drafts-harness.mjs';
const fixture = await createDraftHarness({ sundayReservations: true, strictMode: true, allPortfolios: true });
const { state } = fixture, browser = await chromium.launch(), contexts = [];
const pendingText = 'Nota pendiente para recuperación automática segura';
const ready = page => page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === 'B01'
  && document.querySelector('.ar-sunday-reservation-fields')?.matches(':enabled'));
const drive = async (page, condition) => {
  for (let i = 0; i < 65; i++) { if (await condition()) return; await page.clock.runFor(250); await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.fail('Automatic recovery did not settle');
};
const open = async (actor = 'jose', readonly = false) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 844 }, timezoneId: 'America/Panama' });
  contexts.push(context); await fixture.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date('2026-12-26T15:00:00Z') });
  await page.goto('http://127.0.0.1:5174/draft-test?actor=' + actor + (readonly ? '&readonly' : ''));
  return page;
};
const inject = (page, row) => page.evaluate(row => {
  const identity = JSON.stringify([row.owner, row.actor, row.portfolio]);
  localStorage.setItem('cxc.v21.draft.v1:' + identity + ':' + row.id, JSON.stringify(row));
  sessionStorage.setItem('cxc.v21.reload-draft:' + identity, JSON.stringify({ id: row.id }));
}, row);
const note = page => page.locator('textarea[aria-label="Notas de B01"]');
let original, baseline;
try {
  const producer = await open(); await ready(producer);
  await producer.getByText('Registrar contacto opcional', { exact: true }).click();
  state.holdManagement = true; state.draftsOffline = true;
  await producer.getByRole('textbox', { name: 'Notas de B01', exact: true }).fill(pendingText);
  await producer.getByRole('checkbox', { name: 'Saldos revisados en el grupo de WhatsApp de B01', exact: true }).click();
  await producer.waitForFunction(text => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
    .map(([, value]) => JSON.parse(value)).some(row => !row.done && JSON.stringify(row.data).includes(text)
      && row.data.sections.workspace?.value?.changes?.B01?.some(op => op.path?.at(-1) === 'whatsAppBalancesReviewed' && op.value === true)), pendingText);
  original = await producer.evaluate(text => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
    .map(([, value]) => JSON.parse(value)).find(row => !row.done && JSON.stringify(row.data).includes(text)), pendingText);
  baseline = structuredClone(state.records.B01); await producer.context().close();

  const modes = process.argv.slice(2);
  for (const mode of modes.length ? modes : ['conflict', 'cleared', 'unit-changed', 'state-changed', 'readonly', 'other-actor', 'route-only', 'mixed-route', 'occupied', 'slow-loading', 'delayed-response']) {
    state.generation = { all: 0, scope: 0 }; state.records.B01 = structuredClone(baseline);
    state.leases.clear(); state.sessions.clear(); state.heldManagement.length = 0; state.managementWrites.length = 0;
    const row = structuredClone(original);
    if (mode === 'route-only' || mode === 'mixed-route') {
      const workspace = row.data.sections.workspace.value;
      if(mode === 'route-only'){workspace.changes = {}; workspace.contacts = [];}
      workspace.forms.managementRouteDraft = { clientId: 'B01', unitId: 'B01', clientName: 'Cliente B01', amount: '200', routeAssignment: 'WC', customRoute: false, managementType: 'solo_cobrar', urgency: 'normal', comment: 'Ruta por revisar' };
    }
    if(mode === 'unit-changed')row.data.sections.workspace.value.navigation.unitId='B99';
    if(mode === 'state-changed')row.data.sections.workspace.value.changes.B01.find(op=>op.path.join('.')==='operationalReviewChecks.status').value='taller';
    const page = await open(mode === 'other-actor' ? 'ambar' : 'jose', mode === 'readonly');
    await page.locator('.ar-essential-unit').waitFor();
    await inject(page, row);
    if (mode === 'conflict') state.records.B01 = { ...baseline, supportNote: 'Nota nueva confirmada por otro equipo', priorityDebtCap: 345 };
    if (mode === 'cleared') state.generation = { all: 0, scope: 1 };
    if (mode === 'occupied') state.leases.set('B01', { unit_key: 'B01', client_id: 'B01', actor_id: draftActors.ambar,
      session_id: randomUUID(), lease_id: randomUUID(), collector_name: 'Ambar', expires_at: new Date(state.reservationNow + 300_000).toISOString() });
    let releaseRead;
    if (mode === 'slow-loading' || mode === 'delayed-response') {
      let holding = true; const held = [];
      await page.route(mode === 'slow-loading' ? '**/fixture/records' : '**/fixture/activity', route => {
        if (holding && (mode === 'slow-loading' || route.request().postDataJSON().active === true)) {
          held.push(route);
          releaseRead = async () => { holding = false; await Promise.all(held.map(route => route.fallback())); };
          return;
        }
        return route.fallback();
      });
    }
    state.managementWrites.length = 0;
    await page.reload(); await page.locator('.ar-essential-unit').waitFor();
    if (mode === 'conflict') {
      await page.getByText('Tu borrador: ' + pendingText, { exact: true }).waitFor();
      assert.equal(await note(page).inputValue(), 'Nota nueva confirmada por otro equipo');
      assert.equal(state.records.B01.supportNote, 'Nota nueva confirmada por otro equipo');
      assert.equal(state.records.B01.priorityDebtCap, 345);
      assert.equal(await page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true }).count(), 0);
    } else if (mode === 'cleared') {
      await page.getByText(/La cartera se limpió mientras la pantalla estaba cerrada/).waitFor();
      assert.equal(state.managementWrites.length, 0); assert.equal(state.records.B01.supportNote, baseline.supportNote);
    } else if (mode === 'unit-changed') {
      await page.getByText(/La unidad cambió desde que se guardó el borrador/).waitFor();
      assert.equal(state.managementWrites.length,0);
    } else if (mode === 'state-changed') {
      await page.getByText(/El estado de la unidad cambió desde la revisión pendiente/).waitFor();
      assert.equal(state.managementWrites.length,0);
    } else if (mode === 'mixed-route') {
      await page.getByRole('dialog',{name:'B01 · Cliente B01',exact:true}).waitFor();
      assert.equal(await note(page).inputValue(),pendingText);
      assert.equal(await page.getByRole('dialog',{name:'Retomar gestión pendiente',exact:true}).count(),0);
    } else if (mode === 'slow-loading' || mode === 'delayed-response') {
      await drive(page, async () => Boolean(releaseRead));
      assert.equal(await page.locator('.cxc-draft-workspace').evaluate(element => element.inert), true);
      await page.clock.runFor(20_001);
      await page.getByText(/La recuperación tardó demasiado/).waitFor();
      assert.equal(await page.getByText('Recuperando checks y notas pendientes…', { exact: true }).count(), 0);
      assert.equal(await page.locator('.cxc-draft-workspace').evaluate(element => element.inert), false);
      const preserved = await page.evaluate(id => Object.entries(localStorage).filter(([key]) => key.startsWith('cxc.v21.draft.v1:'))
        .map(([, value]) => JSON.parse(value)).some(row => row.id === id && !row.done), row.id);
      assert.equal(preserved, true, 'Timeout preserves the original pending copy');
      const search = page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true });
      await search.fill('B02');
      await releaseRead(); await ready(page);
      assert.equal(await search.inputValue(), 'B02', 'A late response preserves navigation typed after the deadline');
      if (!await note(page).isVisible()) await page.getByText('Registrar contacto opcional', { exact: true }).click();
      assert.notEqual(await note(page).inputValue(), pendingText, 'Late reads cannot replay a deferred draft');
      assert.equal(state.managementWrites.length, 0);
      const newText = 'Trabajo nuevo después de posponer la recuperación';
      await note(page).fill(newText);
      await page.clock.runFor(1000);
      assert.equal(await note(page).inputValue(), newText);
      assert.equal(await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).isEnabled(), true);
    } else if (mode === 'occupied') {
      await page.getByText('Ambar está gestionando B01', { exact: true }).waitFor();
      assert.equal(state.managementWrites.length, 0);
      await page.getByText(/El borrador se conservó porque Ambar está gestionando B01/).first().waitFor();
      assert.equal(await page.getByText('Recuperando checks y notas pendientes…', { exact: true }).count(), 0);
      assert.equal(await page.locator('.cxc-draft-workspace').evaluate(element => element.inert), false);
      assert.equal(await page.getByRole('searchbox', { name: 'Buscar unidad o cliente', exact: true }).isEnabled(), true);
      state.leases.delete('B01');
      await page.evaluate(() => { for (const signal of window.fixtureSignals ?? []) if (signal.table === 'cxc_sunday_unit_reservations') signal.callback({}); });
      await drive(page, () => page.locator('.ar-sunday-reservation-fields').isEnabled());
      assert.notEqual(await note(page).inputValue(), pendingText, 'Releasing another collector’s lease cannot replay a deferred draft');
      await page.getByRole('button', { name: 'Ver gestiones guardadas', exact: true }).click();
      await page.getByRole('dialog', { name: 'Retomar gestión pendiente', exact: true })
        .getByRole('button', { name: 'Retomar gestión', exact: true }).first().click();
      await drive(page, async () => await note(page).inputValue() === pendingText);
    } else {
      await page.clock.runFor(750);
      assert.equal(await page.getByText('Recuperando checks y notas pendientes…', { exact: true }).count(), 0);
      assert.equal(state.managementWrites.length, 0);
      assert.equal(await page.getByRole('dialog', { name: 'B01 · Cliente B01', exact: true }).count(), 0);
      if(mode === 'route-only'){
        await ready(page);await page.getByRole('button',{name:'Ver gestiones guardadas',exact:true}).click();
        const choice=page.getByRole('dialog',{name:'Retomar gestión pendiente',exact:true});await choice.waitFor();
        await choice.getByRole('button',{name:'Retomar gestión',exact:true}).first().click();
        const form=page.getByRole('dialog',{name:'B01 · Cliente B01',exact:true});await form.waitFor();
        assert.equal(await form.getByLabel('Monto a cobrar',{exact:true}).inputValue(),'200');
      }
    }
    assert.equal(state.publications.length, 0, 'Automatic recovery never publishes a route');
    await page.context().close(); console.log('PASS automatic recovery safety: ' + mode);
  }
  assert.deepEqual(state.errors, []); assert.deepEqual(state.forbidden, []);
} catch (error) {
  for (const context of contexts) for (const page of context.pages()) console.error((await page.locator('body').innerText().catch(() => '')).slice(-2200));
  throw error;
} finally { for (const context of contexts) await context.close(); await browser.close(); }
