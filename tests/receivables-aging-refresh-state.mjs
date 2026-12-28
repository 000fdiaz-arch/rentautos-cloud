import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Run against a frozen release with AGING_SOURCE_ROOT to check the deployed code.
const sourceRoot=path.resolve(process.env.AGING_SOURCE_ROOT??'.');
const source=file=>JSON.stringify(path.join(sourceRoot,file).replaceAll('\\','/'));
const built=await build({stdin:{resolveDir:sourceRoot,loader:'tsx',contents:`
  import React from 'react'; import {createRoot} from 'react-dom/client';
  import {ReceivablesAgingReport} from ${source('src/pages/receivables/ReceivablesAgingReport.tsx')};
  import ${source('src/styles.css')};
  import ${source('src/pages/receivables/productionSnapshot.css')};
  const now=new Date('2026-11-27T18:00:00Z');
  const rows=Array.from({length:110},(_,i)=>({
    id:'account-'+i,unitId:(i<100?'A':'O')+String(i+1).padStart(3,'0'),
    name:'Cliente de prueba '+String(i+1).padStart(3,'0'),
    plan:i>=100?'monthly':i%4===0?'weekly':'daily',hasActiveClient:true,operationalStatus:'activo',
    totalPending:100+i,totalOtherCharges:0,lastPaymentDate:'2026-11-26',nextDueDate:'2026-11-20',
  }));
  const clients=rows.map((row,i)=>({id:row.id,frequency:row.plan,rentAmount:100,balance:row.totalPending,
    installmentsPaid:i>=100?16:1,installmentsRemaining:100,advanceBalance:0}));
  function Fixture(){
    const [route,setRoute]=React.useState({status:'ready',hasConfirmedSnapshot:true,clientIds:new Set()});
    const refresh=()=>{setRoute(current=>({...current,status:'loading'}));return new Promise(resolve=>{
      window.finishAgingRefresh=(ids=[])=>{setRoute({status:'ready',hasConfirmedSnapshot:true,clientIds:new Set(ids)});resolve();};
      window.failAgingRefresh=()=>{setRoute(current=>({...current,status:'error'}));resolve();};
    });};
    window.refreshAgingRoute=refresh;
    return <main><h1>Prueba de conservación de la lista</h1><ReceivablesAgingReport rows={rows} clients={clients}
      now={now} rentOnly checkStorageKey="aging-refresh-state:owner:portfolio:2026-11-27"
      route={{...route,onRefresh:refresh}} /></main>;
  }
  createRoot(document.getElementById('root')).render(<Fixture/>);
`},bundle:true,write:false,outdir:'out',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'}});
const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text;
const css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
const browser=await chromium.launch();
const results=[];
fs.mkdirSync('artifacts',{recursive:true});
try{
  for(const viewport of[{width:1440,height:900},{width:390,height:844}]){
    const page=await browser.newPage({viewport,timezoneId:'America/Panama'});
    page.setDefaultTimeout(8000);
    const errors=[],external=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).hostname==='aging-refresh.invalid')return route.fulfill({contentType:'text/html',body:`<html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${js.replaceAll('</script','<\\/script')}</script></html>`});
      external.push(route.request().url());return route.abort();
    });
    await page.goto('https://aging-refresh.invalid/');
    await page.getByRole('button',{name:'Antigüedad y saldos',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Antigüedad y saldos',exact:true});
    const young=dialog.getByRole('region',{name:'Antigüedad: Hasta 30 días',exact:true});
    const old=dialog.getByRole('region',{name:'Antigüedad: 1 a menos de 2 años',exact:true});
    await young.getByRole('checkbox',{name:'Marcar unidad A001',exact:true}).check();
    await young.getByRole('checkbox',{name:'Marcar unidad A050',exact:true}).check();
    await old.getByRole('button',{name:'Contraer grupo 1 a menos de 2 años',exact:true}).click();
    await young.locator('.cxc-aging-group-filters summary').click();
    await young.getByLabel('Unidad o cliente',{exact:true}).fill('Cliente de prueba');
    await young.getByLabel('Tipo de plan',{exact:true}).selectOption('daily');
    await young.getByLabel('Próximo pago',{exact:true}).selectOption('tomorrow');
    await young.getByLabel('Días sin abonar',{exact:true}).selectOption('1_7');
    await young.getByLabel('Saldo de renta mínimo ($)',{exact:true}).fill('100');
    await young.getByLabel('Saldo de renta máximo ($)',{exact:true}).fill('200');
    await young.getByRole('button',{name:'Ordenar por unidad',exact:true}).click();
    await young.getByRole('button',{name:'Ordenar por unidad',exact:true}).click();
    assert.equal(await young.locator('tbody tr').count(),75);
    // Save the position after selecting filters; refreshing must preserve both
    // the dialog's vertical scroll and the mobile table's horizontal scroll.
    await young.evaluate(element=>{
      const dialog=element.closest('dialog'),table=element.querySelector('.cxc-aging-table-scroll');
      dialog.scrollTop=1500;table.scrollLeft=240;
      const anchor=[...element.querySelectorAll('tbody tr')].find(row=>row.getBoundingClientRect().top>=dialog.getBoundingClientRect().top+25);
      window.agingAnchor=anchor;window.agingOriginalGroup=element;
    });
    const snapshot=()=>young.evaluate(element=>{
      const dialog=element.closest('dialog'),table=element.querySelector('.cxc-aging-table-scroll');
      const old=document.querySelectorAll('.cxc-aging-group')[1];
      return {scrollTop:dialog.scrollTop,scrollLeft:table.scrollLeft,anchorUnit:window.agingAnchor.cells[1].textContent,
        anchorTop:window.agingAnchor.getBoundingClientRect().top,
        sameAnchor:window.agingAnchor.isConnected,sameGroup:element===window.agingOriginalGroup,
        filters:[...element.querySelectorAll('.cxc-aging-filters input,.cxc-aging-filters select')].map(control=>control.value),
        filtersOpen:element.querySelector('.cxc-aging-group-filters').open,
        oldCollapsed:old.querySelector('.cxc-aging-group-body').hidden,
        sort:[...element.querySelectorAll('th[aria-sort]')].map(header=>header.getAttribute('aria-sort')),
        checks:JSON.parse(localStorage.getItem('aging-refresh-state:owner:portfolio:2026-11-27')),
        visibleChecked:[...element.querySelectorAll('tbody input:checked')].map(input=>input.getAttribute('aria-label')),
        summary:document.querySelector('.cxc-aging-summary').textContent};
    });
    const initial=await snapshot();
    assert(initial.scrollTop>1000);assert(initial.sameAnchor);assert(initial.oldCollapsed);assert(initial.filtersOpen);
    assert.deepEqual(initial.checks.sort(),['account-0','account-49']);
    if(viewport.width<700)assert(initial.scrollLeft>0,'The mobile test must start with horizontal scroll');
    for(let cycle=0;cycle<5;cycle++){
      await page.evaluate(()=>{void window.refreshAgingRoute();});
      await page.waitForFunction(()=>document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
      assert.deepEqual(await snapshot(),initial,'Keep filters, checks, collapsed state, sorting, row anchor and both scroll positions during refresh');
      await page.evaluate(()=>window.finishAgingRefresh());
      await page.waitForFunction(()=>!document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
      assert.deepEqual(await snapshot(),initial,'Keep the same state and position after refresh finishes');
    }
    // Confirm that checks hidden by the plan/date filter were retained too.
    assert.equal(await young.getByRole('checkbox',{name:'Marcar unidad A050',exact:true}).isChecked(),true);
    await page.evaluate(()=>{void window.refreshAgingRoute();});
    await page.waitForFunction(()=>document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
    await page.evaluate(()=>window.finishAgingRefresh(['account-1','account-5']));
    await page.waitForFunction(()=>document.querySelectorAll('.cxc-aging-group:first-of-type tbody tr').length===73
      || document.querySelector('.cxc-aging-group tbody')?.rows.length===73);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const changed=await snapshot();
    assert.equal(changed.anchorUnit,initial.anchorUnit);
    assert.equal(changed.anchorTop,initial.anchorTop,'Removing accounts above the current row must keep that row at the same visible position');
    for(const key of['scrollLeft','sameAnchor','sameGroup','filters','filtersOpen','oldCollapsed','sort','checks','visibleChecked'])assert.deepEqual(changed[key],initial[key],key+' survives refreshed route membership');
    await page.evaluate(()=>{void window.refreshAgingRoute();});
    await page.waitForFunction(()=>document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
    await page.evaluate(()=>window.finishAgingRefresh(['account-1','account-5','account-49']));
    await page.waitForFunction(()=>document.querySelector('.cxc-aging-group tbody')?.rows.length===72);
    assert.equal(await young.getByRole('checkbox',{name:'Marcar unidad A050',exact:true}).count(),0);
    assert.deepEqual((await snapshot()).checks.sort(),['account-0','account-49'],'Checks survive even when a checked account leaves the report for the route');
    await page.evaluate(()=>{void window.refreshAgingRoute();});
    await page.waitForFunction(()=>document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
    await page.evaluate(()=>window.finishAgingRefresh());
    await page.waitForFunction(()=>document.querySelector('.cxc-aging-group tbody')?.rows.length===75);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await snapshot(),initial,'Returning accounts keep their checks and the original list position');
    const reopen=async()=>{
      await page.getByRole('button',{name:'Antigüedad y saldos',exact:true}).click();
      await dialog.waitFor({state:'visible'});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    };
    for(const method of['escape','close-button','escape']){
      if(method==='escape')await page.keyboard.press('Escape');
      else await dialog.evaluate(element=>element.querySelector('button[aria-label="Cerrar antigüedad y saldos"]').click());
      await dialog.waitFor({state:'hidden'});
      assert.equal(await page.getByRole('region',{name:'Antigüedad y saldos',exact:true}).count(),0,'The closed report is absent from the accessibility tree');
      await reopen();
      assert.deepEqual(await snapshot(),initial,'Closing and reopening with '+method+' restores every filter, check, collapsed group, sort and both scroll positions');
    }
    // Refreshes can also finish while the report is closed. Reopen at the
    // previous account rather than an offset shifted by removed rows above it.
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>{void window.refreshAgingRoute();});
    await page.evaluate(()=>window.finishAgingRefresh(['account-1','account-5']));
    await reopen();
    const reopenedChanged=await snapshot();
    assert.equal(reopenedChanged.anchorUnit,initial.anchorUnit);
    assert.equal(reopenedChanged.anchorTop,initial.anchorTop,'Reopening after route changes keeps the same visible account');
    for(const key of['scrollLeft','filters','filtersOpen','oldCollapsed','sort','checks','visibleChecked'])assert.deepEqual(reopenedChanged[key],initial[key],key+' survives refresh while closed');
    await page.screenshot({path:`artifacts/aging-refresh-preserved-${viewport.width}.png`});
    await dialog.getByLabel('Agrupar clientes',{exact:true}).selectOption('all');
    const flat=dialog.getByRole('region',{name:'Listado de clientes',exact:true});
    await flat.locator('.cxc-aging-group-filters summary').click();
    await flat.getByLabel('Próximo pago',{exact:true}).selectOption('next_7');
    await flat.getByLabel('Saldo de renta mínimo ($)',{exact:true}).fill('150');
    assert.equal(await flat.locator('tbody tr').count(),60);
    await flat.evaluate(element=>{element.closest('dialog').scrollTop=1200;element.querySelector('.cxc-aging-table-scroll').scrollLeft=180;});
    const flatSnapshot=()=>flat.evaluate(element=>({
      top:element.closest('dialog').scrollTop,left:element.querySelector('.cxc-aging-table-scroll').scrollLeft,
      filters:[...element.querySelectorAll('.cxc-aging-filters input,.cxc-aging-filters select')].map(control=>control.value),
      grouping:element.closest('dialog').querySelector('select[aria-label="Agrupar clientes"]').value,
    }));
    const flatBefore=await flatSnapshot();
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await reopen();
    assert.deepEqual(await flatSnapshot(),flatBefore,'The complete list also restores its grouping, filters and scroll positions');
    await flat.getByRole('button',{name:'Limpiar filtros',exact:true}).click();
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await reopen();
    assert.equal(await flat.getByLabel('Próximo pago',{exact:true}).inputValue(),'all','Cleared filters stay cleared after reopening');
    assert.equal(await flat.getByLabel('Saldo de renta mínimo ($)',{exact:true}).inputValue(),'');
    results.push({viewport,passed:true,unchangedRefreshes:5,membershipRefreshes:3,rows:75,scrollTop:initial.scrollTop,scrollLeft:initial.scrollLeft,anchor:initial.anchorUnit,
      filters:true,visibleAndHiddenChecks:true,removedAndReturningChecks:true,collapsedGroup:true,sorting:true,verticalAndHorizontalScroll:true,anchorPreservedWhenRowsAboveLeave:true,
      closeReopen:{escape:true,closeButton:true,filters:true,scroll:true,collapsedGroups:true,refreshWhileClosed:true,completeList:true,clearFilters:true}});
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    await page.close();
  }
  fs.writeFileSync('artifacts/aging-refresh-state-verification.json',JSON.stringify({passed:true,sourceRoot,results},null,2));
  console.log('PASS aging state: desktop/mobile, 110 accounts, refreshes and close/reopen with Escape and Close; filters, checks, collapsed groups, sorting, row anchor and both scroll positions preserved, including route changes while closed. No database writes.');
}finally{await browser.close();}
