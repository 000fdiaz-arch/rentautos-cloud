const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { jsPDF } = require('jspdf');
const base = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5196';
const owner = '11111111-1111-4111-8111-111111111111';
const fleet = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const sample = new jsPDF();
sample.text('REGISTRO DEL AUTO - PAGINA UNO', 20, 30); sample.addPage(); sample.text('PAGINA DOS - DOCUMENTO COMPLETO', 20, 30);
const pdfBytes = Buffer.from(sample.output('arraybuffer'));
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let imageMode = false;
  await page.route('**/rest/v1/**', route => {
    const req = route.request(), url = new URL(req.url());
    assert.equal(req.method(), 'GET', 'Viewing summaries and attachments must not write business data');
    return route.fulfill({ json: url.pathname.endsWith('/fleet_documents_cloud') && url.searchParams.get('fleet_id') === `eq.${fleet}`
      ? [{ user_id: owner, fleet_id: fleet, document_type: 'registro', storage_path: `${owner}/${fleet}/registro/example`, file_name: imageMode ? 'registro.png' : 'registro.pdf', mime_type: imageMode ? 'image/png' : 'application/pdf', size_bytes: imageMode ? png.length : pdfBytes.length }]
      : [] });
  });
  await page.route('**/storage/v1/**', route => {
    if (route.request().url().includes('/object/sign/') && route.request().method() === 'POST') return route.fulfill({ json: { signedURL: '/object/sign/fleet-documents/test?token=test' } });
    assert.equal(route.request().method(), 'GET');
    return route.fulfill({ contentType: imageMode ? 'image/png' : 'application/pdf', headers: { 'access-control-allow-origin': '*' }, body: imageMode ? png : pdfBytes });
  });
  async function openAttachment(list) {
    await list.getByRole('button', { name: 'Documentos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Adjuntos · A01', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Ver Registro único', exact: true }).click();
    await page.locator(`.fleet-document-preview ${imageMode ? 'img' : 'canvas[data-rendered="true"]'}`).waitFor();
    if (imageMode) await page.waitForFunction(() => document.querySelector('.fleet-document-preview img')?.naturalWidth > 0);
    else {
      const rendered = page.locator('.fleet-document-preview canvas[data-rendered="true"]');
      assert.ok(await rendered.evaluate(canvas => {
        const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = 0;
        for (let i = 0; i < bytes.length; i += 4) if (bytes[i] < 180 && bytes[i + 1] < 180 && bytes[i + 2] < 180 && bytes[i + 3] > 0) ink++;
        return ink > 50;
      }), 'PDF text must actually be rendered, rather than an empty viewer');
      await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
      await page.getByText('Página 2 de 2', { exact: true }).waitFor();
      await rendered.waitFor();
      assert.ok(await page.getByRole('button', { name: 'Página siguiente', exact: true }).isDisabled());
      await page.getByRole('button', { name: 'Página anterior', exact: true }).click();
      await page.getByText('Página 1 de 2', { exact: true }).waitFor();
      await page.getByLabel('Zoom del PDF', { exact: true }).selectOption('1.5');
      await rendered.waitFor();
      await page.getByLabel('Zoom del PDF', { exact: true }).selectOption('1');
      await rendered.waitFor();
      assert.ok(await page.locator('.fleet-document-preview').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'The modal must fit the mobile viewport');
    }
    await page.getByRole('button', { name: 'Cerrar adjunto' }).click();
    assert.equal(await page.locator('.fleet-documents-modal').count(), 1);
    await page.getByRole('button', { name: 'Cerrar documentos' }).click();
  }
  try {
    await page.goto(`${base}/tests/fixtures/fleet-workspace.html`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Resumen', exact: true }).click();
    const table = page.locator('.fleet-compact-table'), summary = page.locator('.fleet-summary-view');
    assert.equal(await table.locator('tbody > tr').count(), 3);
    await openAttachment(table);
    imageMode = true;
    await openAttachment(table);
    await summary.getByRole('button', { name: /^Taller / }).click();
    assert.equal(await table.locator('tbody > tr').count(), 1);
    assert.match(await table.innerText(), /B01/);
    await summary.getByRole('button', { name: /^Taller / }).click();
    assert.equal(await table.locator('tbody > tr').count(), 3);
    for (const width of [1440, 1024, 820, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Summary fits ${width}px`);
      assert.ok(await page.locator('.fleet-status-list').evaluate(el => el.scrollWidth <= el.clientWidth + 1), `Status controls wrap at ${width}px`);
      if (width > 768) assert.ok(await page.locator('.fleet-table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1), `Table fits ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await openAttachment(page.locator('.fleet-mobile-list'));
    imageMode = false;
    await openAttachment(page.locator('.fleet-mobile-list'));
    assert.equal(await page.locator('.fleet-mobile-card').count(), 3);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Ver tabla completa', exact: true }).click();
    assert.equal(await summary.count(), 0);
    assert.equal(await table.locator('thead th').count(), 5);
    await openAttachment(table);
    imageMode = true;
    await openAttachment(table);
    await page.setViewportSize({ width: 390, height: 844 });
    await openAttachment(page.locator('.fleet-mobile-list'));
    imageMode = false;
    await openAttachment(page.locator('.fleet-mobile-list'));
    imageMode = true;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Ver detalle de A01', exact: true }).click();
    await page.getByText('KNAB2512AMT234567', { exact: true }).first().waitFor();
    for (const width of [1440, 1024, 820]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.locator('.fleet-table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1), `Expanded detail fits ${width}px`);
    }
    await page.getByPlaceholder('Buscar por unidad, placa, serial, modelo...').fill('BD2345');
    assert.equal(await table.locator('tbody > tr').count(), 1);
    assert.match(await table.innerText(), /A02/);
    await page.goto(`${base}/tests/fixtures/fleet-workspace.html?readonly`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Resumen', exact: true }).click();
    assert.equal(await table.getByRole('button', { name: 'Editar', exact: true }).count(), 0);
    await table.getByRole('button', { name: 'Documentos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Ver Registro único', exact: true }).waitFor();
    assert.equal(await page.locator('.fleet-documents-modal input[type=file]').count(), 0);
    await page.getByRole('button', { name: 'Ver Registro único', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.fleet-document-preview img')?.naturalWidth > 0);
    assert.deepEqual(errors, []);
    console.log('PASS Autos summary/table: PDF and image attachments, mobile preview, status filtering, search, technical details, read-only access, no horizontal scroll (320–1440px), no business writes.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
