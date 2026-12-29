import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(8000);
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (!request.url().startsWith("http://127.0.0.1:5193/") && !request.url().startsWith("data:")) external.push(request.url()); });
  const nav = name => (["Clientes", "Cuentas por cobrar", "Factura"].includes(name) ? page.locator(".parts-preview-controls") : page).getByRole("button", { name, exact: true }).click();
  const modal = page.locator(".edit-client-modal");
  const openEditor = async () => {
    await nav("Clientes");
    const actions = page.locator(".client-card-actions-menu");
    if (await actions.getAttribute("open") === null) await actions.locator("summary").click();
    await nav("Editar"); await modal.waitFor();
  };
  const save = async () => { await modal.getByRole("button", { name: "Guardar cambios", exact: true }).click(); await modal.waitFor({ state: "hidden" }); };
  const changeConcept = async value => {
    await openEditor(); await modal.getByRole("button", { name: "Plan y Cobranza", exact: true }).click();
    await modal.getByLabel("Concepto de las cuotas", { exact: true }).selectOption(value);
    await save();
  };
  await page.goto("http://127.0.0.1:5193/dev/cuotas-piezas.html");
  await page.locator(".ar-essential-unit").filter({ hasText: "A25" }).waitFor();
  await changeConcept("rent");
  await nav("Cuentas por cobrar");
  assert.equal(await page.locator(".ar-essential-unit-concept .installment-concept-badge").count(), 0);
  assert.match(await page.locator(".ar-client-tenure-signal").innerText(), /Medio nuevo/);
  await nav("Factura");
  assert.match(await page.locator(".receipt-card").innerText(), /Total pendiente de renta/);
  await changeConcept("parts");
  await page.reload(); // Verify the saved concept survives reading it back.
  await page.locator(".ar-essential-unit").waitFor();
  assert.match(await page.locator(".ar-essential-unit-concept").innerText(), /A25[\s\S]*Pagando piezas/);
  assert.match(await page.locator(".ar-client-tenure-signal").innerText(), /Cliente antiguo/);
  assert.equal(await page.locator(".ar-client-tenure-light--green.is-on").count(), 1);
  await page.screenshot({ path: "artifacts/piezas-local-cxc-desktop.png", fullPage: true });

  // The real edit dialog allows an ordinary editor to change other fields.
  await page.getByLabel("Rol de prueba").selectOption("editor");
  await openEditor();
  await modal.getByLabel("Nombre", { exact: true }).fill("Cliente A25 editado");
  await modal.getByRole("button", { name: "Plan y Cobranza", exact: true }).click();
  assert.equal(await modal.getByLabel("Concepto de las cuotas", { exact: true }).count(), 0);
  assert.match(await modal.innerText(), /Solo el administrador puede cambiarlo/);
  await save();
  await nav("Cuentas por cobrar");
  assert.match(await page.locator(".ar-essential-client-name").innerText(), /Cliente A25 editado/);
  assert.match(await page.locator(".ar-essential-unit-concept").innerText(), /Pagando piezas/);
  await nav("Historial de pagos");
  await nav("Ver factura EJEMPLO-001245");
  assert.match(await page.locator(".ar-history-receipt-view").innerText(), /Abono a saldo de piezas/);

  // A new example payment is generated through the real manual-payment builder.
  await nav("Factura");
  assert.match(await page.locator(".receipt-card").innerText(), /Abono a saldo de piezas/);
  assert.match(await page.locator(".receipt-card").innerText(), /550[.,]00/);
  assert.doesNotMatch(await page.locator(".receipt-card").innerText(), /renta/i);
  await page.locator(".receipt-card").screenshot({ path: "artifacts/recibo-piezas-a25.png" });
  await page.screenshot({ path: "artifacts/piezas-local-factura-desktop.png", fullPage: true });
  assert.equal(await page.getByLabel("Formato", { exact: true }).isDisabled(), true);
  assert.equal(await page.getByLabel("Formato", { exact: true }).inputValue(), "history");
  assert.match(await page.locator(".receipt-card").innerText(), /Abono a saldo de piezas/);
  assert.doesNotMatch(await page.locator(".receipt-card").innerText(), /renta/i);

  await page.getByLabel("Rol de prueba").selectOption("admin");
  await openEditor();
  await modal.getByRole("button", { name: "Plan y Cobranza", exact: true }).click();
  await page.screenshot({ path: "artifacts/piezas-local-admin-editor.png", fullPage: true });
  await modal.getByRole("button", { name: "X", exact: true }).click();
  await nav("Cuentas por cobrar");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/piezas-local-cxc-mobile.png", fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await nav("Factura");
  assert.equal(await page.getByLabel("Formato", { exact: true }).inputValue(), "history");
  await page.screenshot({ path: "artifacts/piezas-local-factura-mobile.png", fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log("PASS real Clients edit/save/reload, administrator-only selector, editors preserve concept, CxC and established-client indicator, historical and new receipts, desktop/mobile, no cloud requests.");
} finally { await browser.close(); }
