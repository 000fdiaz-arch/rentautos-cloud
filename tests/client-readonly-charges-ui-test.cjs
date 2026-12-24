const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");

const base = process.env.RENTAUTOS_TEST_URL || "http://127.0.0.1:5197";

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
    const errors = [];
    const writes = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/rest/v1/**", route => {
      if (route.request().method() !== "GET") writes.push(route.request().method());
      return route.fulfill({ json: [] });
    });
    await page.goto(`${base}/tests/fixtures/client-readonly-charges.html`);
    const desktop = page.locator(".client-directory-desktop");
    await desktop.getByRole("button", { name: "Ver otros cargos", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Consulta de solo lectura/);
    assert.deepEqual(await dialog.locator("dt span").allTextContents(), ["Cargo sin fecha", "Reparación", "Mantenimiento"]);
    assert.deepEqual(await dialog.locator("dt small").allTextContents(), ["Sin fecha", "2026-12-01", "2026-12-09"]);
    assert.match(await dialog.locator(".client-charges-total").innerText(), /110\.75/);
    assert.equal(await dialog.locator("input, select, textarea").count(), 0);
    assert.equal(await dialog.getByRole("button").count(), 1);
    fs.mkdirSync("artifacts", { recursive: true });
    await page.screenshot({ path: "artifacts/client-readonly-charges-desktop.png" });
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 0);
    assert.equal(await desktop.getByRole("button", { name: "Editar", exact: true }).count(), 0);

    await desktop.getByRole("button", { name: "Ver otros cargos", exact: true }).nth(1).click();
    await dialog.getByText("Sin otros cargos registrados.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Cerrar otros cargos" }).click();

    await desktop.getByRole("button", { name: "Ver cliente", exact: true }).first().click();
    assert.equal(await page.locator(".client-data-modal .client-charges-list > div").count(), 3);
    await page.locator(".client-data-modal .modal-close").click();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = page.locator(".client-directory-mobile");
    await mobile.getByRole("button", { name: "Ver otros cargos", exact: true }).first().click();
    await dialog.waitFor();
    assert.equal(await dialog.locator(".client-charges-list > div").count(), 3);
    const rect = await dialog.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 390, "El detalle cabe en la pantalla del celular.");
    await page.screenshot({ path: "artifacts/client-readonly-charges-mobile.png" });
    await dialog.getByRole("button", { name: "Cerrar otros cargos" }).click();
    assert.equal(await page.evaluate(() => window.chargesTestState.saves), 0);
    assert.deepEqual(writes, []);

    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto(`${base}/tests/fixtures/client-readonly-charges.html?editable=1`);
    await desktop.getByRole("button", { name: "Editar", exact: true }).first().click();
    await page.getByRole("button", { name: "Otros cargos", exact: true }).click();
    assert.equal(await page.locator(".other-charge-row").count(), 3);
    assert.equal(await page.getByRole("button", { name: "Guardar cambios", exact: true }).isEnabled(), true);
    assert.deepEqual(errors, []);
    console.log("OK: lectura completa de otros cargos en escritorio, celular y ficha; sin escrituras; edición conservada.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
