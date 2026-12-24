const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await page.route('**/src/pages/controlUnits/fleetVehicleDocumentOcr.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `export function analyzeFleetVehicleDocuments(files, onProgress, onIdentified) {
      window.fleetOcrCalls = (window.fleetOcrCalls || 0) + 1;
      return new Promise((resolve, reject) => {
        window.finishFleetOcr = fail => {
          if (fail) return reject(new Error('Lectura interrumpida'));
          files.forEach(file => onIdentified?.(file, file.name.includes('REVISADO') ? 'revisado' : file.name.includes('PANAPASS') ? 'panapass' : 'registro'));
          resolve({ brand_model: 'TOYOTA YARIS', transmission: 'Automático' });
        };
      });
    }`
  }));
  const group = page.getByLabel('Letra / grupo del auto');
  const number = page.getByLabel('Número interno');
  const upload = async names => {
    const event = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
    await (await event).setFiles(names.map(name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test') })));
  };
  const finish = async (fail = false) => {
    await page.evaluate(fail => window.finishFleetOcr(fail), fail);
    if (fail) await page.getByLabel(/^Tipo de /).selectOption('registro');
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Guardar auto', exact: true }).isEnabled(), true);
  };
  const reset = async () => {
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
  };
  try {
    await page.goto(url + '/tests/fixtures/fleet-workspace.html', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    await upload(['E31 EI6793 REGISTRO UNICO.pdf', 'E31 EI6793 REVISADO.pdf', 'E31 EI6793 PANAPASS.pdf']);
    assert.equal(await group.inputValue(), 'E');
    assert.equal(await number.inputValue(), '31');
    assert.equal(await page.getByLabel('Empresa', { exact: true }).inputValue(), 'ECONOMICARS', 'Use the same bank-rule company mapping as manual entry.');
    assert.equal(await page.getByRole('button', { name: 'Leyendo documentos...', exact: true }).isDisabled(), true, 'Unit is filled while OCR is still pending.');
    await number.fill('32');
    await finish();
    assert.equal(await number.inputValue(), '32', 'OCR completion must not overwrite a manual correction.');
    await upload(['E31 EI6793 REGISTRO UNICO.pdf']);
    await page.getByRole('alert').filter({ hasText: 'Se conserva el código que ingresaste manualmente' }).waitFor();
    assert.equal(await number.inputValue(), '32');
    await finish();
    await reset();
    await upload(['E31 REGISTRO UNICO.pdf']);
    await finish(true);
    assert.equal(await group.inputValue(), 'E');
    assert.equal(await number.inputValue(), '31', 'The filename result must survive OCR failure.');
    await upload(['E32 REGISTRO UNICO.pdf']);
    assert.equal(await number.inputValue(), '32', 'Replacing the file updates a previously automatic value.');
    await finish();
    await reset();
    const before = await page.evaluate(() => window.fleetOcrCalls);
    await upload(['E31 REGISTRO UNICO.pdf', 'E32 REVISADO.pdf']);
    await page.getByRole('alert').filter({ hasText: 'distintas unidades: E31, E32' }).waitFor();
    assert.equal(await group.inputValue(), '');
    assert.equal(await number.inputValue(), '');
    assert.equal(await page.evaluate(() => window.fleetOcrCalls), before, 'Conflicting vehicles must not be read together.');
    assert.deepEqual(errors, []);
    console.log('PASS filename UI: E31 -> E + 31 immediately, company rule, manual correction, OCR failure, replacement and conflicting files.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
