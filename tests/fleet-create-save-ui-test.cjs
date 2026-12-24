const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
const fleet = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const savedPayloads = [];
  const uploaded = [];
  let rejectSave = true;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/src/pages/controlUnits/fleetVehicleDocumentOcr.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'export async function analyzeFleetVehicleDocuments() { throw new Error("Failed to fetch dynamically imported module: old-chunk.js"); }'
  }));
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    if (request.url().endsWith('/rpc/save_fleet_unit')) {
      savedPayloads.push(request.postDataJSON());
      if (rejectSave) return route.fulfill({ status: 400, json: { code: 'P0001', message: 'La unidad ya existe. Revisa el número interno.' } });
      return route.fulfill({ json: { fleet_id: fleet, saved: true } });
    }
    if (request.url().includes('/fleet_documents_cloud') && request.method() === 'POST') {
      const doc = request.postDataJSON();
      uploaded.push(doc);
      return route.fulfill({ json: doc });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/storage/v1/**', route => route.fulfill({ json: { Key: 'test' } }));
  try {
    await page.goto(`${url}/tests/fixtures/fleet-workspace.html`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    const saveButton = page.getByRole('button', { name: 'Guardar auto', exact: true });
    // The action stays visible even when the vehicle fields exceed the viewport.
    assert.equal(await saveButton.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    }), true);
    await saveButton.click();
    const validation = page.getByRole('alert').filter({ hasText: 'La unidad es obligatoria.' });
    await validation.waitFor();
    assert.equal(await validation.evaluate(el => document.activeElement === el), true);
    assert.equal(savedPayloads.length, 0);
    await page.getByLabel('Letra / grupo del auto').selectOption('A');
    await page.getByLabel('Número interno').fill('3');
    await page.getByLabel('Marca / Modelo').fill('TOYOTA YARIS');
    await page.getByLabel('Placa', { exact: true }).fill('EI6793');
    const chooserEvent = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
    const chooser = await chooserEvent;
    assert.equal(chooser.isMultiple(), true);
    await chooser.setFiles({ name: 'registro.png', mimeType: 'image/png', buffer: png });
    await page.getByRole('status').filter({ hasText: 'No se pudo completar la lectura automática' }).waitFor();
    assert.equal(await saveButton.isDisabled(), true, 'Unknown documents must not be silently stored using their filename.');
    await page.getByLabel('Tipo de registro.png', { exact: true }).selectOption('registro');
    assert.equal(await saveButton.isEnabled(), true, 'OCR failure must allow manual saving.');
    await saveButton.click();
    const backendError = page.getByRole('alert').filter({ hasText: 'La unidad ya existe.' });
    await backendError.waitFor();
    assert.equal(await backendError.evaluate(el => document.activeElement === el), true, 'Save errors must be presented in the create flow.');
    assert.equal(await page.getByLabel('Marca / Modelo').inputValue(), 'TOYOTA YARIS');
    assert.equal(await page.getByLabel('Placa', { exact: true }).inputValue(), 'EI6793');
    await page.getByLabel('Placa', { exact: true }).fill('EI6794');
    assert.equal(await page.getByLabel('Placa', { exact: true }).evaluate(el => document.activeElement === el), true, 'An existing error must not steal focus while correcting fields.');
    rejectSave = false;
    await saveButton.click();
    await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(savedPayloads.length, 2);
    assert.equal(savedPayloads[1].p_unit.plate, 'EI6794');
    assert.equal(uploaded.length, 1, 'The original file must still be saved after an OCR and save failure.');
    assert.equal(uploaded[0].file_name, 'registro.png');
    assert.equal(uploaded[0].fleet_id, fleet);
    // Missing documents remain optional.
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    await page.getByLabel('Letra / grupo del auto').selectOption('A');
    await page.getByLabel('Número interno').fill('4');
    await saveButton.click();
    await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(savedPayloads.length, 3);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(errors, []);
    console.log('PASS create auto: visible validation/backend errors, sticky save action, editable preserved data, save and attach after OCR failure, retry and optional documents.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
