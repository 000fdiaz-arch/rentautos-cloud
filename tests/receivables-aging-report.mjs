import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import ExcelJS from 'exceljs';

const model = await build({ entryPoints: ['src/pages/receivables/receivablesAging.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const module = { exports: {} };
vm.runInNewContext(model.outputFiles[0].text, { module, exports: module.exports, Date, Intl });
const { agingPaymentDays, buildAgingEntries, filterAgingEntries, sortAgingEntries, summarizeAgingEntries, DEFAULT_AGING_FILTERS: defaults } = module.exports;
const now = new Date('2026-11-27T18:00:00Z');
const row = (id, changes = {}) => ({ id, unitId: id, name: 'Cliente ' + id, plan: 'daily', hasActiveClient: true, operationalStatus: 'activo', totalPending: 100, totalOtherCharges: 25, outstandingOtherChargeAmount: 25, outstandingLateFeeAmount: 0, outstandingFineAmount: 0, outstandingTicketAmount: 0, lastPaymentDate: '2026-11-20', ...changes });
const rows = [
  row('C01'),
  row('C02', { plan: 'weekly', totalPending: 300, lastPaymentDate: '2026-10-27' }),
  row('D01', { plan: 'monthly', totalPending: 0, totalOtherCharges: 10, outstandingOtherChargeAmount: 10, lastPaymentDate: null }),
  row('C03', { totalPending: 0, totalOtherCharges: 0, outstandingOtherChargeAmount: 0 }),
  row('C04', { plan: 'biweekly', totalPending: 50, totalOtherCharges: 0, outstandingOtherChargeAmount: 0, operationalStatus: 'taller' }),
  row('VACIO', { hasActiveClient: false })
];
const clients = rows.filter(r => r.id !== 'D01').map(r => ({ id: r.id, rentAmount: 100, balance: r.totalPending, frequency: 'weekly', installmentsPaid: r.id === 'C02' ? 70 : 1 }));
const entries = buildAgingEntries(rows, clients, now, new Set(['C02']));
assert.equal(agingPaymentDays('2026-11-20', '2026-11-27'), 7);
assert.equal(agingPaymentDays('2026-02-30', '2026-11-27'), null);
assert.equal(agingPaymentDays('2026-12-01', '2026-11-27'), 0);
assert.equal(entries.find(e => e.row.id === 'C01').tenureDays, 14, 'Keep existing plan-equivalent tenure without an extra day');
assert.equal(buildAgingEntries([row('test', { lastPaymentDate: '2026-11-26' })], [], new Date('2026-11-27T04:59:59Z'))[0].paymentDays, 0, 'Use the Panama business day before midnight');
assert.equal(buildAgingEntries([row('test', { lastPaymentDate: '2026-11-26' })], [], new Date('2026-11-27T05:00:00Z'))[0].paymentDays, 1);
const filtered = filterAgingEntries(entries, defaults);
assert.equal(filtered.length, 3, 'Exclude empty vehicles, settled accounts, and inactive units by default');
assert.equal(summarizeAgingEntries(filtered).balance, 460);
assert.equal(summarizeAgingEntries(filtered).rent, 400);
assert.equal(summarizeAgingEntries(filtered).charges, 60);
const selected = options => filterAgingEntries(entries, { ...defaults, ...options }).map(e => e.row.id).join(',');
assert.equal(selected({ payment: '1_7', minBalance: '125', maxBalance: '125', tenure: 'up_to_30' }), 'C01');
assert.equal(selected({ payment: '31_60', tenure: 'one_to_two_years', minBalance: '300' }), 'C02');
assert.equal(selected({ payment: 'no_payments' }), 'D01');
assert.equal(selected({ tenure: 'unknown' }), 'D01');
assert.equal(selected({ plan: 'weekly', route: 'in_route', payment: '31_60', tenure: 'one_to_two_years', minBalance: '325', maxBalance: '325' }), 'C02');
assert.equal(selected({ route: 'outside_route' }), 'D01,C01');
assert.equal(selected({ plan: 'monthly' }), 'D01');
assert.equal(selected({ plan: 'biweekly', activeOnly: false }), 'C04');
assert.equal(filterAgingEntries(buildAgingEntries(rows, clients, now), { ...defaults, route: 'outside_route' }).length, 0, 'Unknown route must not be reported as outside route');
assert.equal(selected({ minBalance: '325.01' }), '');
assert.equal(selected({ minBalance: '200', maxBalance: '100' }), '');
assert.equal(filterAgingEntries(entries, { ...defaults, activeOnly: false }).length, 4);
const charges = buildAgingEntries([row('charges', { totalPending: 0, outstandingLateFeeAmount: 1.1, outstandingOtherChargeAmount: 2.2, outstandingFineAmount: 3.3, outstandingTicketAmount: 4.4, totalOtherCharges: 3.3 })], [], now)[0];
assert.equal(charges.balanceCents, 1100, 'Sum cents and avoid counting combined charges twice');
assert.equal(buildAgingEntries([row('legacy', { outstandingLateFeeAmount: undefined, outstandingOtherChargeAmount: undefined })], [], now)[0].balanceCents, 12500);
const originalOrder = filtered.map(entry => entry.row.id).join(',');
const sortedIds = (field, direction) => sortAgingEntries(filtered, {field, direction}).map(entry => entry.row.id).join(',');
assert.equal(sortedIds('balance', 'desc'), 'C02,C01,D01');
assert.equal(sortedIds('balance', 'asc'), 'D01,C01,C02');
assert.equal(sortedIds('paymentDays', 'desc'), 'C02,C01,D01');
assert.equal(sortedIds('paymentDays', 'asc'), 'C01,C02,D01');
assert.equal(sortedIds('tenure', 'desc'), 'C02,C01,D01');
assert.equal(sortedIds('lastPayment', 'asc'), 'C02,C01,D01');
assert.equal(filtered.map(entry => entry.row.id).join(','), originalOrder, 'Sorting must not mutate the filtered source');
const naturalUnits = [2, 10, 1].map(n => ({...filtered[0], row: {...filtered[0].row, id:'u' + n, unitId:'A' + n}}));
assert.equal(sortAgingEntries(naturalUnits, {field:'unit',direction:'desc'}).map(entry => entry.row.unitId).join(','), 'A10,A2,A1');
assert.equal(sortAgingEntries(naturalUnits, {field:'unit',direction:'asc'}).map(entry => entry.row.unitId).join(','), 'A1,A2,A10');
const unconfirmed = buildAgingEntries(rows, clients, now);
assert.equal(sortAgingEntries(unconfirmed, {field:'route',direction:'desc'}).length, unconfirmed.length, 'Unconfirmed route rows remain in the table');
const rentEntries = buildAgingEntries(rows, clients, now, new Set(['C02']), true);
const rentFiltered = filterAgingEntries(rentEntries, defaults);
assert.equal(rentFiltered.map(entry => entry.row.id).sort().join(','), 'C01,C02', 'Exclude clients who owe only charges from the rent view');
assert.equal(summarizeAgingEntries(rentFiltered).balance, 400);
assert.equal(summarizeAgingEntries(rentFiltered).rent, 400);
assert.equal(summarizeAgingEntries(rentFiltered).charges, 0);
assert.equal(filterAgingEntries(rentFiltered, {...defaults,minBalance:'100',maxBalance:'100'})[0].row.id, 'C01');
assert.equal(filterAgingEntries(rentFiltered, {...defaults,minBalance:'125',maxBalance:'125'}).length, 0, 'Balance filters use rent, not the combined total');
const inflatedCharges = buildAgingEntries([
  row('small-rent', {totalPending:1.1,outstandingOtherChargeAmount:10000,outstandingFineAmount:900,outstandingTicketAmount:800,outstandingLateFeeAmount:700}),
  row('large-rent', {totalPending:300,outstandingOtherChargeAmount:0}),
  row('charges-only', {totalPending:0,outstandingOtherChargeAmount:10000})
], [], now, undefined, true);
assert.equal(inflatedCharges.length, 2);
assert.equal(inflatedCharges.find(entry => entry.row.id === 'small-rent').balanceCents, 110, 'Keep rent cents without adding fees');
assert.equal(sortAgingEntries(inflatedCharges,{field:'balance',direction:'desc'}).map(entry => entry.row.id).join(','), 'large-rent,small-rent');

const compiled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import './src/styles.css'; import './src/pages/receivables/productionSnapshot.css';
    import {ReceivablesAgingTable} from './src/pages/receivables/ReceivablesAgingReport';
    import {ReceivablesAgingTable as ReceivablesV21AgingTable} from './src/pages/receivablesV21/ReceivablesAgingReport';
    function Fixture() {
      const [route, setRoute] = React.useState({ status: 'ready', clientIds: new Set(['C02']) });
      const [paymentStatus, setPaymentStatus] = React.useState('ready');
      const [confirmedPaymentDate, setConfirmedPaymentDate] = React.useState(null);
      window.updateFixtureRoute = (status, ids = ['C02']) => setRoute({ status, clientIds: new Set(ids) });
      window.updateFixturePayments = (status, date = null) => {setPaymentStatus(status); setConfirmedPaymentDate(date);};
      const layout = new URLSearchParams(location.search).get('layout');
      const rentOnly = new URLSearchParams(location.search).get('rentOnly') === '1';
      const Table = new URLSearchParams(location.search).get('version') === '2.1' ? ReceivablesV21AgingTable : ReceivablesAgingTable;
      const hasRoute = new URLSearchParams(location.search).get('route') !== 'none';
      const sourceRows = ${JSON.stringify(rows)}.map(row => row.id === 'D01' ? {...row,lastPaymentDate:confirmedPaymentDate} : row);
      const sourceClients = ${JSON.stringify(clients)};
      const extraRows = layout ? Array.from({length: 40}, (_, index) => ({...sourceRows[0], id: 'extra-' + index, unitId: 'X' + (index + 1), name: 'Cliente de prueba ' + (index + 1)})) : [];
      const report = <Table rentOnly={rentOnly} checkStorageKey="fixture:owner:collector:2026-11-27" rows={[...sourceRows, ...extraRows]} clients={[...sourceClients, ...extraRows.map(row => ({...sourceClients[0], id: row.id}))]} now={new Date('${now.toISOString()}')} scope="Todas las carteras" route={hasRoute ? { ...route, onRefresh: async () => window.updateFixtureRoute('ready') } : undefined} paymentLookup={{status:paymentStatus,onRefresh:()=>setPaymentStatus('ready')}}/>;
      if (!layout) return report;
      const toolbar = <div style={{display:'flex', justifyContent:'flex-end', gap:12, padding:16}}><button className="button ghost">Antigüedad y saldos</button><button className="button">Vista de administrador</button></div>;
      return <div className="modal-overlay ar-receivables-module-overlay"><section className="modal ar-receivables-module-modal">
        <header className="modal-header ar-receivables-module-header"><h2>Cuentas por cobrar 2.0</h2></header>
        <div className="ar-receivables-module-body">{layout === 'access'
          ? <div className="cxc-aging-access-view">{toolbar}<div className="cxc-aging-inline-view">{report}</div></div>
          : <section className="panel ar-ledger-panel ar-ledger-panel--essential"><div className="ar-receivables-live-content">{toolbar}<div className="cxc-aging-inline-view">{report}</div></div></section>}
        </div>
      </section></div>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` }, bundle: true, write: false, outdir: 'out', format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' }
});
const js = compiled.outputFiles.find(file => file.path.endsWith('.js')).text;
const css = compiled.outputFiles.find(file => file.path.endsWith('.css')).text;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1440, height: 1200 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: `<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>` }));
    await page.goto('https://fixture.invalid/');
    assert.equal(await page.getByRole('dialog').count(), 0, 'The report renders inline without a modal');
    const report = page.getByRole('region', { name: 'Antigüedad y saldos', exact: true });
    await report.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Cerrar antigüedad y saldos' }).count(), 0);
    assert.equal(await report.getByLabel('Estado de ruta', {exact:true}).inputValue(), 'outside_route');
    assert.equal(await report.locator('tbody tr').count(), 2, 'Default view excludes units already in route');
    assert.equal(await report.getByRole('checkbox', {name:'Marcar unidad C02',exact:true}).count(), 0);
    await report.getByLabel('Estado de ruta', {exact:true}).selectOption('all');
    assert.equal(await report.locator('tbody tr').count(), 3);
    assert.match(await report.locator('.cxc-aging-summary').innerText(), /460[.,]00/);
    assert.equal(await report.getByRole('checkbox').count(), 4);
    await page.evaluate(() => window.updateFixturePayments('loading'));
    await report.getByText('Consultando los últimos abonos en la base de datos…', {exact:true}).waitFor();
    assert.equal(await report.getByLabel('Días sin abonar', {exact:true}).isDisabled(), true);
    assert.equal(await report.locator('tbody').getByText('Sin pagos registrados', {exact:true}).count(), 0);
    assert.equal(await report.locator('tbody').getByText('Consultando pagos…', {exact:true}).count(), 2);
    await page.evaluate(() => window.updateFixturePayments('error'));
    await report.getByRole('alert').filter({hasText:'No se pudieron confirmar los últimos abonos'}).waitFor();
    assert.equal(await report.locator('tbody').getByText('Sin confirmar', {exact:true}).count(), 2);
    assert.equal(await report.locator('tbody').getByText('Sin pagos registrados', {exact:true}).count(), 0);
    await report.getByRole('button', {name:'Actualizar pagos',exact:true}).click();
    assert.equal(await report.getByLabel('Días sin abonar', {exact:true}).isEnabled(), true);
    await page.evaluate(() => window.updateFixturePayments('ready', '2026-11-26'));
    const confirmedRow = report.locator('tbody tr').filter({hasText:'D01'});
    await confirmedRow.getByText('26/11/2026', {exact:true}).waitFor();
    await confirmedRow.getByText('1 días', {exact:true}).waitFor();
    await page.evaluate(() => window.updateFixturePayments('ready'));
    await confirmedRow.getByText('Sin pagos registrados', {exact:true}).first().waitFor();
    const units = async () => (await report.locator('tbody tr td:nth-child(2)').allTextContents()).join(',');
    for (const [label, descending, ascending] of [
      ['saldo a la fecha', 'C02,C01,D01', 'D01,C01,C02'],
      ['unidad', 'D01,C02,C01', 'C01,C02,D01'],
      ['cliente', 'D01,C02,C01', 'C01,C02,D01'],
      ['tipo de plan', 'D01,C02,C01', 'C01,C02,D01'],
      ['antigüedad', 'C02,C01,D01', 'C01,C02,D01'],
      ['último abono', 'C01,C02,D01', 'C02,C01,D01'],
      ['días sin abonar', 'C02,C01,D01', 'C01,C02,D01'],
      ['estado de ruta', 'C02,C01,D01', 'C01,D01,C02'],
      ['renta', 'C02,C01,D01', 'D01,C01,C02'],
      ['cargos', 'C01,C02,D01', 'D01,C01,C02']
    ]) {
      const header = report.getByRole('button', {name:'Ordenar por ' + label, exact:true});
      await header.click();
      assert.equal(await units(), descending, label + ': descending across all tenure groups');
      assert.equal(await header.locator('..').getAttribute('aria-sort'), 'descending');
      await header.click();
      assert.equal(await units(), ascending, label + ': ascending, missing values last');
      assert.equal(await header.locator('..').getAttribute('aria-sort'), 'ascending');
    }
    await report.getByRole('checkbox', { name: 'Marcar unidad C01', exact: true }).check();
    await report.getByRole('button', {name:'Ordenar por check',exact:true}).click();
    assert.equal(await units(), 'C01,C02,D01');
    await report.getByRole('button', {name:'Ordenar por check',exact:true}).click();
    assert.equal(await units(), 'C02,D01,C01');
    await report.getByRole('button', {name:'Ordenar por saldo a la fecha',exact:true}).click();
    await report.getByLabel('Agrupar clientes', {exact:true}).selectOption('tenure');
    assert.equal(await report.locator('table').count(), 3, 'Keep optional tenure grouping');
    assert.equal(await report.getByRole('checkbox', {name:'Marcar unidad C01',exact:true}).isChecked(), true);
    await report.getByLabel('Agrupar clientes', {exact:true}).selectOption('all');
    assert.equal(await report.locator('table').count(), 1);
    assert.equal(await units(), 'C02,C01,D01', 'Restoring the complete list preserves the selected order');
    await report.getByText('1 de 3 filas visibles marcadas', { exact: true }).waitFor();
    assert.match(await report.locator('.cxc-aging-summary').innerText(), /460[.,]00/, 'Manual checks must not change the balance');
    await report.getByLabel('Días sin abonar', { exact: true }).selectOption('31_60');
    await report.getByLabel('Antigüedad del cliente', { exact: true }).selectOption('one_to_two_years');
    await report.getByLabel('Saldo mínimo ($)', { exact: true }).fill('300');
    await report.getByLabel('Tipo de plan', { exact: true }).selectOption('weekly');
    await report.getByLabel('Estado de ruta', { exact: true }).selectOption('in_route');
    assert.equal(await report.locator('tbody tr').count(), 1);
    assert.match(await report.locator('tbody').innerText(), /C02/);
    assert.match(await report.locator('tbody').innerText(), /Semanal/);
    assert.match(await report.locator('tbody').innerText(), /En ruta/);
    await report.getByRole('button', { name: 'Limpiar filtros' }).click();
    assert.equal(await report.getByLabel('Estado de ruta', {exact:true}).inputValue(), 'outside_route');
    assert.equal(await report.locator('tbody tr').count(), 2);
    assert.equal(await report.getByRole('checkbox', { name: 'Marcar unidad C01', exact: true }).isChecked(), true, 'Filtering and clearing filters preserve checks');
    await report.getByLabel('Estado de ruta', { exact: true }).selectOption('outside_route');
    assert.equal(await report.locator('tbody tr').count(), 2);
    await page.evaluate(() => window.updateFixtureRoute('ready', ['C02', 'C01']));
    await report.locator('tbody tr').filter({ hasText: 'C01' }).waitFor({ state: 'detached' });
    assert.equal(await report.locator('tbody tr').count(), 1, 'Live route changes update the filtered table');
    await page.evaluate(() => window.updateFixtureRoute('loading'));
    await report.getByText('Consultando la ruta publicada…').waitFor();
    assert.equal(await report.getByLabel('Estado de ruta', { exact: true }).isDisabled(), true);
    await report.getByText('Confirma la ruta para ver los resultados de este filtro.').waitFor();
    await report.getByRole('button', { name: 'Limpiar filtros' }).click();
    assert.equal(await report.locator('tbody tr').count(), 0, 'Default route filter waits for confirmed route data');
    assert.equal(await report.locator('.cxc-aging-route--unknown').count(), 0);
    await page.evaluate(() => window.updateFixtureRoute('error'));
    await report.getByRole('alert').filter({ hasText: 'No se pudo confirmar' }).waitFor();
    assert.equal(await report.locator('.cxc-aging-route--out').count(), 0);
    await report.getByRole('button', { name: 'Actualizar ruta' }).click();
    await report.getByLabel('Estado de ruta', { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await report.getByLabel('Estado de ruta', { exact: true }).isEnabled(), true);
    await report.getByLabel('Días sin abonar', { exact: true }).selectOption('no_payments');
    assert.equal(await report.locator('tbody tr').count(), 1);
    assert.match(await report.locator('tbody').innerText(), /D01/);
    await page.evaluate(() => window.updateFixturePayments('loading'));
    await report.getByText('Confirma los últimos abonos para ver los resultados de este filtro.', {exact:true}).waitFor();
    assert.equal(await report.locator('tbody tr').count(), 0, 'Unconfirmed payments must not match the no-payments filter');
    await page.evaluate(() => window.updateFixturePayments('ready'));
    await report.locator('tbody tr').first().waitFor();
    await report.getByRole('button', { name: 'Limpiar filtros' }).click();
    await report.getByLabel('Saldo mínimo ($)', { exact: true }).fill('99999');
    await report.getByText('No hay unidades con saldo que coincidan con estos filtros.').waitFor();
    await report.getByRole('button', { name: 'Limpiar filtros' }).click();
    await report.getByRole('button', { name: 'Limpiar checks' }).click();
    assert.equal(await report.locator('input[type="checkbox"]:checked').count(), 0);
    await report.getByLabel('Estado de ruta', {exact:true}).selectOption('all');
    await report.getByRole('checkbox', { name: 'Marcar unidad C02', exact: true }).check();
    await report.getByRole('checkbox', { name: 'Marcar unidad C02', exact: true }).uncheck();
    assert.equal(await report.locator('input[type="checkbox"]:checked').count(), 0);
    await report.getByRole('checkbox', { name: 'Marcar unidad C01', exact: true }).check();
    await page.reload();
    await report.waitFor({ state: 'visible' });
    assert.equal(await report.getByRole('checkbox', { name: 'Marcar unidad C01', exact: true }).isChecked(), true, 'Checks survive a reload in the same account, collector and workday');
    assert.equal(await page.getByRole('dialog').count(), 0);
    const box = await report.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, 'Inline report stays inside desktop and mobile viewports');
    assert.equal(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'Wide tables scroll within their own regions');
    fs.mkdirSync('artifacts', { recursive: true });
    await page.screenshot({ path: `artifacts/receivables-aging-${viewport.width}.png` });
    await page.screenshot({ path: `artifacts/receivables-v2-filters-${viewport.width}.png` });
    await page.screenshot({ path: `artifacts/receivables-v2-inline-checks-${viewport.width}.png` });
    if (viewport.width < 700) {
      await report.locator('.cxc-aging-group').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: 'artifacts/receivables-v2-table-mobile.png' });
    }
    await page.keyboard.press('Escape');
    await report.waitFor({ state: 'visible' });
    assert.equal(errors.length, 0, errors.join('\n'));
    await page.close();
  }
  for (const viewport of [{width:1440,height:900}, {width:390,height:844}]) {
    const page = await browser.newPage({viewport});
    await page.route('https://fixture.invalid/**', route => route.fulfill({contentType:'text/html',body:`<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`}));
    await page.goto('https://fixture.invalid/?rentOnly=1');
    const report = page.getByRole('region', {name:'Antigüedad y saldos',exact:true});
    await report.waitFor();
    async function readExcel(scenario) {
      const visibleUnits = await report.locator('tbody tr td:nth-child(2)').allTextContents();
      const pendingDownload = page.waitForEvent('download');
      await report.getByRole('button', {name:'Descargar Excel',exact:true}).click();
      const download = await pendingDownload;
      assert.equal(download.suggestedFilename(), 'rentautos-cxc2-renta-2026-11-27.xlsx');
      const filePath = `artifacts/receivables-v2-rent-${scenario}-${viewport.width}.xlsx`;
      await download.saveAs(filePath);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(filePath);
      assert.equal(workbook.worksheets.length, 1);
      const sheet = workbook.getWorksheet('Saldos de renta');
      const headers = sheet.getRow(7).values.slice(1);
      assert.deepEqual(headers, ['Check','Unidad','Cliente','Tipo de plan','Antigüedad (días)','Último abono','Días sin abonar','Estado de ruta','Saldo de renta']);
      assert.equal(sheet.rowCount - 7, visibleUnits.length);
      const exportedUnits = [];
      let rentTotal = 0;
      for (let number = 8; number <= sheet.rowCount; number++) {
        const row = sheet.getRow(number);
        exportedUnits.push(row.getCell(2).value);
        const balance = row.getCell(9);
        assert.equal(typeof balance.value, 'number', 'Rent balances are numeric Excel values');
        assert.equal(balance.numFmt, '"$"#,##0.00');
        assert.equal(balance.value, row.getCell(2).value === 'C01' ? 100 : 300, 'Never add the $25 charges to the exported balance');
        assert.ok(row.getCell(6).value instanceof Date, 'Payment dates use native Excel dates');
        rentTotal += balance.value;
      }
      assert.deepEqual(exportedUnits, visibleUnits, 'The downloaded file matches the filtered and displayed order exactly');
      assert.equal(sheet.getCell('I5').value.result, rentTotal);
      assert.equal(sheet.views[0].ySplit, 7);
      assert.ok(sheet.autoFilter);
      return sheet;
    }
    assert.equal(await report.getByLabel('Estado de ruta', {exact:true}).inputValue(), 'outside_route');
    assert.equal(await report.locator('tbody tr').count(), 1);
    await report.getByLabel('Estado de ruta', {exact:true}).selectOption('all');
    assert.equal(await report.locator('tbody tr').count(), 2);
    assert.equal(await report.getByRole('checkbox', {name:'Marcar unidad D01',exact:true}).count(), 0);
    assert.equal(await report.locator('.cxc-aging-summary > div').count(), 2);
    assert.match(await report.locator('.cxc-aging-summary').innerText(), /400[.,]00/);
    assert.equal(await report.getByRole('button', {name:'Ordenar por cargos',exact:true}).count(), 0);
    assert.equal(await report.getByRole('button', {name:'Ordenar por renta',exact:true}).count(), 0);
    assert.equal(await report.locator('tbody tr .cxc-aging-money-cell').count(), 2, 'Each client has one amount: the rent balance');
    assert.doesNotMatch(await report.innerText(), /Cargos pendientes|Saldo a la fecha|\$125[.,]00|\$325[.,]00/);
    await report.getByLabel('Saldo de renta mínimo ($)', {exact:true}).fill('100');
    await report.getByLabel('Saldo de renta máximo ($)', {exact:true}).fill('100');
    assert.equal(await report.locator('tbody tr').count(), 1);
    assert.match(await report.locator('tbody').innerText(), /C01/);
    assert.match(await report.locator('tbody .cxc-aging-money-cell').innerText(), /100[.,]00/);
    await report.getByRole('checkbox', {name:'Marcar unidad C01',exact:true}).check();
    const filteredExcel = await readExcel('filtered');
    assert.equal(filteredExcel.getCell('A8').value, 'Sí');
    assert.match(filteredExcel.getCell('A3').value, /Renta mínima: \$100.*Renta máxima: \$100/);
    await report.getByRole('button', {name:'Limpiar filtros',exact:true}).click();
    assert.equal(await report.getByLabel('Estado de ruta', {exact:true}).inputValue(), 'outside_route');
    await report.getByLabel('Estado de ruta', {exact:true}).selectOption('all');
    const balanceHeader = report.getByRole('button', {name:'Ordenar por saldo de renta',exact:true});
    await balanceHeader.click();
    assert.equal((await report.locator('tbody tr td:nth-child(2)').allTextContents()).join(','), 'C02,C01');
    const descendingExcel = await readExcel('descending');
    assert.equal(descendingExcel.getCell('A8').value, 'No', 'Download includes visible unmarked clients');
    assert.equal(descendingExcel.getCell('A9').value, 'Sí');
    assert.match(descendingExcel.getCell('A4').value, /mayor a menor/);
    await balanceHeader.click();
    assert.equal((await report.locator('tbody tr td:nth-child(2)').allTextContents()).join(','), 'C01,C02');
    const ascendingExcel = await readExcel('ascending');
    assert.match(ascendingExcel.getCell('A4').value, /menor a mayor/);
    assert.equal(await report.getByRole('checkbox', {name:'Marcar unidad C01',exact:true}).isChecked(), true);
    await balanceHeader.click();
    await report.getByLabel('Agrupar clientes', {exact:true}).selectOption('tenure');
    assert.equal(await report.locator('table').count(), 2);
    const firstGroup = await report.locator('.cxc-aging-group-heading').first().innerText();
    assert.match(firstGroup, /100[.,]00/);
    assert.doesNotMatch(firstGroup, /125[.,]00/);
    const groupedExcel = await readExcel('grouped');
    assert.equal(groupedExcel.getCell('B8').value, 'C01', 'Group display order takes precedence over the global sort');
    assert.match(groupedExcel.getCell('A4').value, /Agrupado por antigüedad/);
    await report.getByLabel('Agrupar clientes', {exact:true}).selectOption('all');
    await report.getByLabel('Días sin abonar', {exact:true}).selectOption('31_60');
    await report.getByLabel('Antigüedad del cliente', {exact:true}).selectOption('one_to_two_years');
    await report.getByLabel('Tipo de plan', {exact:true}).selectOption('weekly');
    await report.getByLabel('Estado de ruta', {exact:true}).selectOption('in_route');
    await report.getByLabel('Saldo de renta mínimo ($)', {exact:true}).fill('300');
    await report.getByLabel('Saldo de renta máximo ($)', {exact:true}).fill('300');
    const combinedExcel = await readExcel('combined');
    assert.equal(combinedExcel.getCell('B8').value, 'C02');
    assert.match(combinedExcel.getCell('A3').value, /31 a 60 días.*1 a menos de 2 años.*Semanal.*En ruta/);
    await report.getByRole('button', {name:'Limpiar filtros',exact:true}).click();
    await report.getByLabel('Saldo de renta mínimo ($)', {exact:true}).fill('99999');
    assert.equal(await report.getByRole('button', {name:'Descargar Excel',exact:true}).isDisabled(), true, 'Do not download empty results');
    await report.getByRole('button', {name:'Limpiar filtros',exact:true}).click();
    await page.screenshot({path:`artifacts/receivables-v2-rent-only-${viewport.width}.png`});
    await page.close();
  }
  // Exercise the real height/overflow hierarchy used by AppShell, including
  // the administrator view before a collector has started a session.
  for (const layout of ['access', 'collector']) {
    for (const viewport of [{width:1920,height:920}, {width:1366,height:768}, {width:390,height:844}]) {
      const page = await browser.newPage({viewport});
      await page.route('https://fixture.invalid/**', route => route.fulfill({contentType:'text/html', body:`<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`}));
      await page.goto(`https://fixture.invalid/?layout=${layout}`);
      const report = page.getByRole('region', {name:'Antigüedad y saldos', exact:true});
      await report.waitFor();
      assert.equal(await report.locator('tbody tr').count(), 42);
      const scroll = page.locator(layout === 'access' ? '.cxc-aging-access-view' : '.ar-receivables-live-content');
      assert.equal(await scroll.evaluate(el => el.scrollHeight > el.clientHeight), true, `${layout}: long customer lists have a scrollable container`);
      if (viewport.width > 700) {
        const first = await report.locator('tbody tr').first().boundingBox();
        await page.screenshot({path:`artifacts/receivables-v2-list-${layout}-${viewport.width}.png`});
        assert.ok(first.y >= 0 && first.y + first.height <= viewport.height, `${layout} ${viewport.width}x${viewport.height}: show the first customer before scrolling on desktop; row at ${JSON.stringify(first)}`);
      }
      const lastCheck = report.getByRole('checkbox').last();
      await lastCheck.scrollIntoViewIfNeeded();
      await lastCheck.check();
      assert.equal(await lastCheck.isChecked(), true);
      const lastBox = await lastCheck.boundingBox();
      assert.ok(lastBox.y >= 0 && lastBox.y + lastBox.height <= viewport.height, `${layout}: the last customer can be reached and checked`);
      assert.ok(await scroll.evaluate(el => el.scrollTop) > 0, `${layout}: scrolling occurs inside the module`);
      await page.close();
    }
  }
  for (const version of ['2.0', '2.1']) {
    const page = await browser.newPage();
    await page.route('https://fixture.invalid/**', route => route.fulfill({contentType:'text/html',body:`<html><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`}));
    await page.goto(`https://fixture.invalid/?version=${version}`);
    const report = page.getByRole('region', {name:'Antigüedad y saldos',exact:true});
    const routeFilter = report.getByLabel('Estado de ruta', {exact:true});
    await report.waitFor();
    assert.equal(await routeFilter.inputValue(), 'outside_route', version + ': default route');
    assert.equal(await report.locator('tbody tr').count(), 2);
    await routeFilter.selectOption('in_route');
    assert.equal(await report.locator('tbody tr').count(), 1);
    await report.getByRole('button', {name:'Limpiar filtros',exact:true}).click();
    assert.equal(await routeFilter.inputValue(), 'outside_route', version + ': reset route');
    assert.equal(await report.locator('tbody tr').count(), 2);
    await page.reload();
    assert.equal(await routeFilter.inputValue(), 'outside_route', version + ': reload route');
    await page.goto(`https://fixture.invalid/?version=${version}&route=none`);
    await report.waitFor();
    assert.equal(await routeFilter.count(), 0);
    assert.equal(await report.locator('tbody tr').count(), 3, version + ': views without route retain all units');
    await report.getByLabel('Unidad o cliente', {exact:true}).fill('C01');
    await report.getByRole('button', {name:'Limpiar filtros',exact:true}).click();
    assert.equal(await report.locator('tbody tr').count(), 3);
    await page.close();
  }
} finally { await browser.close(); }
console.log('PASS aging report: actual Excel downloads preserve combined filters, ascending/descending and grouped order, checks, numeric rent-only balances, native dates and totals; empty exports disabled; desktop/mobile table regression checks pass. No database writes.');
