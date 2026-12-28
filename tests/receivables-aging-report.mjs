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
const nextPayment = (changes = {}, reference = now) => buildAgingEntries([row('schedule', { nextDueDate: '2026-10-01' })], [{
  id: 'schedule', frequency: 'daily', rentAmount: 100, balance: 100, installmentsRemaining: 10, ...changes
}], reference)[0];
assert.equal(nextPayment().nextPaymentDate, '2026-11-28', 'Use the next scheduled charge rather than the oldest unpaid debt');
assert.equal(nextPayment().nextPaymentDays, 1);
assert.equal(nextPayment({ frequency: 'weekly', weeklyChargeDay: 'monday' }).nextPaymentDays, 3);
assert.equal(nextPayment({ frequency: 'biweekly' }).nextPaymentDays, 3);
assert.equal(nextPayment({ frequency: 'monthly', monthlyChargeDay: 1 }).nextPaymentDays, 4);
assert.equal(nextPayment({ advanceBalance: 100 }).nextPaymentDate, '2026-11-30', 'Skip covered installments and the non-charge Sunday');
assert.equal(nextPayment({ installmentsRemaining: 0 }).nextPaymentDays, null);
assert.equal(nextPayment({ firstChargeDate: '2026-12-02' }).nextPaymentDays, 5);
assert.equal(nextPayment({}, new Date('2026-11-28T04:59:59Z')).nextPaymentDays, 1, 'Use the Panama business date');
assert.equal(nextPayment({}, new Date('2026-11-28T05:00:00Z')).nextPaymentDays, 2);
assert.equal(buildAgingEntries([row('unknown', { nextDueDate: '2026-11-20' })], [], now)[0].nextPaymentDays, null);
assert.equal(buildAgingEntries([row('today', { nextDueDate: '2026-11-27' })], [], now)[0].nextPaymentDays, 0);
const paymentScheduleEntries = [nextPayment(), { ...nextPayment({ frequency: 'weekly' }), row: row('weekly') }, { ...nextPayment({ installmentsRemaining: 0 }), row: row('complete') }];
assert.deepEqual(Array.from(sortAgingEntries(paymentScheduleEntries, {field:'nextPaymentDays',direction:'asc'}), e=>e.row.id), ['schedule','weekly','complete']);
assert.deepEqual(Array.from(sortAgingEntries(paymentScheduleEntries, {field:'nextPaymentDays',direction:'desc'}), e=>e.row.id), ['weekly','schedule','complete']);
const upcomingEntries = [0,1,2,3,4,7,8,15,16,30,31,null].map(days=>({
  ...nextPayment(), nextPaymentDays:days, row:row(days===null?'no-date':String(days))
}));
const upcomingIds = nextPayment=>Array.from(filterAgingEntries(upcomingEntries,{...defaults,nextPayment}),entry=>entry.row.id).sort((a,b)=>Number(a)-Number(b));
assert.equal(upcomingIds('all').length,12,'The default keeps all dates, including missing schedules');
assert.deepEqual(upcomingIds('tomorrow'),['1']);
assert.deepEqual(upcomingIds('day_after_tomorrow'),['2']);
assert.deepEqual(upcomingIds('next_3'),['1','2','3']);
assert.deepEqual(upcomingIds('next_7'),['1','2','3','4','7']);
assert.deepEqual(upcomingIds('next_15'),['1','2','3','4','7','8','15']);
assert.deepEqual(upcomingIds('next_30'),['1','2','3','4','7','8','15','16','30']);
assert.equal(filterAgingEntries(upcomingEntries,{...defaults,nextPayment:'tomorrow',payment:'1_7',minBalance:'125',maxBalance:'125',plan:'daily'}).length,1,'Upcoming dates combine with the existing filters');
assert.equal(filterAgingEntries(upcomingEntries,{...defaults,nextPayment:'tomorrow',payment:'31_60'}).length,0);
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

