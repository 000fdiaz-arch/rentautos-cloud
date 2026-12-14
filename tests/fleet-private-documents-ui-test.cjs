const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// Opt-in regression for private originals. Neither PDFs nor their verified
// values belong in the checkout. Names are replaced before the reader sees them.
// Manifest: { documents: [{path, kind}], expected: {engine_serial: "..."} }
const manifestPath = process.env.FLEET_PRIVATE_MANIFEST;
assert.ok(manifestPath, 'Set FLEET_PRIVATE_MANIFEST to a private JSON manifest.');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const inputs = manifest.documents.map((item, index) => ({
  name: `document-${index + 1}.pdf`,
  bytes: fs.readFileSync(path.resolve(path.dirname(manifestPath), item.path)).toString('base64')
}));
(async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage();
    await page.route('**/rest/v1/**', route => route.fulfill({json: []}));
    await page.goto((process.env.FLEET_TEST_URL || 'http://127.0.0.1:5282') + '/tests/fixtures/fleet-workspace.html');
    const result = await page.evaluate(async inputs => {
      const {analyzeFleetVehicleDocuments} = await import('/src/pages/controlUnits/fleetVehicleDocumentOcr.ts');
      const files = inputs.map(input => new File([Uint8Array.from(atob(input.bytes), char => char.charCodeAt(0))], input.name, {type: 'application/pdf'}));
      const kinds = {}, events = [];
      let report;
      const started = performance.now();
      const data = await analyzeFleetVehicleDocuments(files, event => events.push(event),
        (file, kind) => kinds[file.name] = kind, {vision: false, onReport: value => report = value});
      return {data, kinds, events, pages: report.pagesRead, milliseconds: performance.now() - started};
    }, inputs);
    for (const [index, item] of manifest.documents.entries()) assert.equal(result.kinds[inputs[index].name], item.kind, inputs[index].name);
    for (const [field, value] of Object.entries(manifest.expected)) assert.equal(result.data[field], value, field);
    assert.equal(result.events.at(-1).label, 'Lectura completada');
    assert.equal(result.events.at(-1).progress, 1);
    console.log(`PASS private originals: ${inputs.length} opaque filenames, ${result.pages} pages, ${Object.keys(manifest.expected).length} verified fields, ${(result.milliseconds / 1000).toFixed(2)} s; real OCR, vision disabled.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
