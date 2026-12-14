const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5282';

// Deterministic OCR exercises the real pipeline and UI. The existing reader
// suites separately cover actual PDF/OCR parsing and handwriting accuracy.
const ocr = `
  export const PSM = { SPARSE_TEXT: '11', SINGLE_LINE: '7', SINGLE_WORD: '8', SINGLE_CHAR: '10' };
  window.readerStats = { created: 0, terminated: 0, calls: [], parameters: [] };
  export async function createWorker(language, mode, {logger}) {
    const id = ++window.readerStats.created;
    logger({ status: 'loading language traineddata', progress: 1 });
    return {
      id,
      async setParameters(params) { window.readerStats.parameters.push({id, ...params}); },
      async terminate() { window.readerStats.terminated++; },
      async recognize(source) {
        let image = source;
        if(typeof source === 'string') { image = new Image(); image.src = source; await image.decode(); }
        const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
        const full = height === 1600;
        window.readerStats.calls.push({id, width, height, full});
        if(window.mockMode === 'error') throw new Error('OCR failed');
        logger({status:'loading language traineddata',progress:1});
        logger({status:'recognizing text',progress:.42});
        if(window.pauseOcr) { window.pauseOcr = false; await new Promise(resolve => window.resumeOcr = resolve); }
        const title = window.mockMode === 'panapass' ? 'CONTRATO DE AFILIACION PANAPASS' : 'REGISTRO UNICO DE PROPIEDAD VEHICULAR';
        const values = [title,'MARCA: KIA','MODELO: PICANTO','ANO: 2024','PLACA: AB1234','NUMERO DE MOTOR: MOTOR1234567','NUMERO DE CHASIS: KNAB2512AMT234567','COLOR: PLATEADO','TRANSMISION: AUTOMATICA'];
        if(window.mockMode === 'vision') values.splice(6,1);
        if(window.mockMode === 'panapass') values.push('No. de Panapass: 001304217');
        if(window.mockMode === 'insurance') { values[0]='POLIZA DE SEGURO DE AUTOMOVILES';values.splice(2,0,title); }
        let text = full ? values.slice(window.mockMode === 'faint' ? 1 : 0).join('\\n') : (height < 200 ? 'NUMERO DE MOTOR: MOTOR1234567' : title);
        if(!full && height < 200 && window.mockMode === 'engineConflict' && ++window.engineChecks === 2) text='NUMERO DE MOTOR: M0TOR1234567';
        const lines = values.map((text,index) => ({text,confidence:95,bbox:{x0:100,x1:800,y0:100+index*90,y1:130+index*90},words:[{text,confidence:95}]}));
        if(window.mockMode === 'faint') lines.shift();
        logger({status:'recognizing text',progress:1});
        return {data:{text,confidence:95,blocks:full?[{paragraphs:[{lines}]}]:[]}};
      }
    };
  }
  export default { PSM, createWorker };
`;

