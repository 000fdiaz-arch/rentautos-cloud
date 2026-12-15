const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { jsPDF } = require('jspdf');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
const owner = '11111111-1111-4111-8111-111111111111';
const fleet = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
function pdf(lines) { const document = new jsPDF(); document.text(lines, 15, 20); return Buffer.from(document.output('arraybuffer')); }
const files = [
  { name: 'E31 REGISTRO UNICO.pdf', mimeType: 'application/pdf', buffer: pdf(['CERTIFICADO DE INSPECCION VEHICULAR', 'MARCA: TOYOTA', 'MODELO: YARIS', 'ANO: 2024', 'PLACA: ZZ4321', 'NUMERO DE MOTOR: ENGINE1234567', 'NUMERO DE CHASIS: JTDBR32E640123456', 'COLOR: GRIS']) },
  { name: 'E31 REVISADO.pdf', mimeType: 'application/pdf', buffer: pdf(['REGISTRO UNICO DE PROPIEDAD VEHICULAR', 'TRANSMISION: AUTOMATICA']) },
  { name: 'E31 PANAPASS.pdf', mimeType: 'application/pdf', buffer: pdf(['CONTRATO DE AFILIACION AL SISTEMA PANAPASS', 'Numero de cuenta: 0001341709']) },
  { name: 'E31 POLIZA.pdf', mimeType: 'application/pdf', buffer: pdf(['POLIZA DE SEGURO DE AUTOMOVILES', 'Poliza principal']) },
  { name: 'E31 ANEXO.pdf', mimeType: 'application/pdf', buffer: pdf(['POLIZA DE SEGURO DE AUTOMOVILES', 'Anexo de cobertura']) }
];
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const downloadDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-insurance-download-'));
  const errors = [], cars = new Map(), documents = new Map(), objects = new Map(), uploadAttempts = new Map();
  let rejectUpload = 'panapass', rejectMetadata = '', rejectFileName = '', saveCalls = 0, documentReads = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__fixture/fleet', route => route.fulfill({ json: [...cars.values()] }));
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), endpoint = new URL(request.url());
    if (endpoint.pathname.endsWith('/rpc/save_fleet_unit')) {
      saveCalls++;
      const input = request.postDataJSON().p_unit;
      cars.set(fleet, { ...input, fleet_id: fleet, user_id: owner, financial_balance: 0, financial_status: 'sin_cliente', client_id: null, catalog_photo_url: null });
      return route.fulfill({ json: { fleet_id: fleet, saved: true } });
    }
    if (endpoint.pathname.endsWith('/fleet_documents_cloud')) {
      if (request.method() === 'POST') {
        const document = request.postDataJSON();
        if (document.document_type === rejectMetadata || document.file_name === rejectFileName) return route.fulfill({ status: 400, json: { message: 'No se confirmó el registro del archivo', code: 'P0001' } });
        assert.ok(objects.has(document.storage_path));
        documents.set(document.document_type === 'seguro' ? document.document_id : document.document_type, document);
        return route.fulfill({ json: document });
      }
      if (request.method() === 'PATCH') {
        const oldPath = endpoint.searchParams.get('storage_path').slice(3);
        const entry = [...documents.entries()].find(([,doc]) => doc.storage_path === oldPath);
        if (!entry) return route.fulfill({ status: 406, json: { message: 'El adjunto cambió. Vuelve a cargar.' } });
        const patch = request.postDataJSON();
        if (patch.document_type === rejectMetadata) return route.fulfill({ status: 400, json: { message: 'No se confirmó el registro del archivo' } });
        assert.ok(objects.has(patch.storage_path));
        const updated = { ...entry[1], ...patch };
        documents.set(entry[0], updated);
        return route.fulfill({ json: updated });
      }
      documentReads++;
      return route.fulfill({ json: [...documents.values()].filter(document => `eq.${document.fleet_id}` === endpoint.searchParams.get('fleet_id')) });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/storage/v1/**', async route => {
    const request = route.request(), endpoint = new URL(request.url());
    if (endpoint.pathname.includes('/object/sign/fleet-documents/')) {
      const storagePath = decodeURIComponent(endpoint.pathname.split('/object/sign/fleet-documents/')[1]);
      if (request.method() === 'POST') return route.fulfill({ json: { signedURL: `/object/sign/fleet-documents/${storagePath}?token=test` } });
      assert.ok(objects.has(storagePath), 'Preview must read the stored object.');
      return route.fulfill({ contentType: 'application/pdf', headers: { 'access-control-allow-origin': '*' }, body: objects.get(storagePath) });
    }
    if (request.method() === 'DELETE') {
      for (const storagePath of request.postDataJSON().prefixes) {
        assert.ok(![...documents.values()].some(document => document.storage_path === storagePath), 'Never delete a referenced document.');
        objects.delete(storagePath);
      }
      return route.fulfill({ json: [] });
    }
    if (request.method() === 'GET' && endpoint.pathname.includes('/object/fleet-documents/')) {
      const storagePath = decodeURIComponent(endpoint.pathname.split('/object/fleet-documents/')[1]);
      assert.ok(objects.has(storagePath));
      return route.fulfill({ contentType: 'application/pdf', body: objects.get(storagePath) });
    }
    if (request.method() === 'POST' && endpoint.pathname.includes('/object/fleet-documents/')) {
      const storagePath = decodeURIComponent(endpoint.pathname.split('/object/fleet-documents/')[1]);
      const kind = storagePath.split('/')[2];
      uploadAttempts.set(kind, (uploadAttempts.get(kind) || 0) + 1);
      if (kind === rejectUpload) return route.fulfill({ status: 500, json: { message: 'Carga interrumpida', statusCode: '500' } });
      const form = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData();
      const file = [...form.values()].find(value => typeof value !== 'string');
      assert.ok(file);
      objects.set(storagePath, Buffer.from(await file.arrayBuffer()));
      return route.fulfill({ json: { Key: storagePath } });
    }
    return route.fulfill({ json: [] });
  });
  const openDocuments = async () => {
    await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
    await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
    await page.getByText(`4 de 4 categorías · ${documents.size} adjuntos`, { exact: true }).waitFor();
  };
  const preview = async name => {
    const kind = name.includes('Registro') ? 'registro' : name.includes('Revisado') ? 'revisado' : 'panapass';
    const storagePath = documents.get(kind).storage_path;
    const download = page.waitForResponse(response => response.request().method() === 'GET' && response.url().includes('/object/sign/fleet-documents/') && response.url().includes(storagePath.split('/').at(-1)));
    await page.getByRole('button', { name, exact: true }).click();
    await page.locator('.fleet-document-preview canvas[data-rendered="true"]').waitFor();
    const signedUrl = await page.getByRole('link', { name: 'Abrir en otra pestaña', exact: true }).getAttribute('href');
    assert.ok(signedUrl.includes(storagePath.split('/').at(-1)));
    const response = await download;
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-type'], /application\/pdf/);
    const downloaded = await page.evaluate(async signedUrl => Array.from(new Uint8Array(await (await fetch(signedUrl)).arrayBuffer())), signedUrl);
    assert.deepEqual(Buffer.from(downloaded), objects.get(storagePath));
    await page.getByRole('button', { name: 'Cerrar adjunto', exact: true }).click();
    assert.equal(await page.getByRole('tab', { name: 'Documentos', exact: true }).getAttribute('aria-selected'), 'true');
  };
  try {
    await page.goto(url + '/tests/fixtures/fleet-attachments.html', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
    await (await chooser).setFiles(files);
    await page.getByText('8 datos del vehículo detectados y cargados en el formulario.', { exact: true }).waitFor();
    await page.getByRole('dialog', { name: 'Completar datos pendientes', exact: true }).getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Los datos del auto se guardaron, pero falta adjuntar E31 PANAPASS.pdf' }).waitFor();
    assert.equal(cars.size, 1);
    assert.equal(documents.size, 2);
    // Model a realtime fleet refresh while the attachment error is visible.
    await page.evaluate(() => window.reloadAttachmentFixture());
    await page.getByLabel('Número interno').fill('32');
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'El auto E31 ya se guardó.' }).waitFor();
    assert.equal(saveCalls, 1, 'Retry cannot create another vehicle by changing the unit code.');
    await page.getByLabel('Número interno').fill('31');
    rejectUpload = '';
    rejectFileName = files[4].name;
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'falta adjuntar E31 ANEXO.pdf' }).waitFor();
    assert.equal(documents.size,4,'The first insurance PDF stays saved when the second fails.');
    const firstPolicyId=[...documents.values()].find(doc=>doc.file_name===files[3].name).document_id;
    rejectFileName='';
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).click();
    await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(cars.size, 1);
    assert.equal(documents.size, 5);
    assert.equal(uploadAttempts.get('registro'), 1, 'Successful attachments are not uploaded again on retry.');
    assert.equal(uploadAttempts.get('revisado'), 1);
    assert.equal(uploadAttempts.get('panapass'), 2);
    assert.equal(uploadAttempts.get('seguro'),3,'Retry uploads only the failed insurance PDF.');
    assert.equal([...documents.values()].find(doc=>doc.file_name===files[3].name).document_id,firstPolicyId);
    assert.equal(documents.get('registro').file_name, 'E31 REVISADO.pdf', 'Save the classification read from content.');
    assert.deepEqual(objects.get(documents.get('registro').storage_path), files[1].buffer, 'Permanent storage receives the original PDF bytes.');
    await openDocuments();
    await preview('Ver Registro único');
    await preview('Ver Revisado');
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    const readsBeforeReload = documentReads;
    await page.reload({ waitUntil: 'networkidle' });
    await openDocuments();
    assert.ok(documentReads > readsBeforeReload, 'Reopening after reload must read permanent metadata.');
    await preview('Ver Panapass');
    const insurance = page.getByRole('article', { name: 'Seguro', exact: true });
    assert.equal(await insurance.locator('.fleet-document-file-row').count(),2,'Both insurance PDFs survive creation and reload.');
    const originalPolicy = [...documents.values()].find(doc => doc.file_name === files[3].name);
    const originalAnnex = [...documents.values()].find(doc => doc.file_name === files[4].name);
    for (const file of files.slice(3)) {
      await insurance.getByRole('button',{name:`Ver ${file.name}`,exact:true}).click();
      await page.locator('.fleet-document-preview canvas[data-rendered="true"]').waitFor();
      const download = page.waitForEvent('download', { predicate: item => item.suggestedFilename() === file.name });
      await page.getByRole('dialog',{name:`Adjunto: ${file.name}`,exact:true}).getByRole('button',{name:`Descargar ${file.name}`,exact:true}).click();
      const saved = await download;
      assert.equal(saved.suggestedFilename(),file.name);
      const target = path.join(downloadDirectory,file.name);
      await saved.saveAs(target);
      assert.deepEqual(fs.readFileSync(target),file.buffer,'Download returns the original PDF bytes.');
      await page.getByRole('button',{name:'Cerrar adjunto',exact:true}).click();
    }
    const extraInsurance = { name: 'E31 ASISTENCIA.pdf', mimeType:'application/pdf', buffer:pdf(['POLIZA DE SEGURO DE AUTOMOVILES','Asistencia']) };
    await page.getByLabel('Adjuntar Seguro',{exact:true}).setInputFiles([extraInsurance]);
    await insurance.getByText(extraInsurance.name,{exact:true}).waitFor();
    assert.equal(documents.size,6,'Adding insurance preserves both existing PDFs.');
    const replaced = {...files[4],name:'E31 ANEXO ACTUALIZADO.pdf',buffer:pdf(['POLIZA DE SEGURO DE AUTOMOVILES','Cobertura actualizada'])};
    rejectMetadata='seguro';
    const beforeFailure=objects.size;
    await page.getByLabel(`Reemplazar ${files[4].name}`,{exact:true}).setInputFiles(replaced);
    await page.getByRole('alert').filter({hasText:'No se confirmó el registro del archivo'}).waitFor();
    assert.ok(objects.has(originalAnnex.storage_path),'Failed replacement preserves the previous annex.');
    assert.equal(objects.size,beforeFailure,'Failed replacement cleans its new upload.');
    rejectMetadata='';
    await page.getByLabel(`Reemplazar ${files[4].name}`,{exact:true}).setInputFiles(replaced);
    await insurance.getByText(replaced.name,{exact:true}).waitFor();
    assert.equal(documents.size,6);
    assert.ok(objects.has(originalPolicy.storage_path),'Replacing the annex preserves the policy.');
    assert.ok(!objects.has(originalAnnex.storage_path));
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.reload({waitUntil:'networkidle'});
    await openDocuments();
    await insurance.getByText(replaced.name,{exact:true}).waitFor();
    assert.equal(await insurance.locator('.fleet-document-file-row').count(),3);
    const previous = { ...documents.get('registro') };
    const objectCount = objects.size;
    const replacement = { name: 'registro-actualizado.pdf', mimeType: 'application/pdf', buffer: pdf(['REGISTRO UNICO DE PROPIEDAD VEHICULAR', 'Actualizado']) };
    rejectMetadata = 'registro';
    await page.getByLabel('Adjuntar Registro único', { exact: true }).setInputFiles(replacement);
    await page.getByRole('alert').filter({ hasText: 'No se confirmó el registro del archivo' }).waitFor();
    assert.equal(documents.get('registro').storage_path, previous.storage_path);
    assert.ok(objects.has(previous.storage_path));
    assert.equal(objects.size, objectCount, 'Failed metadata save cleans up only its new upload.');
    rejectMetadata = '';
    await page.getByLabel('Adjuntar Registro único', { exact: true }).setInputFiles(replacement);
    await page.locator('.fleet-document-file-row').getByText('registro-actualizado.pdf', { exact: true }).waitFor();
    assert.ok(!objects.has(previous.storage_path));
    assert.deepEqual(objects.get(documents.get('registro').storage_path), replacement.buffer);
    await preview('Ver Registro único');
    const insuranceBatch=['E31 COBERTURA.pdf','E31 CERTIFICADO.pdf'].map(name=>({name,mimeType:'application/pdf',buffer:pdf(['POLIZA DE SEGURO DE AUTOMOVILES','Documento adicional'])}));
    await page.getByLabel('Subir documentos del auto',{exact:true}).setInputFiles(insuranceBatch);
    await page.getByText('2 de 2 documentos guardados y clasificados.',{exact:true}).waitFor({timeout:90000});
    assert.equal(documents.size,8,'Batch classification appends both insurance PDFs.');
    assert.equal(await insurance.locator('.fleet-document-file-row').count(),5);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    fs.mkdirSync('artifacts', { recursive: true });
    await page.screenshot({ path: 'artifacts/ficha-documentos-guardados-mobile.png', fullPage: true });
    await page.goto(url + '/tests/fixtures/fleet-attachments.html?readonly', { waitUntil: 'networkidle' });
    await openDocuments();
    assert.equal(await page.locator('.fleet-catalog-document-section input[type=file]').count(), 0);
    assert.equal(await insurance.locator('.fleet-document-file-row').count(),5);
    const readonlyDownload=page.waitForEvent('download',{predicate:item=>item.suggestedFilename()===originalPolicy.file_name});
    await insurance.getByRole('button',{name:`Descargar ${originalPolicy.file_name}`,exact:true}).click();
    assert.equal((await readonlyDownload).suggestedFilename(),originalPolicy.file_name);
    await preview('Ver Registro único');
    const readsBeforePublic = documentReads;
    await page.goto(url + '/tests/fixtures/fleet-attachments.html?public', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
    assert.equal(await page.getByRole('tab', { name: 'Documentos', exact: true }).count(), 0);
    assert.equal(documentReads, readsBeforePublic, 'The public catalog must not request private documents.');
    assert.deepEqual(errors, []);
    console.log('PASS attachment lifecycle: multiple insurance PDFs at creation, retry without duplicate uploads, reload, individual previews and byte-exact downloads, append, safe targeted replacement, mobile, read-only downloads and public isolation.');
  } catch(error) { console.error((await page.locator('body').innerText()).slice(-5000)); throw error; }
  finally { await browser.close(); fs.rmSync(downloadDirectory,{recursive:true,force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
