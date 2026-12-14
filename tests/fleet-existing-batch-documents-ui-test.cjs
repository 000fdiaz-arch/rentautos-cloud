const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { jsPDF } = require('jspdf');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
const owner = '11111111-1111-4111-8111-111111111111';
const fleet = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function pdf(lines) {
  const document = new jsPDF(); document.text(lines, 15, 20);
  return Buffer.from(document.output('arraybuffer'));
}
const files = [
  { name: 'A01 registro.pdf', mimeType: 'application/pdf', buffer: pdf(['CERTIFICADO DE INSPECCION VEHICULAR', 'MARCA: KIA', 'MODELO: PICANTO', 'ANO: 2024', 'PLACA: AB1234', 'NUMERO DE MOTOR: MOTOR1234567', 'NUMERO DE CHASIS: JTDBR32E640123456', 'COLOR: GRIS']) },
  { name: 'A01 foto-2.pdf', mimeType: 'application/pdf', buffer: pdf(['REGISTRO UNICO DE PROPIEDAD VEHICULAR', 'TRANSMISION: AUTOMATICA']) },
  { name: 'A01 revisado.pdf', mimeType: 'application/pdf', buffer: pdf(['CONTRATO DE AFILIACION AL SISTEMA PANAPASS', 'Numero de cuenta: 0001341709']) },
  { name: 'A01 foto-4.pdf', mimeType: 'application/pdf', buffer: pdf(['POLIZA DE SEGURO DE AUTOMOVILES']) }
];
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [], documents = new Map(), uploads = [];
  let rejectInsurance = true, savedUnit;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/**', route => {
    const request = route.request(), endpoint = new URL(request.url());
    if (endpoint.pathname.endsWith('/rpc/save_fleet_unit')) {
      savedUnit = request.postDataJSON().p_unit;
      return route.fulfill({ json: { fleet_id: fleet, saved: true } });
    }
    if (endpoint.pathname.endsWith('/fleet_documents_cloud')) {
      if (request.method() === 'POST') {
        const document = request.postDataJSON();
        documents.set(document.document_type, document);
        return route.fulfill({ json: document });
      }
      return route.fulfill({ json: [...documents.values()] });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/storage/v1/**', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      uploads.push(request.url());
      if (rejectInsurance && request.url().includes('/seguro/')) return route.fulfill({ status: 500, json: { message: 'Carga interrumpida', statusCode: '500' } });
    }
    return route.fulfill({ json: { Key: 'test' } });
  });
  const openEditor = async () => {
    await page.getByRole('button', { name: /^Pendientes \(/ }).click();
    await page.locator('.fleet-incomplete-card').filter({ hasText: 'A01' }).getByRole('button', { name: 'Completar ficha' }).click();
    await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
    await page.getByLabel('Subir documentos del auto', { exact: true }).waitFor({ state: 'attached' });
    await page.waitForFunction(() => !document.querySelector('[aria-label="Subir documentos del auto"]').disabled);
  };
  const openDocuments = async () => {
    const direct = page.getByRole('button', { name: 'Documentos', exact: true }).first();
    if (await direct.count()) await direct.click();
    else { await page.getByRole('button', { name: 'Ver ficha', exact: true }).first().click(); await page.getByRole('tab', { name: 'Documentos', exact: true }).click(); }
  };
  try {
    await page.goto(`${url}/tests/fixtures/fleet-workspace.html?incomplete`, { waitUntil: 'networkidle' });
    await openEditor();
    await page.getByLabel('Subir documentos del auto', { exact: true }).setInputFiles(files);
    await page.getByText(/3 de 4 documentos guardados y clasificados/).waitFor();
    assert.equal(documents.size, 3);
    assert.equal(savedUnit, undefined, 'OCR populates the form; the user saves the vehicle after review.');
    assert.equal(await page.getByRole('button', { name: 'Guardar', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('tab', { name: 'Datos del auto', exact: true }).isDisabled(), true);
    rejectInsurance = false;
    await page.getByRole('button', { name: 'Guardar adjunto', exact: true }).click();
    await page.locator('.fleet-documents-pending').waitFor({ state: 'hidden' });
    assert.equal(documents.size, 4);
    for (const [kind, index] of [['revisado', 0], ['registro', 1], ['panapass', 2], ['seguro', 3]]) {
      assert.equal(documents.get(kind).file_name, files[index].name, 'Classify actual content even with misleading names.');
      assert.equal(documents.get(kind).fleet_id, fleet);
      assert.equal(documents.get(kind).user_id, owner);
    }
    const completion = page.getByRole('dialog', { name: 'Completar datos pendientes', exact: true });
    await completion.waitFor();
    assert.equal(await completion.getByLabel('Número de Panapass').inputValue(), '', 'The account remains manual after attachment reading.');
    await completion.getByLabel('Número de Panapass').fill('0001341709');
    await completion.getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    await page.getByRole('tab', { name: 'Datos del auto', exact: true }).click();
    for (const [label, value] of [['Año', '2024'], ['Serial Motor', 'MOTOR1234567'], ['Serial Chasis', 'JTDBR32E640123456'], ['Transmisión', 'Automático'], ['Número de Panapass', '0001341709'], ['Color', 'PLATEADO']]) {
      assert.equal(await page.getByLabel(label).inputValue(), value, `${label}: fill missing values and retain existing data.`);
    }
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.locator('.fleet-create-modal').waitFor({ state: 'hidden' });
    assert.equal(savedUnit.model_year, 2024);
    assert.equal(savedUnit.transmission_type, 'Automático');
    assert.equal(savedUnit.panapass_number, '0001341709');
    await openEditor();
    assert.equal(await page.locator('.fleet-document-slot.has-file').count(), 4, 'Saved attachments reopen.');
    const before = uploads.length;
    await page.getByLabel('Subir documentos del auto', { exact: true }).setInputFiles([{ ...files[0], name: 'B02 registro.pdf' }]);
    await page.getByText(/Los archivos indican otra unidad/).waitFor();
    assert.equal(uploads.length, before);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No mobile page overflow.');
    fs.mkdirSync('artifacts', { recursive: true });
    await page.screenshot({ path: 'artifacts/autos-documentos-carga-conjunta-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: 'artifacts/autos-documentos-carga-conjunta.png', fullPage: true });

    // Exercise review paths without asking the OCR engine to read synthetic images.
    await page.route('**/src/pages/controlUnits/fleetVehicleDocumentOcr.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
      export async function analyzeFleetVehicleDocuments(files, onProgress, onIdentified) {
        const mode = files[0].name;
        if (mode === 'cancel.pdf') await new Promise(resolve => { window.finishBatch = resolve; });
        if (mode === 'duplicates.pdf') for (const file of files) onIdentified(file, 'registro');
        if (mode === 'cancel.pdf') onIdentified(files[0], 'seguro');
        if (mode === 'failed.pdf') throw new Error('Lectura interrumpida');
        return mode === 'mismatch.pdf' ? { plate: 'ZZ9999' } : {};
      }` }));
    await page.reload({ waitUntil: 'networkidle' });
    await openEditor();
    const batchInput = page.getByLabel('Subir documentos del auto', { exact: true });
    const opaque = name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test') });
    await batchInput.setInputFiles(opaque('unknown.pdf'));
    await page.getByText('Archivos por revisar (1)', { exact: true }).waitFor();
    assert.equal(await completion.count(), 0, 'Resolve attachment classification before manual vehicle fields.');
    assert.equal(await page.getByRole('button', { name: 'Guardar adjunto', exact: true }).isDisabled(), true);
    await page.getByLabel('Tipo de unknown.pdf', { exact: true }).selectOption('seguro');
    await page.getByRole('button', { name: 'Guardar adjunto', exact: true }).click();
    await page.locator('.fleet-documents-pending').waitFor({ state: 'hidden' });
    await completion.getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    assert.equal(documents.get('seguro').file_name, 'unknown.pdf');
    const beforeDuplicateUploads = uploads.length;
    await batchInput.setInputFiles([opaque('duplicates.pdf'), opaque('second.pdf')]);
    await page.getByText('Archivos por revisar (2)', { exact: true }).waitFor();
    assert.equal(await completion.count(), 0);
    assert.equal(uploads.length, beforeDuplicateUploads, 'Same-type documents require review instead of silently overwriting each other.');
    await page.locator('.fleet-documents-pending').getByRole('button', { name: 'Quitar', exact: true }).first().click();
    await page.locator('.fleet-documents-pending').getByRole('button', { name: 'Quitar', exact: true }).click();
    await completion.getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    await batchInput.setInputFiles(opaque('failed.pdf'));
    await page.getByText(/No se pudo completar la lectura automática/).waitFor();
    assert.equal(await completion.count(), 0);
    await page.getByText('Archivos por revisar (1)', { exact: true }).waitFor();
    await page.locator('.fleet-documents-pending').getByRole('button', { name: 'Quitar', exact: true }).click();
    await completion.getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
    await batchInput.setInputFiles(opaque('mismatch.pdf'));
    await page.getByText(/La información del documento no coincide con la placa/).waitFor();
    assert.equal(uploads.length, beforeDuplicateUploads, 'Mismatched vehicle identity must not persist attachments.');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // Closing the standalone panel cancels an unfinished read before it uploads.
    await page.getByRole('button', { name: /^Catálogo \(/ }).click();
    await openDocuments();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Subir documentos del auto"]').disabled);
    await page.getByLabel('Subir documentos del auto', { exact: true }).setInputFiles(opaque('cancel.pdf'));
    await page.waitForFunction(() => typeof window.finishBatch === 'function');
    const closeDocuments = page.getByRole('button', { name: 'Cerrar documentos', exact: true });
    if (await closeDocuments.count()) await closeDocuments.click(); else await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.evaluate(() => window.finishBatch());
    await openDocuments();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Subir documentos del auto"]').disabled);
    assert.equal(uploads.length, beforeDuplicateUploads, 'A canceled OCR read must not upload into a reopened panel.');
    assert.deepEqual(errors, []);
    console.log('PASS existing vehicle batch: real PDF classification, missing field extraction, persistence, partial retry, unknown/duplicate review, OCR failure, identity protection, cancellation and mobile layout.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