(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:1000}}), errors = [];
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/tesseract__js.js*', route => route.fulfill({contentType:'application/javascript',body:ocr}));
    await page.route('**/rest/v1/**', route => route.fulfill({json:[]}));
    await page.route('**/src/cloud/fleetDocumentVision.ts*', route => route.fulfill({contentType:'application/javascript',body:`
      export async function fleetDocumentVisionAvailable(){window.visionStatusCalls=(window.visionStatusCalls||0)+1;return window.useVision === true}
      export async function readFleetDocumentVision(){await new Promise(resolve=>window.finishVision=resolve); return null}
    `}));
    await page.goto(url + '/tests/fixtures/fleet-workspace.html');
    const result = await page.evaluate(async () => {
      const {analyzeFleetVehicleDocuments} = await import('/src/pages/controlUnits/fleetVehicleDocumentOcr.ts');
      const canvas = document.createElement('canvas'); canvas.width=1200;canvas.height=1600;
      canvas.getContext('2d').fillRect(0,0,1200,1600);
      const file = new File([await new Promise(resolve=>canvas.toBlob(resolve))],'documento.png',{type:'image/png'});
      const run = async mode => {
        window.mockMode=mode;
        window.engineChecks=0;
        const events=[],callsBefore=window.readerStats.calls.length;
        let report;
        const data = await analyzeFleetVehicleDocuments([file],event=>events.push(event),undefined,{vision:mode==='panapass',ownerId:'11111111-1111-4111-8111-111111111111',onReport:value=>report=value});
        return {data,events,calls:window.readerStats.calls.slice(callsBefore),issues:report.issues,kind:report.sources[0].kind};
      };
      const normal=await run('normal'),faint=await run('faint');
      // Failure must discard the reader; the next analysis starts cleanly.
      try {await run('error')} catch {}
      const recovered=await run('normal');
      const insurance=await run('insurance');
      const engineConflict=await run('engineConflict');
      window.useVision=true;
      const panapass=await run('panapass');
      return {normal,faint,recovered,insurance,engineConflict,panapass,visionStatusCalls:window.visionStatusCalls||0,stats:window.readerStats};
    });
    for(const sample of [result.normal,result.faint,result.recovered]) {
      assert.equal(sample.data.engine_serial,'MOTOR1234567');
      assert.equal(sample.data.chassis_serial,'KNAB2512AMT234567');
      assert.equal(sample.data.transmission,'Automático');
      assert.equal(sample.calls.filter(call=>call.full).length,1,'Reuse the first full-page OCR.');
      assert.ok(sample.calls.some(call=>call.height<200),'Keep focused engine verification.');
      assert.equal(sample.issues.length,0);
      assert.ok(sample.events.some(event=>event.progress===null && event.label==='Preparando comprobación de campos'));
      assert.ok(sample.events.some(event=>event.progress===.42 && event.label==='Leyendo texto de la página'));
      assert.equal(sample.events.at(-1).label,'Lectura completada');
    }
    assert.equal(result.normal.calls.length,3,'Full image plus two engine checks; no separate header scan.');
    assert.equal(result.faint.calls.length,4,'Preserve enhanced-header fallback.');
    assert.equal(result.insurance.kind,'seguro','The focused title takes priority over references to another document in the body.');
    assert.equal(result.engineConflict.data.engine_serial,undefined,'A high-confidence initial engine must not bypass disagreeing focused reads.');
    assert.ok(result.engineConflict.issues.some(issue=>issue.field==='engine_serial' && issue.reason==='uncertain'));
    assert.equal(result.panapass.kind,'panapass','Keep content-based document classification.');
    assert.deepEqual(result.panapass.data,{},'Classify the attachment without extracting its account.');
    assert.equal(result.panapass.issues.length,0,'No account review is generated.');
    assert.equal(result.visionStatusCalls,0,'A Panapass-only batch must not call the paid vision service.');
    assert.ok(!result.panapass.events.some(event=>/manuscrit|casilla/i.test(event.label)),'No handwriting or fixed-cell reading.');
    assert.equal(result.stats.created,2,'Reuse reader between successful analyses, replace after failure.');
    assert.equal(result.stats.terminated,1);

    const leases = await page.evaluate(async () => {
      const {acquireFleetDocumentWorker} = await import('/src/pages/controlUnits/fleetDocumentWorker.ts');
      const firstEvents=[],secondEvents=[];
      const first=await acquireFleetDocumentWorker(event=>firstEvents.push(event));
      await first.worker.setParameters({tessedit_char_whitelist:'0123456789'});
      const second=await acquireFleetDocumentWorker(event=>secondEvents.push(event));
      const distinct=first.worker!==second.worker;
      await first.release(true);await second.release(true);
      const next=await acquireFleetDocumentWorker(()=>{});
      const reset=window.readerStats.parameters.at(-1).tessedit_char_whitelist==='';
      await next.release(false);
      return {distinct,reset,firstEvents,secondEvents};
    });
    assert.equal(leases.distinct,true);assert.equal(leases.reset,true);
    assert.equal(leases.firstEvents.length,0,'A second lease must not notify the first form.');

    // Hold a real OCR stage open and verify the rendered fraction and label.
    await page.getByRole('button',{name:'Nuevo auto',exact:true}).click();
    await page.evaluate(()=>{window.pauseOcr=true;window.mockMode='normal'});
    const chooser=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Elegir documentos',exact:true}).click();
    const image=await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1600;return canvas.toDataURL().split(',')[1]});
    await (await chooser).setFiles({name:'documento.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await page.waitForFunction(()=>typeof window.resumeOcr==='function');
    const bar=page.getByRole('progressbar',{name:'Avance de la etapa actual'});
    assert.equal(await bar.getAttribute('value'),'0.42');
    assert.equal(await bar.getAttribute('aria-valuetext'),'Leyendo texto de la página');
    assert.ok((await page.locator('.fleet-doc-ocr-status').innerText()).includes('42% de esta etapa'));
    fs.mkdirSync('artifacts',{recursive:true});
    await page.screenshot({path:'artifacts/fleet-reading-progress.png',fullPage:true});
    await page.evaluate(()=>window.resumeOcr());
    await page.waitForFunction(()=>!document.querySelector('.fleet-doc-ocr-status progress'));

    // A remote call reports no percentage and cannot mark the analysis complete.
    await page.evaluate(async () => {
      const {analyzeFleetVehicleDocuments} = await import('/src/pages/controlUnits/fleetVehicleDocumentOcr.ts');
      const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1600;
      const file=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'vision.png',{type:'image/png'});
      window.mockMode='vision';window.useVision=true;window.visionEvents=[];
      window.visionPending=analyzeFleetVehicleDocuments([file],event=>window.visionEvents.push(event),undefined,{ownerId:'owner'});
    });
    await page.waitForFunction(()=>typeof window.finishVision==='function');
    const waiting=await page.evaluate(()=>window.visionEvents.at(-1));
    assert.equal(waiting.progress,null);
    assert.ok(waiting.label.startsWith('Segunda lectura'));
    assert.equal(await page.evaluate(()=>window.visionEvents.some(event=>event.label==='Lectura completada')),false);
    await page.evaluate(async()=>{window.finishVision();await window.visionPending});
    assert.equal(await page.evaluate(()=>window.visionEvents.at(-1).label),'Lectura completada');

    // Exercise the existing-auto panel from the reported screen. Hold the
    // remote read and the upload separately: neither may inherit OCR's 100%.
    const edit=await browser.newPage({viewport:{width:390,height:844}});
    edit.setDefaultTimeout(20000);
    edit.on('pageerror',error=>errors.push(error.message));
    await edit.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:ocr}));
    await edit.route('**/rest/v1/**',route=>route.fulfill({json:route.request().method()==='POST'?route.request().postDataJSON():[]}));
    await edit.route('**/src/cloud/fleetDocumentVision.ts*',route=>route.fulfill({contentType:'application/javascript',body:`
      export async function fleetDocumentVisionAvailable(){return true}
      export async function readFleetDocumentVision(){await new Promise(resolve=>window.finishVision=resolve);return null}
    `}));
    let reachedUpload;
    const uploadReached=new Promise(resolve=>reachedUpload=resolve);
    await edit.route('**/storage/v1/**',route=>reachedUpload(route));
    await edit.goto(url+'/tests/fixtures/fleet-workspace.html?incomplete');
    await edit.getByRole('button',{name:/^Pendientes \(/}).click();
    await edit.locator('.fleet-incomplete-card').filter({hasText:'A01'}).getByRole('button',{name:'Completar ficha'}).click();
    await edit.getByRole('tab',{name:'Documentos',exact:true}).click();
    await edit.evaluate(()=>{window.mockMode='vision'});
    await edit.getByLabel('Subir documentos del auto',{exact:true}).setInputFiles({name:'A01 registro.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await edit.waitForFunction(()=>typeof window.finishVision==='function');
    const editBar=edit.getByRole('progressbar',{name:'Lectura de documentos'});
    assert.equal(await editBar.getAttribute('value'),null,'Remote read must be indeterminate.');
    assert.ok((await edit.locator('.fleet-documents-batch-status').innerText()).includes('Segunda lectura'));
    assert.equal(await edit.locator('.fleet-documents-batch-status small').count(),0);
    assert.ok(await edit.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await edit.screenshot({path:'artifacts/fleet-reading-indeterminate-mobile.png',fullPage:true});
    await edit.evaluate(()=>window.finishVision());
    let uploadTimer;
    const upload=await Promise.race([uploadReached,new Promise((_,reject)=>{
      uploadTimer=setTimeout(async()=>{
        await edit.screenshot({path:'artifacts/fleet-reading-save-debug.png',fullPage:true});
        reject(new Error('Upload did not start: '+await edit.locator('body').innerText()));
      },15000);
    })]);
    clearTimeout(uploadTimer);
    await edit.getByText('Guardando adjunto 1/1 · A01 registro.png',{exact:true}).waitFor();
    assert.equal(await editBar.getAttribute('value'),'0','Count completed uploads, not completed OCR.');
    await upload.fulfill({json:{Key:'test'}});
    await edit.waitForFunction(()=>!document.querySelector('[aria-label="Subir documentos del auto"]').disabled);
    assert.equal(await editBar.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS reader performance and progress: one full-resolution scan, focused fallbacks, safe worker reuse, failure recovery, isolated concurrent leases, measured OCR progress, indeterminate remote reads, completed-upload counts and mobile layout. OCR mocked.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
