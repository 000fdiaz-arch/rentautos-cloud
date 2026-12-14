const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { jsPDF } = require('jspdf');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
function pdf(lines) {
  const document = new jsPDF();
  document.text(lines, 15, 20);
  return Buffer.from(document.output('arraybuffer'));
}
const inputs = [
  { kind: 'revisado', label: 'Revisado', misleading: 'E31 REGISTRO UNICO.pdf', buffer: pdf(['CERTIFICADO DE INSPECCION VEHICULAR', 'MARCA: TOYOTA', 'MODELO: YARIS', 'ANO: 2024', 'PLACA: ZZ1234', 'NUMERO DE MOTOR: MOTOR1234567', 'NUMERO DE CHASIS: JTDBR32E640123456', 'COLOR: GRIS']) },
  { kind: 'registro', label: 'Registro Único', misleading: 'E31 PANAPASS.pdf', buffer: pdf(['REGISTRO UNICO DE PROPIEDAD VEHICULAR', 'TRANSMISION: AUTOMATICA']) },
  { kind: 'panapass', label: 'Panapass', misleading: 'E31 REVISADO.pdf', buffer: pdf(['CONTRATO DE AFILIACION AL SISTEMA PANAPASS', 'Numero de cuenta: 0001341709']) },
  { kind: 'seguro', label: 'Seguro', misleading: 'E31 archivo sin tipo.pdf', buffer: pdf(['POLIZA DE SEGURO DE AUTOMOVILES']) }
];
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  try {
    await page.goto(url + '/tests/fixtures/fleet-workspace.html', { waitUntil: 'networkidle' });
    for (const opaque of [false, true]) {
      await page.getByRole('button', { name: 'Nuevo auto', exact: true }).click();
      const chosen = inputs.map((input, index) => ({ name: opaque ? `documento-${index + 1}.pdf` : input.misleading, mimeType: 'application/pdf', buffer: input.buffer }));
      const event = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Elegir documentos', exact: true }).click();
      await (await event).setFiles(chosen);
      await page.getByText('7 datos del vehículo detectados y cargados en el formulario.', { exact: true }).waitFor();
      await page.getByRole('dialog', { name: 'Completar datos pendientes', exact: true }).getByRole('button', { name: 'Volver a la ficha', exact: true }).click();
      for (const [index, input] of inputs.entries()) {
        const row = page.locator('.fleet-doc-unified-row').filter({ has: page.getByText(input.label, { exact: true }) });
        assert.equal(await row.locator('small[title]').getAttribute('title'), chosen[index].name, `${input.kind}: assign by PDF body, regardless of filename`);
        assert.ok((await row.innerText()).includes('Identificado por el contenido'));
      }
      assert.equal(await page.getByLabel('Transmisión').inputValue(), 'Automático');
      assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '', 'The account stays manual even in a PDF text layer.');
      await page.getByLabel('Número de Panapass').fill('0001341709');
      assert.equal(await page.getByLabel('Número de Panapass').inputValue(), '0001341709', 'Manual entry keeps leading zeros.');
      assert.equal(await page.getByLabel('Placa', { exact: true }).inputValue(), 'ZZ1234');
      assert.equal(await page.locator('.fleet-doc-unidentified').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Guardar auto', exact: true }).isEnabled(), true);
      assert.equal(await page.getByLabel('Número interno').inputValue(), opaque ? '' : '31');
      await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    }
    assert.deepEqual(errors, []);
    console.log('PASS actual PDF reader and intake: 4 document types, opaque filenames, correct slots, automatic transmission, manual Panapass and unit prefix preserved.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
