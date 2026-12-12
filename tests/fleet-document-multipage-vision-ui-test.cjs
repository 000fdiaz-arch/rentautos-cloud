const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { jsPDF } = require('jspdf');
const fs = require('node:fs');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5282';
const vin = 'ABC0DE29FG0123456', otherVin = 'ABC0DE29FG0123457';
function document(pages) { const pdf = new jsPDF(); pages.forEach((lines, index) => { if(index) pdf.addPage(); pdf.text(lines, 15, 20); }); return Buffer.from(pdf.output('arraybuffer')).toString('base64'); }
const complete = id => ['CERTIFICADO DE INSPECCION VEHICULAR','MARCA: TOYOTA','MODELO: RUSH','ANO: 2023','PLACA: AB1234','NUMERO DE MOTOR: ENGINE12345',`NUMERO DE CHASIS: ${id}`,'COLOR: GRIS','TRANSMISION: AUTOMATICA'];
const multipage = document([['CERTIFICADO DE INSPECCION VEHICULAR','Portada sin datos del auto'],complete(vin),['CERTIFICADO DE INSPECCION VEHICULAR','PLACA: AB1234']]);
const conflict = document([complete(vin),complete(otherVin)]);
const insurance = document([['SEGURO DE AUTOMOVIL','MARCA: TOYOTA','MODELO: RUSH','ANO: 2023','PLACA: AB1234','NUMERO DE MOTOR: ENGINE12345']]);
(async()=>{ const browser = await chromium.launch({headless:true}); try {
  const page = await browser.newPage({viewport:{width:1440,height:1100}}), errors = [], uploads = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/**', route => { const request = route.request(); if(new URL(request.url()).pathname.endsWith('/fleet_documents_cloud') && request.method()==='POST'){const doc=request.postDataJSON(); uploads.push(doc); return route.fulfill({json:doc});} return route.fulfill({json:[]}); });
  await page.route('**/storage/v1/**', route => route.fulfill({json:{Key:'test'}}));
  await page.route('**/src/cloud/fleetDocumentVision.ts*', route => route.fulfill({contentType:'application/javascript',body:`
    export async function fleetDocumentVisionAvailable(){return window.visionMode !== 'unavailable'}
    export async function readFleetDocumentVision(owner,image,fields){
      window.visionCalls=(window.visionCalls||0)+1;
      if(window.visionMode==='failure')throw new Error('Temporary provider failure');
      return {kind:'seguro',fields:fields.includes('chassis_serial')?{chassis_serial:{value:'${vin}',quote:'CHASIS: ${vin}',box:{x:0,y:.1,width:.9,height:.2}}}:{}};
    }` }));
  await page.goto(url+'/tests/fixtures/fleet-workspace.html?incomplete');
  const analyze = async (bytes, options={}) => page.evaluate(async ({bytes,options}) => {
    const {analyzeFleetVehicleDocuments} = await import('/src/pages/controlUnits/fleetVehicleDocumentOcr.ts');
    const file = new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],'documento.pdf',{type:'application/pdf'});
    let report,reviewed=0,beforeReview;
    const data=await analyzeFleetVehicleDocuments([file],undefined,undefined,{vision:options.vision??false,ownerId:'11111111-1111-4111-8111-111111111111',onReport:value=>{report=value},review:async value=>{reviewed++;beforeReview={...value.data};return {...value.data,chassis_serial:value.issues.find(issue=>issue.field==='chassis_serial').candidates[0].value}}});
    return {data,pages:report.pagesRead,issues:report.issues.map(issue=>({field:issue.field,reason:issue.reason})),reviewed,beforeReview,vision:report.vision,sourcePages:[...new Set(report.sources.map(s=>s.pageNumber))],evidence:report.sources.some(s=>s.evidence?.chassis_serial?.startsWith('data:image/'))};
  },{bytes,options});
  let result = await analyze(multipage); assert.equal(result.pages,3); assert.deepEqual(result.sourcePages,[1,2,3]); assert.equal(result.data.chassis_serial,vin); assert.equal(result.data.plate,'AB1234'); assert.equal(result.reviewed,0); assert.equal(result.evidence,true);
  result = await analyze(conflict); assert.equal(result.reviewed,1); assert.equal(result.beforeReview.chassis_serial,undefined); assert.equal(result.data.chassis_serial,vin); assert.equal(result.issues[0].reason,'conflict');
  await page.evaluate(()=>{window.visionMode='success';window.visionCalls=0});
  result = await analyze(insurance,{vision:true}); assert.equal(result.vision,'used'); assert.equal(result.reviewed,1); assert.equal(result.beforeReview.chassis_serial,undefined); assert.equal(result.data.chassis_serial,vin); assert.equal(await page.evaluate(()=>window.visionCalls),1);
  for(const mode of ['unavailable','failure']){await page.evaluate(mode=>window.visionMode=mode,mode); result=await analyze(insurance,{vision:true}); assert.equal(result.vision,mode==='failure'?'failed':'unavailable'); assert.equal(result.data.plate,'AB1234'); assert.equal(result.reviewed,0); assert.equal(result.data.chassis_serial,undefined);}
  await page.evaluate(()=>window.visionMode='unavailable');
  await page.getByRole('button',{name:/^Pendientes \(/}).click();
  await page.locator('.fleet-incomplete-card').filter({hasText:'A01'}).getByRole('button',{name:'Completar ficha'}).click();
  await page.getByRole('tab',{name:'Documentos',exact:true}).click();
  const input = page.getByLabel('Subir documentos del auto',{exact:true}); await input.setInputFiles({name:'A01 revisado.pdf',mimeType:'application/pdf',buffer:Buffer.from(conflict,'base64')});
  let review = page.getByRole('dialog',{name:'Revisar lecturas del documento',exact:true}); await review.waitFor({timeout:120000}); assert.equal(uploads.length,0,'Review must happen before any document write.');
  assert.ok(await review.getByRole('img').count()); await review.getByRole('button',{name:'Cancelar revisión de lecturas'}).click();
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Subir documentos del auto"]').disabled); assert.equal(uploads.length,0,'Canceled review must never fall through to uploads.');
  await input.setInputFiles({name:'A01 revisado.pdf',mimeType:'application/pdf',buffer:Buffer.from(conflict,'base64')});
  await review.waitFor({timeout:120000}); await review.getByRole('radio',{name:'Usar '+vin,exact:true}).check();
  await page.setViewportSize({width:390,height:844}); assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  fs.mkdirSync('artifacts',{recursive:true}); await page.screenshot({path:'artifacts/fleet-document-review-mobile.png',fullPage:true});
  await review.getByRole('button',{name:'Aplicar lecturas revisadas'}).click();
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Subir documentos del auto"]').disabled); assert.equal(uploads.length,1);
  const pending=page.getByRole('dialog',{name:'Completar datos pendientes',exact:true}); if(await pending.count())await pending.getByRole('button',{name:'Volver a la ficha',exact:true}).click();
  await page.getByRole('tab',{name:'Datos del auto',exact:true}).click(); assert.equal(await page.locator('.fleet-create-modal').getByLabel('Serial Chasis',{exact:true}).inputValue(),vin);
  assert.deepEqual(errors,[]);
  console.log('PASS real PDF pipeline and UI: all pages, page-2 data, conflicting identities, AI fallback with review, unavailable provider, cropped evidence, cancel-before-write and mobile layout. AI and persistence mocked.');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1});
