import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

// Actual page, no Supabase, intercepted browser requests and isolated localStorage.
const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace(/<AppNavigation[\s\S]*?\/>/, "")
  .replace('clients={clientRows} payments={payments}', 'dataOwnerUserId="inventory-owner" clients={clientRows} payments={payments}');
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual",
  format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [{ name: "fixture-fleet", setup(builder) {
    builder.onResolve({ filter: /cloudData$/ }, () => ({ path: "fixture-fleet", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: `
      export * from ${JSON.stringify(path.resolve("src/cloudData.ts"))};
      export async function loadControlUnits(owner) {
        window.inventoryReads = (window.inventoryReads || 0) + 1;
        if (window.inventoryFailure) throw new Error("Inventario no disponible");
        if (window.holdInventory) return new Promise(resolve => window.resolveInventory = resolve);
        return window.inventoryUnits ?? ["A01","B01","C01","D01","E01","T01"].map(unit_id => ({ unit_id }));
      }`, resolveDir: process.cwd() }));
  } }] });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text, css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const html = '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>';
const browser = await chromium.launch();
try {
  const page = await browser.newPage(); page.setDefaultTimeout(8000);
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/portfolios") return route.fulfill({ contentType: "text/html", body: html });
    external.push(route.request().url()); return route.abort();
  });
  const open = () => page.getByRole("button", { name: "Organizar carteras", exact: true }).click();
  const manager = page.getByRole("region", { name: "Organizar carteras", exact: true });
  const save = () => manager.getByRole("button", { name: "Guardar distribución", exact: true }).click();
  const key = "rentautos.cxc-v21.collector-portfolios.v1:inventory-owner";
  await page.goto("http://127.0.0.1:5174/portfolios");
  // A historical/free-text client unit must never invent a new fleet group.
  await page.locator(".ar-essential-unit").waitFor();
  await page.evaluate(() => window.fixture.setClientRows([{ id: "legacy", unitId: "Libre", name: "Cliente histórico", status: "archivado",
    rentAmount: 0, frequency: "monthly", installmentsAgreed: 0, installmentsPaid: 0, installmentsRemaining: 0,
    balance: 0, advanceBalance: 0, savings: 0, otherCharges: [], createdAt: "2025-01-01" }]));
  await open();
  await manager.getByRole("button", { name: "Guardar distribución", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector(".ar-portfolio-save")?.disabled);
  assert.deepEqual(await manager.locator(".ar-portfolio-group-list strong").allTextContents(), ["A","B","C","D","E","T"]);
  assert.equal(await manager.getByLabel("Cobrador de la letra E", { exact: true }).inputValue(), "collector-et");
  assert.equal(await manager.getByLabel("Cobrador de la letra T", { exact: true }).inputValue(), "collector-et");
  assert.equal(await manager.getByLabel("Usuario del cobrador 3").inputValue(), "");
  assert.equal(await manager.getByLabel("Cobrador de la letra L", { exact: true }).count(), 0);
  assert.equal(await manager.getByLabel("Nueva letra", { exact: true }).count(), 0);
  await manager.getByLabel("Nombre del cobrador 3").fill("Ana");
  await manager.getByRole("button", { name: "Cancelar", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Nuevo cobrador · E, T", exact: true }).count(), 1);
  await open();
  await manager.getByRole("button", { name: "Quitar cobrador", exact: true }).nth(2).click();
  await manager.getByRole("alert").getByText("Mueve las letras a otro cobrador antes de quitarlo.", { exact: true }).waitFor();
  await manager.getByLabel("Nombre del cobrador 3").fill(""); await save();
  await manager.getByRole("alert").getByText("Cada cobrador necesita un nombre de hasta 60 caracteres.", { exact: true }).waitFor();
  await manager.getByLabel("Nombre del cobrador 3").fill("Ana");
  await manager.getByRole("button", { name: "Agregar cobrador", exact: true }).click();
  await manager.getByLabel("Nombre del cobrador 4").fill("Luis");
  await manager.getByLabel("Cobrador de la letra T", { exact: true }).selectOption({ label: "Luis" });
  await manager.getByLabel("Cobrador de la letra B", { exact: true }).selectOption({ label: "Ana" });
  // Storage quota/failure must retain the draft and never announce success.
  await page.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error("Sin espacio para guardar"); }; });
  await save(); await manager.getByRole("alert").getByText("Sin espacio para guardar", { exact: true }).waitFor();
  assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(), "Ana");
  await page.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  await save(); await manager.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Ana · B, E", exact: true }).waitFor();
  await page.getByRole("button", { name: "Luis · T", exact: true }).waitFor();
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).revision, key), 1);
  await page.reload(); await page.getByRole("button", { name: "Ana · B, E", exact: true }).waitFor();
  // Another session's revision must not be overwritten by this open draft.
  await open(); await manager.getByLabel("Nombre del cobrador 3").fill("Cambio sin guardar");
  await page.evaluate(key => { const saved = JSON.parse(localStorage.getItem(key)); saved.revision++; localStorage.setItem(key, JSON.stringify(saved)); }, key);
  await save(); await manager.getByRole("alert").getByText("Otra ventana cambió las carteras. Vuelve a abrir el panel.", { exact: true }).waitFor();
  assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(), "Cambio sin guardar");
  await manager.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.reload();
  // A failed inventory read keeps the draft and disables save until retry succeeds.
  await page.getByRole("button", { name: "Organizar carteras", exact: true }).waitFor();
  await page.evaluate(() => { window.inventoryFailure = true; });
  await open();
  await manager.getByRole("button", { name: "Reintentar inventario", exact: true }).waitFor();
  await manager.getByLabel("Nombre del cobrador 3").fill("Yomira");
  assert.equal(await manager.getByRole("button", { name: "Guardar distribución", exact: true }).isDisabled(), true);
  assert.equal(await manager.locator(".ar-portfolio-group-list select").count(), 0);
  await page.evaluate(() => { window.inventoryFailure = false; });
  await manager.getByRole("button", { name: "Reintentar inventario", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".ar-portfolio-save")?.disabled);
  assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(), "Yomira");
  assert.equal(await manager.getByLabel("Cobrador de la letra E", { exact: true }).inputValue(), "collector-et");
  await manager.getByRole("button", { name: "Cancelar", exact: true }).click();
  // Bind the existing Ambar account to Ana in fixture storage; identity is authoritative.
  await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key));
    const ambar = saved.data.collectors[0], ana = saved.data.collectors[2];
    ana.userId = ambar.userId; ana.emails = ambar.emails; ambar.userId = null; ambar.emails = [];
    localStorage.setItem(key, JSON.stringify(saved));
  }, key);
  await page.reload(); await page.locator(".ar-essential-unit").waitFor();
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "c7aa8241-3de1-44e0-a2f7-533e672d3f19", currentUserEmail: "ambary@auth.rentautos.local" }));
  await page.getByText("Ana · B, E", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Organizar carteras", exact: true }).count(), 0);
  assert.match(await page.locator(".ar-essential-unit").innerText(), /^[BE]/);
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "wrong-id", currentUserEmail: "ambary@auth.rentautos.local" }));
  await page.getByText("No tienes una cartera asignada", { exact: true }).waitFor();
  assert.equal(await page.locator(".ar-card-row").count(), 0);
  await page.evaluate(() => window.fixture.setActor({ isAdmin: true, currentUserId: "admin-fixture" }));
  for (const [width, height] of [[1366,768],[1280,720],[820,1180],[390,844]]) {
    await page.setViewportSize({ width, height }); await open();
    await manager.getByRole("button", { name: "Guardar distribución", exact: true }).scrollIntoViewIfNeeded();
    const layout = await manager.evaluate(root => ({ horizontal: document.documentElement.scrollWidth > innerWidth + 1,
      internal: [...root.querySelectorAll("*")].filter(el => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2 && ["auto","scroll"].includes(getComputedStyle(el).overflowY)).map(el => el.className) }));
    assert.equal(layout.horizontal, false); assert.deepEqual(layout.internal, []);
    await page.screenshot({ path: `artifacts/receivables-v21-portfolios-${width}.png`, fullPage: true });
    await manager.getByRole("button", { name: "Cancelar", exact: true }).click();
  }
  await page.evaluate(key => localStorage.setItem(key, '{"revision":3,"data":{}}'), key);
  await page.reload(); await page.getByText("No se pudo comprobar la distribución de carteras", { exact: true }).waitFor();
  assert.equal(await page.locator(".ar-card-row").count(), 0);
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS panel real: alta, renombre, cambio de letras, cuenta pendiente, cancelar, validaciones, persistencia, fallos, conflictos, identidad y formatos; sin conexión ni escrituras reales.");
} finally { await browser.close(); }