const inactiveRows = ['taller','retenido','libre','inactivo','provisional_rental','colisionado'].map((status,index)=>row('I'+index,{operationalStatus:status,totalPending:5000}));
const previewRows = [...rows, ...inactiveRows, row('E01', {plan:'weekly',totalPending:200,lastPaymentDate:'2026-11-15'}), row('E02', {plan:'monthly',totalPending:600,lastPaymentDate:'2026-11-26'})];
const previewClients = [...clients, ...inactiveRows.map(r=>({id:r.id,rentAmount:100,balance:r.totalPending,frequency:'weekly',installmentsPaid:100})), {id:'E01',rentAmount:100,balance:200,frequency:'weekly',installmentsPaid:0}, {id:'E02',rentAmount:100,balance:600,frequency:'monthly',installmentsPaid:16}].map(client=>({...client, frequency:previewRows.find(row=>row.id===client.id).plan, installmentsRemaining:10}));
const compiled = await build({
  stdin: {resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import './src/styles.css'; import './src/pages/receivables/productionSnapshot.css';
    import {ReceivablesAgingTable} from './src/pages/receivables/ReceivablesAgingReport';
    function Fixture(){
      const [route,setRoute]=React.useState({status:'ready',clientIds:new Set(['C02']),hasConfirmedSnapshot:true});
      const [paymentStatus,setPaymentStatus]=React.useState('ready');
      const [sourceRows,setSourceRows]=React.useState(${JSON.stringify(previewRows)});
      window.updateFixtureUnitStatus=(id,status)=>setSourceRows(current=>current.map(row=>row.id===id?{...row,operationalStatus:status}:row));
      window.updateFixtureRoute=(status,ids=['C02'],hasConfirmedSnapshot=true)=>setRoute({status,clientIds:new Set(ids),hasConfirmedSnapshot});
      window.updateFixturePayments=status=>setPaymentStatus(status);
      return <ReceivablesAgingTable rows={sourceRows} clients={${JSON.stringify(previewClients)}}
        now={new Date('${now.toISOString()}')} rentOnly={new URLSearchParams(location.search).get('rentOnly')==='1'}
        checkStorageKey="fixture:owner:collector:2026-11-27" scope="Todas las carteras"
        route={{...route,onRefresh:async()=>window.updateFixtureRoute('ready')}}
        paymentLookup={{status:paymentStatus,onRefresh:()=>setPaymentStatus('ready')}}/>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  `}, bundle:true,write:false,outdir:'out',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'}
});
const js=compiled.outputFiles.find(f=>f.path.endsWith('.js')).text;
const css=compiled.outputFiles.find(f=>f.path.endsWith('.css')).text;
const browser=await chromium.launch({headless:true});
fs.mkdirSync('artifacts',{recursive:true});
try {
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
    const page=await browser.newPage({viewport});page.setDefaultTimeout(8000);
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).hostname==='fixture.invalid')return route.fulfill({contentType:'text/html',body:`<html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${js}</script></html>`});
      external.push(route.request().url());return route.abort();
    });
    await page.goto('https://fixture.invalid/?rentOnly=1');
    const report=page.getByRole('region',{name:'Antigüedad y saldos',exact:true});
    const young=report.getByRole('region',{name:'Antigüedad: Hasta 30 días',exact:true});
    const old=report.getByRole('region',{name:'Antigüedad: 1 a menos de 2 años',exact:true});
    const units=group=>group.locator('tbody tr td:nth-child(2)').allTextContents();
    const all=group=>group.getByRole('checkbox',{name:/^Seleccionar todos/});
    const rowCheck=id=>report.getByRole('checkbox',{name:'Marcar unidad '+id,exact:true});
    const filters=async group=>{if(await group.locator('.cxc-aging-group-filters').getAttribute('open')===null)await group.locator('.cxc-aging-group-filters summary').click();};
    await report.waitFor();
    assert.equal(await report.locator('.cxc-aging-group').count(),2);
    assert.equal(await report.getByLabel('Estado operativo',{exact:true}).count(),0,'Inactive units cannot be enabled through a group filter');
    assert.equal(await rowCheck('C04').count(),0);
    for(const inactive of inactiveRows)assert.equal(await rowCheck(inactive.id).count(),0,'Exclude '+inactive.operationalStatus);
    assert.deepEqual(await report.locator('.cxc-aging-summary strong').allTextContents(),['3','$900.00'],'Inactive balances do not contribute to totals');
    assert.match(await report.locator('.cxc-aging-summary').innerText(), /3 cuentas componen este monto/);
    assert.equal(await young.getByRole('columnheader',{name:/Días para próximo pago/i}).count(),1);
    assert.match(await young.locator('tbody tr').first().innerText(), /En 3 días/);
    await young.getByRole('button',{name:'Ordenar por días para próximo pago',exact:true}).click();
    await young.getByRole('button',{name:'Restaurar orden',exact:true}).click();
    assert.match(await young.locator('.cxc-aging-group-heading').innerText(),/2 de 2 unidades/,'Inactive units do not contribute to group counts');
    assert.equal(await report.getByLabel('Estado de ruta',{exact:true}).count(),0);
    assert.equal(await report.getByRole('columnheader',{name:/Estado de ruta/}).count(),0);
    assert.equal(await rowCheck('C02').count(),0,'Units already in route cannot be included by group filters');
    assert.deepEqual(await units(young),['E01','C01']);
    assert.deepEqual(await units(old),['E02']);
    assert.equal(await report.locator('th[aria-sort="descending"]').count(),2);
    if(viewport.width>700){const first=await young.locator('tbody tr').first().boundingBox();assert(first.y+first.height<=viewport.height,'First customer is visible before scrolling');}
    await young.getByRole('button',{name:'Ordenar por saldo de renta',exact:true}).click();
    assert.deepEqual(await units(young),['C01','E01']);
    assert.equal(await old.getByRole('button',{name:'Ordenar por saldo de renta',exact:true}).locator('..').locator('..').getAttribute('aria-sort'),'descending','Sorting one group preserves the other');
    await young.getByRole('button',{name:'Restaurar orden',exact:true}).click();
    await filters(young);await filters(old);
    await young.getByLabel('Próximo pago',{exact:true}).selectOption('tomorrow');
    assert.deepEqual(await units(young),['C01'],'Tomorrow only includes payments one business-date difference away');
    assert.deepEqual(await units(old),['E02'],'Upcoming filters apply independently by group');
    assert.equal(await old.getByLabel('Próximo pago',{exact:true}).inputValue(),'all');
    assert.deepEqual(await report.locator('.cxc-aging-summary strong').allTextContents(),['2','$700.00']);
    await page.evaluate(()=>window.updateFixturePayments('loading'));
    assert.equal(await young.getByLabel('Próximo pago',{exact:true}).isEnabled(),true);
    assert.deepEqual(await units(young),['C01'],'Upcoming dates remain available while last payments load');
    await page.evaluate(()=>window.updateFixturePayments('ready'));
    await young.getByLabel('Próximo pago',{exact:true}).selectOption('day_after_tomorrow');
    assert.equal(await young.locator('tbody tr').count(),0);
    assert.equal(await young.getByRole('button',{name:'Descargar Excel',exact:true}).isDisabled(),true);
    await young.getByLabel('Próximo pago',{exact:true}).selectOption('next_3');
    assert.deepEqual(await units(young),['E01','C01']);
    await old.getByLabel('Próximo pago',{exact:true}).selectOption('next_3');
    assert.equal(await old.locator('tbody tr').count(),0,'The fourth day is outside the next-three-days window');
    await old.getByLabel('Próximo pago',{exact:true}).selectOption('next_7');
    assert.deepEqual(await units(old),['E02']);
    await young.getByRole('button',{name:'Limpiar filtros',exact:true}).click();
    assert.equal(await young.getByLabel('Próximo pago',{exact:true}).inputValue(),'all');
    assert.equal(await old.getByLabel('Próximo pago',{exact:true}).inputValue(),'next_7');
    await old.getByLabel('Próximo pago',{exact:true}).selectOption('all');
    await young.getByLabel('Tipo de plan',{exact:true}).selectOption('daily');
    assert.deepEqual(await units(young),['C01']);assert.deepEqual(await units(old),['E02']);
    assert.match(await report.locator('.cxc-aging-summary').innerText(), /2 cuentas componen este monto/);
    assert.equal(await old.getByLabel('Tipo de plan',{exact:true}).inputValue(),'all');
    await old.getByLabel('Tipo de plan',{exact:true}).selectOption('monthly');
    await old.getByRole('button',{name:'Ordenar por unidad',exact:true}).click();
    await young.getByLabel('Unidad o cliente',{exact:true}).fill('sin resultados');
    assert.equal(await young.locator('tbody tr').count(),0);
    assert.equal(await all(young).isDisabled(),true);
    assert.equal(await young.getByRole('button',{name:'Descargar Excel',exact:true}).isDisabled(),true);
    assert.equal(await old.getByRole('button',{name:'Descargar Excel',exact:true}).isEnabled(),true);
    await young.getByRole('button',{name:'Limpiar filtros',exact:true}).click();
    assert.deepEqual(await units(young),['E01','C01']);
    assert.equal(await old.getByLabel('Tipo de plan',{exact:true}).inputValue(),'monthly','Clearing filters only affects its group');
    assert.equal(await old.getByRole('button',{name:'Ordenar por unidad',exact:true}).locator('..').locator('..').getAttribute('aria-sort'),'descending');
    await rowCheck('C01').check();assert.equal(await all(young).evaluate(el=>el.indeterminate),true);
    await young.getByLabel('Tipo de plan',{exact:true}).selectOption('daily');
    assert.equal(await all(young).isChecked(),true);
    assert.equal(await young.getByText('✓ Todos con check',{exact:true}).count(),0,'Hidden unchecked active units prevent a complete-group badge');
    assert.equal(await young.getByText('1 de 2 con check',{exact:true}).isVisible(),true);
    await young.getByLabel('Tipo de plan',{exact:true}).selectOption('all');
    assert.equal(await all(old).evaluate(el=>el.indeterminate),false);
    await all(young).check();await all(old).check();
    assert.equal(await young.getByText('✓ Todos con check',{exact:true}).isVisible(),true,'Inactive unchecked units do not prevent group completion');
    assert.equal(await old.getByText('✓ Todos con check',{exact:true}).isVisible(),true);
    await old.getByRole('button',{name:'Contraer grupo 1 a menos de 2 años',exact:true}).click();
    assert.equal(await old.locator('.cxc-aging-group-body').isHidden(),true);
    assert.equal(await old.getByRole('button',{name:'Expandir grupo 1 a menos de 2 años',exact:true}).getAttribute('aria-expanded'),'false');
    assert.equal(await old.getByText('✓ Todos con check',{exact:true}).isVisible(),true,'The complete-group badge remains visible when collapsed');
    assert.equal(await young.locator('.cxc-aging-group-body').isVisible(),true,'Collapsing a group leaves other groups open');
    await young.getByRole('button',{name:'Contraer grupo Hasta 30 días',exact:true}).click();
    await old.getByRole('button',{name:'Expandir grupo 1 a menos de 2 años',exact:true}).click();
    assert.equal(await young.locator('.cxc-aging-group-body').isHidden(),true,'Expanding one group leaves the other collapsed');
    assert.equal(await old.getByLabel('Tipo de plan',{exact:true}).inputValue(),'monthly','Collapsing preserves filters');
    assert.equal(await rowCheck('E02').isChecked(),true,'Collapsing preserves checks');
    await rowCheck('E02').uncheck();
    assert.equal(await old.getByText('✓ Todos con check',{exact:true}).count(),0,'Removing a check clears completion');
    await rowCheck('E02').check();
    await young.getByRole('button',{name:'Expandir grupo Hasta 30 días',exact:true}).click();
    await young.getByLabel('Saldo de renta mínimo ($)',{exact:true}).fill('150');
    assert.deepEqual(await units(young),['E01']);
    await all(young).uncheck();
    await young.getByRole('button',{name:'Limpiar filtros',exact:true}).click();
    assert.equal(await rowCheck('C01').isChecked(),true,'A filter preserves hidden row checks');
    assert.equal(await rowCheck('E01').isChecked(),false);
    assert.equal(await rowCheck('E02').isChecked(),true);
    await page.evaluate(()=>window.updateFixtureUnitStatus('E01','taller'));
    await young.getByText('✓ Todos con check',{exact:true}).waitFor();
    assert.deepEqual(await units(young),['C01'],'A newly inactive unit leaves the report immediately');
    assert.match(await young.locator('.cxc-aging-group-heading').innerText(),/1 de 1 unidades/);
    await page.evaluate(()=>window.updateFixtureUnitStatus('E01','activo'));
    await rowCheck('E01').waitFor();
    assert.equal(await young.getByText('✓ Todos con check',{exact:true}).count(),0,'A reactivated unchecked unit is included in completion');
    await young.getByRole('button',{name:'Limpiar checks',exact:true}).click();
    assert.equal(await rowCheck('C01').isChecked(),false);assert.equal(await rowCheck('E02').isChecked(),true,'Clear checks only affects its group');
    await young.getByLabel('Saldo de renta mínimo ($)',{exact:true}).fill('300');
    await young.getByLabel('Saldo de renta máximo ($)',{exact:true}).fill('100');
    assert.equal(await young.getByRole('alert').count(),1);assert.equal(await old.getByRole('alert').count(),0);
    await young.getByRole('button',{name:'Limpiar filtros',exact:true}).click();
    await young.getByLabel('Tipo de plan',{exact:true}).selectOption('daily');
    await young.getByLabel('Próximo pago',{exact:true}).selectOption('tomorrow');
    await old.getByLabel('Próximo pago',{exact:true}).selectOption('next_7');
    await rowCheck('C01').check();
    async function excel(group,label){
      const visible=await units(group);const pending=page.waitForEvent('download');
      await group.getByRole('button',{name:'Descargar Excel',exact:true}).click();
      const download=await pending;const file=`artifacts/aging-group-${label}-${viewport.width}.xlsx`;
      await download.saveAs(file);const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(file);
      const sheet=wb.getWorksheet('Saldos de renta');
      assert.deepEqual(sheet.getRow(7).values.slice(1),['Check','Unidad','Cliente','Tipo de plan','Antigüedad (días)','Último abono','Días sin abonar','Próximo pago','Días para próximo pago','Saldo de renta']);
      const actual=[];for(let i=8;i<=sheet.rowCount;i++){actual.push(sheet.getCell(i,2).value);assert.equal(typeof sheet.getCell(i,10).value,'number');assert(sheet.getCell(i,6).value instanceof Date);assert(sheet.getCell(i,8).value instanceof Date);assert.equal(sheet.getCell(i,9).value,label==='young'?1:4);}
      assert.deepEqual(actual,visible,'Excel includes only the visible rows of its own group');
      assert.equal(sheet.getCell('J5').value.result,label==='young'?100:600);
      return sheet;
    }
    const youngExcel=await excel(young,'young');assert.equal(youngExcel.getCell('A8').value,'Sí');assert.match(youngExcel.getCell('A3').value,/Diario/);assert.match(youngExcel.getCell('A3').value,/Próximo pago: Mañana/);
    const oldExcel=await excel(old,'old');assert.match(oldExcel.getCell('A3').value,/Mensual/);assert.match(oldExcel.getCell('A4').value,/Unidad/);assert.match(oldExcel.getCell('A3').value,/Próximo pago: Próximos 7 días/);
    await report.getByLabel('Agrupar clientes',{exact:true}).selectOption('all');
    const flat=report.getByRole('region',{name:'Listado de clientes',exact:true});await filters(flat);
    assert.equal(await flat.getByLabel('Tipo de plan',{exact:true}).inputValue(),'all');
    assert.equal(await flat.getByLabel('Próximo pago',{exact:true}).inputValue(),'all');
    assert.deepEqual(await units(flat),['E02','E01','C01']);
    await report.getByLabel('Agrupar clientes',{exact:true}).selectOption('tenure');
    assert.deepEqual(await units(young),['C01']);assert.equal(await old.getByLabel('Tipo de plan',{exact:true}).inputValue(),'monthly','Group filters survive a view switch');
    assert.equal(await young.getByLabel('Próximo pago',{exact:true}).inputValue(),'tomorrow');
    await filters(young);
    await young.getByLabel('Días sin abonar',{exact:true}).selectOption('1_7');
    await page.evaluate(()=>window.updateFixturePayments('loading'));
    await young.getByText('Confirma los últimos abonos para ver los resultados de este filtro.',{exact:true}).waitFor();
    assert.equal(await young.locator('tbody tr').count(),0);assert.deepEqual(await units(old),['E02']);
    await page.evaluate(()=>window.updateFixturePayments('error'));await report.getByRole('alert').filter({hasText:'No se pudieron confirmar'}).waitFor();
    await report.getByRole('button',{name:'Actualizar pagos',exact:true}).click();await rowCheck('C01').waitFor();
    await page.evaluate(()=>{window.agingGroupBeforeRefresh=document.querySelector('.cxc-aging-group');});
    const summaryBeforeRefresh=await report.locator('.cxc-aging-summary').innerText();
    const groupBeforeRefresh=await young.boundingBox();
    await page.evaluate(()=>window.updateFixtureRoute('loading'));
    assert.deepEqual(await units(young),['C01'],'A background route refresh preserves confirmed rows');
    assert.deepEqual(await units(old),['E02']);
    assert.equal(await report.locator('.cxc-aging-summary').innerText(),summaryBeforeRefresh,'Refreshing must not flash zero balances');
    assert.equal(await page.evaluate(()=>window.agingGroupBeforeRefresh===document.querySelector('.cxc-aging-group')),true,'Group DOM and local state survive refresh');
    assert.deepEqual(await young.boundingBox(),groupBeforeRefresh,'No loading paragraph shifts the report during refresh');
    assert.equal(await report.getByRole('button',{name:'Actualizar ruta',exact:true}).isDisabled(),true);
    assert.equal(await young.getByLabel('Próximo pago',{exact:true}).inputValue(),'tomorrow');
    assert.equal(await rowCheck('E02').isChecked(),true);
    await page.evaluate(()=>window.updateFixtureRoute('error'));
    await report.getByRole('alert').filter({hasText:'Se conserva la última ruta confirmada'}).waitFor();
    assert.deepEqual(await units(young),['C01'],'Refresh errors keep the last confirmed route visible with a warning');
    await page.evaluate(()=>window.updateFixtureRoute('ready',['C02','C01']));
    assert.equal(await rowCheck('C01').count(),0,'A refreshed route still removes units newly sent to route');
    await page.evaluate(()=>window.updateFixtureRoute('ready'));
    await rowCheck('C01').waitFor();
    await page.evaluate(()=>window.updateFixtureRoute('loading',['C02'],false));
    await report.getByText('Confirma la ruta para ver las unidades fuera de ruta.',{exact:true}).waitFor();
    assert.equal(await report.locator('tbody tr').count(),0);
    await page.evaluate(()=>window.updateFixtureRoute('error',['C02'],false));await report.getByRole('alert').filter({hasText:'No se pudo confirmar'}).waitFor();
    await report.getByRole('button',{name:'Actualizar ruta',exact:true}).click();await rowCheck('C01').waitFor();
    await filters(young);assert.equal(await young.getByLabel('Tipo de plan',{exact:true}).inputValue(),'daily');
    assert.equal(await rowCheck('E02').isChecked(),true);
    await page.reload();await rowCheck('C01').waitFor();assert.equal(await rowCheck('C01').isChecked(),true);assert.equal(await rowCheck('E02').isChecked(),true);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:`artifacts/receivables-aging-independent-${viewport.width}.png`,fullPage:true});
    await page.goto('https://fixture.invalid/');
    assert.equal(await report.locator('.cxc-aging-group').count(),3,'Combined report retains the group with charges only');
    assert.equal(await report.getByRole('button',{name:'Descargar Excel',exact:true}).count(),0);
    assert.equal(await report.getByRole('columnheader',{name:/Estado de ruta/}).count(),0);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await page.close();
  }
  console.log('PASS aging: independent group filters, sort/reset, empty results, group checks/partial states, hidden checks, separate Excel with numeric rent and dates, no route column, strict outside-route scope, loading/error states, view switching, persistence and desktop/mobile. No database writes.');
} finally {await browser.close();}
