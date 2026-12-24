import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const owner = '11111111-1111-4111-8111-111111111111';
const original = {
  id: 'moving', unitId: 'C81', name: 'Cliente de prueba', status: 'taller',
  rentAmount: 25, frequency: 'daily', balance: 0, travelFundBalance: 0,
  installmentsAgreed: 100, installmentsIssued: 20, installmentsPaid: 20, installmentsRemaining: 80,
  otherCharges: [], savings: 0, advanceBalance: 0,
  createdAt: '2026-01-01', firstChargeDate: '2026-01-02', lastChargeDate: '2026-12-24'
};
const built = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import ClientsPage from './src/pages/ClientsPage';
    import './src/styles.css';
    function Fixture() {
      const [clients, setClients] = useState([${JSON.stringify(original)}]);
      async function save(next) {
        const response = await fetch('/save', {method:'POST', body:JSON.stringify(next)});
        if (!response.ok) throw new Error('Fallo de guardado simulado');
        setClients(next);
      }
      return <ClientsPage clients={clients} dataOwnerUserId='${owner}' onClientsChange={save} />;
    }
    createRoot(document.getElementById('root')).render(<Fixture />);
  ` },
  bundle: true, write: false, outdir: 'virtual', format: 'iife', jsx: 'automatic',
  define: { 'import.meta.env': JSON.stringify({ DEV: true, PROD: false }) },
  plugins: [{ name: 'client-fleet-test-boundary', setup(builder) {
    builder.onResolve({filter: /^\.\.\/cloudData$/}, args => {
      if (args.importer.replaceAll('\\', '/').endsWith('/src/pages/ClientsPage.tsx')) {
        return {path: 'fleet-test-boundary', namespace: 'client-fleet-test'};
      }
    });
    builder.onLoad({filter: /.*/, namespace: 'client-fleet-test'}, () => ({contents: `
      export const loadControlUnits = () => fetch('/fleet').then(response => response.json());
      export function setControlUnitStatus() { throw new Error('No debe liberar mediante una segunda escritura'); }
      export function saveProvisionalRentalState() { throw new Error('No debe cambiar alquileres provisionales'); }
    `}));
  }}]
});
const js = built.outputFiles.find(file => file.path.endsWith('.js')).text;
const css = built.outputFiles.find(file => file.path.endsWith('.css')).text;
const browser = await chromium.launch({headless: true});
try {
  for (const scenario of [
    {name:'desktop', width:1920, mode:'move'},
    {name:'mobile', width:390, mode:'move'},
    {name:'failed-save', width:1920, mode:'fail'},
    {name:'same-unit', width:1920, mode:'same'}
  ]) {
    const page = await browser.newPage({viewport:{width:scenario.width, height:1000}});
    page.setDefaultTimeout(10000);
    let current = {...original};
    let fleetReads = 0, saves = 0;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({time:new Date('2026-12-24T17:00:00Z')});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/test') return route.fulfill({contentType:'text/html',
        body:`<meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${js.replaceAll('</script','<\\/script')}</script>`});
      if (url.pathname === '/fleet') {
        fleetReads++;
        return route.fulfill({json:[
          {unit_id:'C81', operational_status:current.unitId === 'C81' ? 'taller' : 'libre'},
          {unit_id:'D93', operational_status:current.unitId === 'D93' ? 'taller' : 'libre'}
        ]});
      }
      if (url.pathname === '/save') {
        saves++;
        if (scenario.mode === 'fail') return route.fulfill({status:500, body:'Error de prueba'});
        [current] = JSON.parse(route.request().postData());
        return route.fulfill({json:{saved:true}});
      }
      return route.abort();
    });
    await page.goto('http://127.0.0.1:5174/test');
    const rows = scenario.width < 600
      ? page.locator('.client-directory-card')
      : page.locator('.client-directory-table tbody tr');
    const oldRow = rows.filter({has:page.locator('.clients-unit-id', {hasText:'C81'})});
    await rows.filter({has:page.locator('.clients-unit-id', {hasText:'D93'})}).waitFor();
    if (scenario.width < 600) await oldRow.getByText('Más acciones', {exact:true}).click();
    await oldRow.getByRole('button', {name:'Editar', exact:true}).click();
    const modal = page.locator('.edit-client-modal');
    if (scenario.mode !== 'same') await modal.getByRole('combobox', {name:/UNIDAD/}).selectOption('D93');
    await modal.getByRole('button', {name:'Guardar cambios', exact:true}).click();
    if (scenario.mode === 'fail') {
      await modal.getByText(/No se pudo guardar el cliente en la nube/).waitFor();
      assert.equal(fleetReads, 1, 'No recarga ni libera cuando falla el guardado');
      assert.equal(current.unitId, 'C81');
    } else {
      await modal.waitFor({state:'detached'});
      if (scenario.mode === 'move') {
        await oldRow.getByText('LIBRE', {exact:true}).waitFor();
        assert.equal(fleetReads, 2, 'Recarga la flota automaticamente despues de guardar');
        assert.equal(await oldRow.getByText('Taller', {exact:true}).count(), 0);
        assert.equal(current.unitId, 'D93');
      } else {
        assert.equal(fleetReads, 1, 'Una edicion sin cambio de unidad no recarga la flota');
        assert.equal(current.unitId, 'C81');
      }
    }
    assert.equal(saves, 1);
    assert.deepEqual(errors, []);
    console.log(`OK client unit change UI: ${scenario.name}`);
    await page.close();
  }
} finally {
  await browser.close();
}
