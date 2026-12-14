const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
const fleet = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  const errors = [], documents = new Map(), saves = [];
  let holdUpload = false, releaseUpload, onUploadStarted;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/src/pages/controlUnits/fleetVehicleDocumentOcr.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
    export async function analyzeFleetVehicleDocuments(files, onProgress, onIdentified) {
      if (files[0].name === 'failed.pdf') throw new Error('Lectura interrumpida');
      if (files[0].name === 'hold.pdf') await new Promise(resolve => { window.finishPendingRead = resolve; });
      onIdentified(files[0], 'registro');
      if (files[0].name === 'edit.pdf') return { year: '2024', engine_serial: 'ENGINE20261211', chassis_serial: 'JTDBR32E640123456', transmission: 'Automático' };
      if (files[0].name === 'duplicate.pdf') return { plate: 'AB1234' };
      return { brand_model: 'TOYOTA YARIS', plate: 'ZZ1234', engine_serial: 'ENGINE20261211', chassis_serial: 'JTDBR32E640123456', color: 'GRIS', transmission: 'Automático',
        ...(files[0].name === 'complete.pdf' ? { year: '2024', panapass_number: '001304217' } : {}) };
    }` }));
  await page.route('**/rest/v1/**', route => {
    const request = route.request(), endpoint = new URL(request.url());
    if (endpoint.pathname.endsWith('/rpc/save_fleet_unit')) { saves.push(request.postDataJSON().p_unit); return route.fulfill({ json: { fleet_id: fleet, saved: true } }); }
    if (endpoint.pathname.endsWith('/fleet_documents_cloud')) {
      if (request.method() === 'POST') { const doc = request.postDataJSON(); documents.set(doc.document_type, doc); return route.fulfill({ json: doc }); }
      return route.fulfill({ json: [...documents.values()] });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/storage/v1/**', async route => {
    if (holdUpload && route.request().method() === 'POST') { onUploadStarted?.(); await new Promise(resolve => { releaseUpload = resolve; }); }
    return route.fulfill({ json: { Key: 'test' } });
  });
  const dialog = page.getByRole('dialog', { name: 'Completar datos pendientes', exact: true });
  const file = name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test') });
  const create = async () => {
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    await page.getByLabel('Letra / grupo del auto').selectOption('A');
    await page.getByLabel('Número interno').fill('3');
    await page.getByLabel('Llave codificada').selectOption('yes');
  };
  const uploadNew = async name => page.locator('.fleet-doc-demo-upload input[type=file]').setInputFiles(file(name));
  const back = async () => { await dialog.getByRole('button', { name: 'Volver a la ficha', exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); };
  try {
    await page.goto(url + '/tests/fixtures/fleet-workspace.html', { waitUntil: 'networkidle' });
    await create(); await uploadNew('partial.pdf'); await dialog.waitFor();
    assert.equal(await dialog.locator('input,select').count(), 2, 'Only unread year and Panapass are shown.');
    assert.equal(await dialog.getByLabel('Marca / Modelo').count(), 0);
    assert.equal(await dialog.getByLabel('Placa', { exact: true }).count(), 0);
    assert.equal(await dialog.getByLabel('Año').evaluate(el => el === document.activeElement), true);
    await dialog.getByLabel('Año').fill('2024');
    await dialog.getByLabel('Número de Panapass').fill('001304217');
    await dialog.getByText('Datos completados. Ya puedes volver a la ficha y guardar.').waitFor();
    assert.equal(await dialog.getByLabel('Año').count(), 1, 'Filled fields remain visible until the user leaves the modal.');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
    await back();
    assert.equal(await page.getByLabel('Marca / Modelo').inputValue(), 'TOYOTA YARIS');
    assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '001304217');
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).click();
    await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(saves.at(-1).panapass_number, '001304217'); assert.equal(saves.at(-1).model_year, 2024);

    await create(); await uploadNew('complete.pdf');
    await dialog.waitFor();
    assert.equal(await dialog.locator('input,select').count(), 1, 'Ignore a legacy automatic account; request only the manual number.');
    assert.equal(await dialog.getByLabel('Número de Panapass').inputValue(), '');
    await dialog.getByLabel('Número de Panapass').fill('007654321');
    await back();
    assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '007654321');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await create(); await page.getByLabel('Marca / Modelo').fill('MODELO MANUAL'); await uploadNew('failed.pdf');
    await dialog.waitFor(); assert.equal(await dialog.getByLabel('Marca / Modelo').count(), 0, 'Keep previously entered data after OCR failure.');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.ok(await dialog.evaluate(el => el.getBoundingClientRect().height <= innerHeight));
    await page.setViewportSize({ width: 1280, height: 960 });
    await dialog.getByLabel('Número de Panapass').fill('1304217');
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '1304217');
    assert.equal(await page.locator('.fleet-doc-unidentified').count(), 1, 'The completion modal preserves unresolved file drafts.');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await create(); await uploadNew('duplicate.pdf');
    await page.getByRole('alert').filter({ hasText: 'ya está registrada en la unidad A01' }).waitFor();
    assert.equal(await dialog.count(), 0, 'A rejected identity shows its error, instead of treating it as missing data.');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await create(); await uploadNew('hold.pdf');
    await page.waitForFunction(() => typeof window.finishPendingRead === 'function');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click(); await create();
    await page.evaluate(() => window.finishPendingRead());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await dialog.count(), 0, 'A canceled read cannot open a completion modal in a new vehicle.');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.goto(url + '/tests/fixtures/fleet-workspace.html?incomplete', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /^Pendientes \(/ }).click();
    await page.locator('.fleet-incomplete-card').filter({ hasText: 'A01' }).getByRole('button', { name: 'Completar ficha' }).click();
    await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Subir documentos del auto"]').disabled);
    holdUpload = true;
    const uploadStarted = new Promise(resolve => { onUploadStarted = resolve; });
    await page.getByLabel('Subir documentos del auto', { exact: true }).setInputFiles(file('edit.pdf')); await uploadStarted;
    assert.equal(await dialog.count(), 0, 'Finish saving attachments before opening manual completion.');
    releaseUpload(); holdUpload = false;
    await dialog.waitFor();
    assert.equal(await dialog.locator('input,select').count(), 1); await dialog.getByLabel('Número de Panapass').fill('1304217');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    fs.mkdirSync('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/autos-datos-pendientes-modal-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 960 }); await page.screenshot({ path: 'artifacts/autos-datos-pendientes-modal.png', fullPage: true });
    await back();
    await page.getByRole('tab', { name: 'Datos del auto', exact: true }).click();
    assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '1304217');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click(); await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(saves.at(-1).panapass_number, '1304217'); assert.equal(saves.at(-1).brand_model, 'KIA PICANTO');
    assert.deepEqual(errors, []);
    console.log('PASS pending data modal: missing fields, manual Panapass despite legacy reader output, manual save, preserved drafts/data, identity protection, cancellation, focus, Escape and mobile layout.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
