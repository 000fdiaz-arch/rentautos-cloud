import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createDraftHarness } from './fixtures/cxc-drafts-harness.mjs';

const captureBefore=process.argv.includes('--capture-before');
const browser=await chromium.launch();
const results=[];
try {
  for(const width of captureBefore?[390]:[390,1366]) {
    const fixture=await createDraftHarness({sundayReservations:true,allPortfolios:true,allDue:true});
    const {state}=fixture;
    for(const record of Object.values(state.records))record.status='pending';
    state.records.E02={status:'contacted',comment:'',updatedAt:'2026-12-29T22:59:21.499Z',supportNote:'Nota de E02',
      operationalReviewChecks:{unitId:'E02',status:'activo',whatsAppBalancesReviewed:true,updatedAt:'2026-12-29T22:59:21.499Z'}};
    state.routeRows=[{clientId:'E02',unitId:'E02',releaseAmount:70,routeAssignment:'PTY',publishedAt:'2026-12-28T15:00:07Z',removedAt:'2026-12-28T15:00:36Z'}];
    state.contactRows.set('C01:morning',{userId:'owner',clientId:'C01',contactDate:'2026-12-30',shift:'morning',result:'contacted',updatedAt:'2026-12-30T14:00:00Z'});
    const context=await browser.newContext({viewport:{width,height:900},timezoneId:'America/Panama'});
    await fixture.attach(context);
    const requests=[],failures=[
      {code:'40001',message:'La gestión cambió en otra sesión. Recarga antes de limpiar.'},
      {code:'55P03',message:'Hay una gestión en curso en otro equipo. Espera a que termine.'},
      {code:'42501',message:'No tienes permiso para limpiar esta cartera.'},
      {network:true,message:'Failed to fetch'}
    ];
    let pending;
    await context.route('**/fixture/rpc/clear_cxc_v21_portfolio_management_protected',route=>{
      const args=route.request().postDataJSON();requests.push(args);pending=route;
    });
    const page=await context.newPage();page.setDefaultTimeout(10000);
    await page.clock.install({time:new Date('2026-12-30T15:00:00Z')});
    await page.goto('http://127.0.0.1:5174/draft-test?actor=yomira');
    const clear=page.getByRole('button',{name:'Limpiar gestión',exact:true});
    await page.waitForFunction(()=>!document.querySelector('.ar-clear-management')?.disabled);
    await clear.click();
    const dialog=page.getByRole('dialog',{name:'Limpiar gestión',exact:true});
    assert((await dialog.innerText()).includes('Yomira · C, E'));
    const confirm=dialog.getByRole('button',{name:'Limpiar gestion',exact:true});
    await dialog.getByRole('textbox').fill('LIMPIAR GESTION');
    const before=structuredClone({records:state.records,contacts:[...state.contactRows],routes:state.routeRows});
    for(const failure of captureBefore?failures.slice(0,1):failures) {
      const previousCount=requests.length;
      await confirm.click();await page.waitForFunction(()=>document.querySelector('[data-cxc-clear-dialog] button.button.danger')?.textContent==='Limpiando...');
      assert.equal(requests.length,previousCount+1);
      assert.equal(requests.at(-1).p_portfolio,'yomira');
      assert.equal(requests.at(-1).p_date,'2026-12-30');
      assert.equal(requests.at(-1).p_expected.E02.status,'contacted');
      assert.equal(requests.at(-1).p_next,undefined);
      assert.deepEqual({records:state.records,contacts:[...state.contactRows],routes:state.routeRows},before,'A click must wait for confirmation');
      if(failure.network)await pending.abort();
      else await pending.fulfill({status:409,json:failure});
      await confirm.waitFor();
      if(captureBefore) {
        await page.getByText('No se pudo limpiar la gestión de cobranza.',{exact:true}).waitFor();
        assert.equal(await dialog.getByText(failure.message,{exact:true}).count(),0,'Before the fix, the error is outside the modal');
        await page.screenshot({path:'artifacts/yomira-clear-hidden-error-before-390.png',fullPage:true});
        results.push({width,hiddenServerError:true,clearCalls:requests.length,productionMutations:0});
        break;
      }
      await dialog.getByRole('alert').getByText(failure.message,{exact:true}).waitFor();
      assert((await dialog.getByRole('alert').innerText()).includes('No se confirmó la limpieza.'));
      assert.deepEqual({records:state.records,contacts:[...state.contactRows],routes:state.routeRows},before,'A rejected clear must preserve every portfolio');
    }
    if(!captureBefore) {
      await page.screenshot({path:`artifacts/yomira-clear-visible-error-${width}.png`,fullPage:true});
      await confirm.click();await page.waitForFunction(()=>document.querySelector('[data-cxc-clear-dialog] button.button.danger')?.textContent==='Limpiando...');
      assert.equal(await dialog.getByRole('alert').count(),0,'A retry removes the previous error');
      for(const[id,record]of Object.entries(state.records))if(['C','E'].includes(id[0]))state.records[id]={status:'unassigned',comment:'',updatedAt:'2026-12-30T15:00:01Z',...(record.supportNote?{supportNote:record.supportNote}:{})};
      for(const[key,record]of state.contactRows)if(['C','E'].includes(record.clientId[0]))state.contactRows.delete(key);
      state.generation.scope++;
      const args=requests.at(-1);
      await pending.fulfill({json:{date:args.p_date,scope:'yomira',revision:1,records:state.records}});
      await dialog.waitFor({state:'detached'});
      await page.getByText('Gestión de Yomira · C, E limpiada. Las demás carteras, las notas y las rutas se conservaron.',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Contacto por la mañana: 18 pendientes',exact:true}).waitFor();
      assert.equal(state.records.E02.status,'unassigned');assert.equal(state.records.E02.supportNote,'Nota de E02');
      assert.equal(state.records.E02.operationalReviewChecks,undefined);
      assert.equal(state.contactRows.size,0);assert.deepEqual(state.routeRows,before.routes);
      const others=records=>Object.fromEntries(Object.entries(records).filter(([id])=>!['C','E'].includes(id[0])));
      assert.deepEqual(others(state.records),others(before.records));
      results.push({width,conflictVisible:true,activityErrorVisible:true,permissionErrorVisible:true,networkErrorVisible:true,successfulRetry:true,E02Reset:true,otherPortfoliosPreserved:true,productionMutations:0});
    }
    assert.deepEqual(state.errors,[]);assert.deepEqual(state.forbidden,[]);
    await context.close();
  }
  fs.writeFileSync(`artifacts/yomira-clear-feedback-${captureBefore?'before':'validation'}-20261230.json`,JSON.stringify({passed:true,results},null,2));
  console.log(JSON.stringify({passed:true,results},null,2));
}finally{await browser.close();}
