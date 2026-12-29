import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { chromium } from "playwright";

const payment = { id: "format-preview", receiptNumber: "VISTA PREVIA", clientId: "format-client", clientUnit: "A25", clientName: "Ejemplo",
  installmentConcept: "parts", dateApplied: "2026-12-29", createdAt: "2026-12-29T12:00:00Z", paymentMethod: "Efectivo",
  amountReceived: 32, appliedToRent: 32, centavosAhorro: 0, installmentsDeducted: 1, balanceBefore: 952, balanceAfter: 920,
  savingsBefore: 0, savingsAfter: 0, installmentsPaidAfter: 79, installmentsRemainingAfter: 133, rentAmount: 32, frequency: "daily" };
const contents = `export { default as PaymentReceipt, ReceiptCardContent, resolvePaymentReceiptFormat, buildPaymentReceiptImageBlob } from './src/components/PaymentReceipt';
  export { createElement } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`;
const compiled = await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", define: { "import.meta.env": "{}" } });
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { PaymentReceipt, ReceiptCardContent, resolvePaymentReceiptFormat, createElement, renderToStaticMarkup } = module.exports;
for (const requested of [undefined, "standard", "history"]) {
  assert.equal(resolvePaymentReceiptFormat(payment, requested), "history");
  const card = renderToStaticMarkup(createElement(PaymentReceipt, { payment, receiptFormat: requested, onClose() {} }));
  assert.ok(card.includes('class="receipt-export-frame"'));
  assert.ok(card.includes("receipt-card--history")); assert.ok(card.includes("Pagando piezas"));
  assert.ok(card.includes("receipt-history-hero")); assert.ok(card.includes("Abono a saldo de piezas"));
  assert.ok(renderToStaticMarkup(createElement(ReceiptCardContent, { payment, format: requested })).includes("receipt-history-hero"));
}
for (const concept of [undefined, "rent"]) {
  const legacy = { ...payment, installmentConcept: concept };
  assert.equal(resolvePaymentReceiptFormat(legacy), "standard");
  assert.equal(resolvePaymentReceiptFormat(legacy, "history"), "history");
  const markup = renderToStaticMarkup(createElement(PaymentReceipt, { payment: legacy, accountClient: { installmentConcept: "parts" }, onClose() {} }));
  assert.ok(markup.includes("COMPROBANTE DE PAGO")); assert.ok(!markup.includes("Pagando piezas"));
}
assert.equal(resolvePaymentReceiptFormat({ ...payment, paymentContext: "provisional_rental" }), "standard");

const fixture = `import { buildPaymentReceiptImageBlob } from './src/components/PaymentReceipt';
  window.previewExport = async (payment, format) => { const { blob } = await buildPaymentReceiptImageBlob(payment, { format });
    const image = await createImageBitmap(blob); return { width: image.width, height: image.height, type: blob.type }; };`;
const browserBuild = await build({ stdin: { contents: fixture, resolveDir: process.cwd() }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" } });
const script = browserBuild.outputFiles[0].text;
const css = fs.readFileSync("src/styles.css", "utf8") + fs.readFileSync("src/components/installmentConcept.css", "utf8");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => new URL(route.request().url()).pathname === "/format-preview"
    ? route.fulfill({ contentType: "text/html", body: '<meta charset="utf-8"><style>' + css + '</style><script>' + script.replaceAll("</script", "<\\/script") + '</script>' }) : route.abort());
  await page.goto("http://127.0.0.1:5999/format-preview");
  for (const format of [null, "standard", "history"]) {
    const result = await page.evaluate(({ payment, format }) => window.previewExport(payment, format ?? undefined), { payment, format });
    assert.equal(result.width, 528, "Parts images always use the approved vertical export frame");
    assert.ok(result.height > 500); assert.equal(result.type, "image/png");
  }
  const regular = await page.evaluate(payment => window.previewExport({ ...payment, installmentConcept: "rent" }), payment);
  assert.ok(regular.width > 528, "Ordinary receipts retain the standard image layout");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
console.log("PASS automatic parts layout for default/explicit callers, dialog/content/image export, legacy snapshots, ordinary receipts, provisional rentals, real PNG dimensions.");
