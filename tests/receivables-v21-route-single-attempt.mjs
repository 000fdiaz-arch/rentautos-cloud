import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createDraftHarness} from './fixtures/cxc-drafts-harness.mjs';

const browser=await chromium.launch();
try{
 for(const width of [1366,390]){
  const fixture=await createDraftHarness({realManagement:true}),{state}=fixture;
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Panama',hasTouch:width===390,isMobile:width===390});
  await fixture.attach(context);const page=await context.newPage();page.setDefaultTimeout(10000);
  await page.clock.install({time:new Date('2026-12-19T18:00:00Z')});
  await page.goto('http://127.0.0.1:5174/draft-test?actor=jose');
  await page.getByRole('dialog',{name:'Retomar gestión pendiente',exact:true}).waitFor({state:'detached'});
  await page.getByRole('button',{name:'Ver todas',exact:true}).click();
  await page.locator('.ar-essential-unit').waitFor();
  await page.getByRole('searchbox').fill('B04');
  await page.getByRole('button',{name:'Buscar',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==='B04');
  assert.equal(await page.locator('.ar-essential-unit').innerText(),'B04');
  const before=state.publications.length;
  await page.getByRole('button',{name:'Enviar a ruta',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'B04 · Cliente B04',exact:true});
  await modal.getByLabel('Monto a cobrar',{exact:true}).fill('212');
  await modal.getByLabel(/^Ruta/).selectOption('WC');
  await modal.getByLabel(/^Comentario para el cobrador/).fill('Enviar en el primer intento');
  await modal.getByRole('button',{name:'Listo',exact:true}).click();
  await modal.waitFor({state:'detached'});
  await page.getByText('B04 · Enviada a ruta.',{exact:true}).waitFor();
  assert.equal(state.publications.length,before+1);
  assert.equal(state.managementWrites.length,1,'One form confirmation produces one protected save');
  assert.equal(Object.hasOwn(state.managementWrites[0].p_changes[0].expected,'isRouteTagged'),false,'Exercise a legacy record without the route flag');
  assert.equal(state.records.B04.isRouteTagged,true);
  assert.equal(await page.getByRole('button',{name:'Enviar a ruta',exact:true}).count(),0);
  console.log(`PASS ${width}px real page, activity guard and draft backup: one form confirmation publishes once.`);
  await context.close();
  assert.deepEqual(state.errors,[]);assert.deepEqual(state.forbidden,[]);
 }
}finally{await browser.close()}
