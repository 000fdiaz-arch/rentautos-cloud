import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("routePermissions={actor}", "routePermissions={actor} readOnly={actor.readOnly ?? false}");
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8_000);
  await page.clock.install({ time: new Date("2026-12-02T23:30:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/next-action-review") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const configure = async (clientPatch = {}, recordPatch = {}) => {
    await page.evaluate(({ clientPatch, recordPatch }) => {
      const client = { id: "action-client", unitId: "A01", name: "Cliente de seguimiento", cedula: "test-id", rentAmount: 100, frequency: "monthly", installmentsAgreed: 20, installmentsPaid: 10, installmentsRemaining: 10, otherCharges: [{ label: "Cargo pendiente", amount: 10 }], balance: 0, advanceBalance: 0, savings: 0, createdAt: "2025-01-01T12:00:00Z", status: "activo", ...clientPatch };
      window.fixture.setClientRows([client]);
      window.fixture.setPayments([]);
      window.fixture.setManagement({ "action-client": { status: "contacted", comment: "", updatedAt: new Date(Date.now() + 10_000).toISOString(), ...recordPatch } });
    }, { clientPatch, recordPatch });
  };
  const focus = page.getByRole("region", { name: "Situación de cobro de A01", exact: true });
  for (const [width, height] of [[1366, 768], [1280, 720], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/next-action-review");
    await page.locator(".ar-contact-counter").first().waitFor();
    await configure();
    await focus.getByRole("button", { name: "Anotar respuesta", exact: true }).waitFor();
    assert.equal(await focus.locator(".ar-collector-focus-copy > strong").innerText(), "Cobrar otros cargos");
    assert.equal(await page.locator(".ar-debt-open .ar-essential-value--charges > span").innerText(), "Otros cargos");
    assert.equal(await page.locator(".ar-debt-open .ar-essential-value--charges > strong").innerText(), "$10.00");
    assert.equal(await page.locator(".ar-debt-open .ar-essential-value").count(), 1);
    assert.equal(await page.locator(".ar-debt-clear .ar-essential-value").count(), 3);
    assert(!/hora acordada|El contacto no elimina la deuda/.test(await focus.innerText()));
    assert.equal(await focus.locator(".ar-collector-contact-context").count(), 0);
    assert.equal(await focus.evaluate(element => element.parentElement.classList.contains("ar-essential-financial")), true);
    assert.equal(await page.getByRole("navigation", { name: "Navegación de unidades", exact: true }).evaluate(element => !!element.closest(".ar-essential-identity")), true);
    assert.equal(await page.locator(".ar-daily-contact-collapsed").count(), 0);
    await focus.getByRole("button", { name: "Anotar respuesta", exact: true }).click();
    const note = page.getByRole("textbox", { name: "Notas de A01", exact: true });
    assert(await note.evaluate(element => element === document.activeElement));
    assert.equal(await page.getByRole("combobox", { name: "Gestión de A01", exact: true }).inputValue(), "contacted");
    await note.fill("Pidió que le vuelva a contactar.");
    await focus.getByRole("button", { name: "Programar seguimiento", exact: true }).click();
    const time = page.getByRole("combobox", { name: "Hora posible de contacto de A01", exact: true });
    assert(await time.evaluate(element => element === document.activeElement));
    await time.fill("6:30 PM");
    await focus.locator(".ar-collector-focus-copy > strong").click();
    await focus.getByRole("button", { name: "Revisar seguimiento", exact: true }).waitFor();
    assert.equal(await time.inputValue(), "6:30 PM");
    assert(!(await focus.innerText()).includes("Pidió que le vuelva a contactar"));
    await focus.getByRole("button", { name: "Revisar seguimiento", exact: true }).click();
    assert(await note.evaluate(element => element === document.activeElement));
    assert.equal(await note.inputValue(), "Pidió que le vuelva a contactar.");
    if (width > 1100) {
      const order = await page.evaluate(() => {
        const note = document.querySelector(".ar-essential-notes textarea").getBoundingClientRect();
        const time = document.querySelector(".ar-essential-contact-time").getBoundingClientRect();
        const result = document.querySelector(".ar-essential-management select").getBoundingClientRect();
        return { noteBottom: note.bottom, timeTop: time.top, resultTop: result.top };
      });
      assert(order.noteBottom <= order.timeTop && order.noteBottom <= order.resultTop, JSON.stringify(order));
    }
    await focus.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "artifacts/receivables-v21-action-" + width + ".png" });
    console.log("PASS " + width + "px: deuda concreta y botones para anotar respuesta, programar hora y revisar el seguimiento real.");
  }

  await page.goto("http://127.0.0.1:5174/next-action-review");
  await page.locator(".ar-contact-counter").first().waitFor();
  await configure({}, { status: "pending" });
  await focus.getByRole("button", { name: "Registrar resultado", exact: true }).click();
  const result = page.getByRole("combobox", { name: "Gestión de A01", exact: true });
  assert(await result.evaluate(element => element === document.activeElement));
  assert.equal(await result.inputValue(), "pending");
  await configure({ whatsAppPhone: "60000001" }, { status: "pending" });
  const whatsapp = focus.getByRole("link", { name: "Contactar por WhatsApp", exact: true });
  await whatsapp.waitFor();
  assert.match(await whatsapp.getAttribute("href"), /^https:\/\/wa\.me\/50760000001\?text=/);
  assert.equal(await result.inputValue(), "pending");

  await configure({ status: "taller" });
  await focus.getByRole("button", { name: "Revisar GPS", exact: true }).click();
  const review = page.getByRole("checkbox", { name: "GPS revisado de A01", exact: true });
  assert(await review.evaluate(element => element === document.activeElement));

  await configure();
  await page.evaluate(() => window.fixture.setActor({ isAdmin: true, currentUserId: "admin-fixture", currentUserEmail: "admin@example.test", readOnly: true }));
  await focus.getByRole("button", { name: "Ver cuenta", exact: true }).waitFor();
  assert.equal(await focus.getByRole("button", { name: "Anotar respuesta", exact: true }).count(), 0);
  await focus.getByRole("button", { name: "Ver cuenta", exact: true }).click();
  await page.getByRole("heading", { name: "Detalle de cuenta - A01", exact: true }).waitFor();
  console.log("PASS sin teléfono dirige al resultado; WhatsApp es solo un enlace manual; revisión y modo de lectura conservan sus permisos.");

  await page.goto("http://127.0.0.1:5174/next-action-review");
  await page.waitForFunction(() => document.querySelector(".ar-contact-counter--paid > strong")?.textContent === "2");
  await page.getByRole("navigation", { name: "Navegación de unidades" }).getByRole("button", { name: "Siguiente", exact: true }).click();
  assert.equal(await page.locator(".ar-essential-unit").innerText(), "A-118");
  const clear = page.getByRole("region", { name: "Situación de cobro de A-118", exact: true });
  assert.equal(await page.locator(".ar-debt-open").count(), 0);
  await clear.getByRole("button", { name: "Siguiente unidad", exact: true }).click();
  assert.equal(await page.locator(".ar-essential-unit").innerText(), "B-119");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log("PASS sin deuda permite continuar por el mismo grupo, sin registrar contactos ni enviar mensajes automáticamente.");
} finally { await browser.close(); }
