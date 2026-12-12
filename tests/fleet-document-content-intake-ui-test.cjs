const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
(async () => {
  const browser = await chromium.launch({ headless: true });
  const retryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-content-retry-'));
  const retryFile = path.join(retryDirectory, 'retry.pdf');
  fs.writeFileSync(retryFile, '%PDF-test');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await page.route('**/src/pages/controlUnits/fleetVehicleDocumentOcr.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
    export function analyzeFleetVehicleDocuments(files, onProgress, onIdentified) {
      return new Promise(resolve => { window.finishContentRead = kind => {
        if (kind) onIdentified(files[0], kind);
        resolve({ brand_model: 'TOYOTA YARIS', transmission: 'Automático' });
      }; });
    }` }));
  const select = async (name, explicitType) => {
    const chooser = page.waitForEvent('filechooser');
    if (explicitType) await page.locator('.fleet-doc-unified-row').filter({ hasText: explicitType }).getByRole('button', { name: 'Agregar', exact: true }).click();
    else await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
    await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test') });
  };
  const finish = async kind => {
    await page.getByRole('button', { name: 'Leyendo documentos...', exact: true }).waitFor();
    await page.evaluate(kind => window.finishContentRead(kind), kind);
    await page.getByRole('dialog', { name: 'Completar datos pendientes', exact: true }).getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    await page.getByRole('button', { name: 'Guardar auto', exact: true }).waitFor();
  };
  const save = page.getByRole('button', { name: 'Guardar auto', exact: true });
  const reset = async () => { await page.getByRole('button', { name: 'Cancelar', exact: true }).click(); await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click(); };
  try {
    await page.goto(url + '/tests/fixtures/fleet-workspace.html', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
    await select('registro.pdf');
    await finish(null);
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.locator('.fleet-doc-unified-row.is-ready').count(), 0, 'A filename must not classify unreadable content.');
    await page.getByLabel('Tipo de registro.pdf', { exact: true }).selectOption('revisado');
    assert.equal(await save.isEnabled(), true);
    assert.ok((await page.locator('.fleet-doc-unified-row').filter({ hasText: 'Revisado' }).innerText()).includes('registro.pdf'));
    await reset();
    await select('revisado.pdf', 'Registro Único');
    await finish('revisado');
    assert.equal(await page.locator('.fleet-doc-unified-row.is-ready').count(), 1);
    assert.ok((await page.locator('.fleet-doc-unified-row').filter({ hasText: 'Revisado' }).innerText()).includes('Identificado por el contenido'), 'Content overrides an incorrect manually selected slot.');
    await reset();
    await select('archivo.pdf');
    await finish(null);
    await page.locator('.fleet-doc-unidentified').getByRole('button', { name: 'Quitar', exact: true }).click();
    assert.equal(await save.isEnabled(), true, 'Documents remain optional.');
    await reset();
    for (const kind of [null, 'registro']) {
      const retryChooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
      await (await retryChooser).setFiles(retryFile);
      await finish(kind);
    }
    assert.equal(await page.locator('.fleet-doc-unidentified').count(), 0, 'Retrying the same file clears its earlier pending entry.');
    assert.equal(await save.isEnabled(), true);
    await reset();
    await select('old-reading.pdf');
    await reset();
    await page.evaluate(() => window.finishContentRead('registro'));
    assert.equal(await page.locator('.fleet-doc-unified-row.is-ready').count(), 0);
    assert.equal(await page.getByLabel('Marca / Modelo').inputValue(), '', 'A canceled read must not populate a new form.');
    assert.deepEqual(errors, []);
    console.log('PASS content intake: unknown file review, manual assignment/removal, content override and cancellation isolation.');
  } finally { await browser.close(); fs.unlinkSync(retryFile); fs.rmdirSync(retryDirectory); }
})().catch(error => { console.error(error); process.exitCode = 1; });
