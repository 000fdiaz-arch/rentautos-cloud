import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

// Actual page, parsing and save queue; all changes stay in fixture memory.
const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("routePermissions={actor}", "routePermissions={actor} readOnly={actor.readOnly ?? false}")
  .replace("window.fixture = {", "const [version, setVersion] = useState(0); window.fixture = { remount: () => setVersion(value => value + 1),")
  .replace("ReceivablesV21Page clients=", "ReceivablesV21Page key={version} clients=");
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual",
  format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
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
    if (new URL(route.request().url()).pathname === "/operational-review-test") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const configure = (status = "libre", record = {}, unitId = "A01") => page.evaluate(({ status, record, unitId }) => {
    window.fixture.setClientRows([{ id: "review-client", unitId, name: "Cliente de revisión", rentAmount: 100, frequency: "monthly",
      installmentsAgreed: 20, installmentsPaid: 10, installmentsRemaining: 10, otherCharges: [], balance: 0,
      advanceBalance: 0, savings: 0, createdAt: "2025-01-01T12:00:00Z", status }]);
    window.fixture.setPayments([]);
    window.fixture.setManagement({ "review-client": { status: "pending", comment: "", updatedAt: "2026-12-02T15:00:00Z", ...record } });
    window.fixture.remount();
  }, { status, record, unitId });
  const focus = page.getByRole("region", { name: "Situación de cobro de A01", exact: true });
  const review = page.getByRole("group", { name: "Revisión de A01", exact: true });
  const gps = page.getByRole("checkbox", { name: "GPS revisado de A01", exact: true });
  const billing = page.getByRole("checkbox", { name: "Sin grupo de facturación de A01", exact: true });
  const progress = (count, total = 2) => review.getByText(`${count}/${total} ${total === 1 ? "verificación" : "verificaciones"}`, { exact: true }).waitFor();
  const saved = (gpsReviewed, billingGroupAbsent, status) => page.waitForFunction(({ gpsReviewed, billingGroupAbsent, status }) => {
    const checks = window.persisted?.["review-client"]?.operationalReviewChecks;
    return checks?.gpsReviewed === gpsReviewed && checks?.billingGroupAbsent === billingGroupAbsent && (!status || checks.status === status);
  }, { gpsReviewed, billingGroupAbsent, status });
  for (const [width, height] of [[1366, 768], [1280, 720], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/operational-review-test");
    await page.locator(".ar-essential-unit").waitFor();
    await configure("libre", { operationalReviewStatus: "libre", operationalReviewedAt: "2026-12-02T15:00:00Z" });
    await progress(0); // The old single confirmation does not satisfy either check.
    assert.equal(await review.getByRole("checkbox").count(), 2);
    assert.equal(await page.getByRole("button", { name: "Marcar revisada", exact: true }).count(), 0);
    await focus.getByRole("button", { name: "Revisar GPS", exact: true }).click();
    assert(await gps.evaluate(element => element === document.activeElement));
    const overflow = await page.evaluate(() => [...document.querySelectorAll(".ar-collection-workspace *")].filter(element => element.getBoundingClientRect().right > innerWidth + 1).map(element => ({ tag: element.tagName, cls: element.className, width: element.getBoundingClientRect().width, text: element.textContent.slice(0, 50) })).slice(-12));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), JSON.stringify(overflow));
    if (width > 1100) {
      const bounds = await review.boundingBox();
      assert(bounds.y + bounds.height <= height + 1, JSON.stringify(bounds));
      const note = await page.getByRole("textbox", { name: "Notas de A01", exact: true }).boundingBox();
      const tools = await page.locator(".ar-collector-tools").boundingBox();
      assert(note.y + note.height <= tools.y + 1, JSON.stringify({ note, tools }));
    }
    if (width < 1100) await review.scrollIntoViewIfNeeded();
    fs.mkdirSync("artifacts", { recursive: true });
    await page.screenshot({ path: "artifacts/receivables-v21-review-" + width + ".png" });
    await gps.check(); await progress(1);
    assert(!(await billing.isChecked()));
    await focus.getByRole("button", { name: "Revisar facturación", exact: true }).click();
    assert(await billing.evaluate(element => element === document.activeElement));
    await saved(true, false);
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), undefined);
    await billing.check(); await progress(2);
    await focus.getByText("Revisión completa", { exact: true }).waitFor();
    await saved(true, true);
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), "libre");
    assert.equal(await page.evaluate(() => window.persisted["review-client"].status), "pending");
    const snapshot = await page.evaluate(() => window.persisted["review-client"]);
    await configure("libre", snapshot);
    await progress(2); assert(await gps.isChecked() && await billing.isChecked());
    await billing.uncheck(); await progress(1); await saved(true, false);
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), undefined);
    await gps.uncheck(); await billing.check(); await progress(1); await saved(false, true);
    await focus.getByRole("button", { name: "Revisar GPS", exact: true }).waitFor();
    assert(!(await gps.isChecked()) && await billing.isChecked());
    assert.equal(await page.locator(".ar-essential-unit").innerText(), "A01");
    await configure("taller"); await progress(0, 1);
    assert.equal(await billing.count(), 0);
    assert.equal(await review.getByRole("checkbox").count(), 1);
    await gps.check(); await progress(1, 1); await saved(true, false, "taller");
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), "taller");
    const gpsSnapshot = await page.evaluate(() => window.persisted["review-client"]);
    await configure("taller", gpsSnapshot); await progress(1, 1);
    await gps.uncheck(); await progress(0, 1); await saved(false, false);
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), undefined);
    console.log("PASS " + width + "px: Libre requiere dos checks; Taller solo GPS; guardado, recarga y desmarcado.");
  }

  const complete = { status: "pending", comment: "", updatedAt: "2026-12-02T15:00:00Z", operationalReviewChecks: {
    unitId: "A01", status: "libre", gpsReviewed: true, billingGroupAbsent: true, updatedAt: "2026-12-02T15:00:00Z"
  } };
  for (const status of ["taller", "chapisteria", "custodia", "archivado", "provisional_rental", "otro"]) {
    await configure(status, complete);
    await progress(0, 1);
    assert.equal(await gps.isChecked(), false, "A review for Libre cannot transfer to a different state");
    assert.equal(await billing.count(), 0);
    await gps.check(); await progress(1, 1); await saved(true, false, status);
    await focus.getByText("GPS revisado.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.persisted["review-client"].operationalReviewStatus), status);
    const snapshot = await page.evaluate(() => window.persisted["review-client"]);
    await configure(status, snapshot); await progress(1, 1);
    await configure(status, { ...snapshot, operationalReviewChecks: { ...snapshot.operationalReviewChecks, billingGroupAbsent: true } });
    await progress(1, 1); // A saved check from the old rule must not inflate the new total.
  }
  await configure("libre", complete, "A02");
  await page.getByRole("group", { name: "Revisión de A02", exact: true }).getByText("0/2 verificaciones", { exact: true }).waitFor();
  await configure("activo", complete);
  await page.waitForFunction(() => !document.querySelector(".ar-unit-review"));
  await configure("libre"); await progress(0);
  await page.evaluate(() => window.fixture.setActor(actor => ({ ...actor, readOnly: true })));
  await page.waitForFunction(() => document.querySelector(".ar-unit-review input")?.disabled);
  assert(await gps.isDisabled() && await billing.isDisabled());
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS Libre requiere ambos checks; los demás estados solo GPS; guardado, recarga, cambios de estado y unidad, activos y solo lectura verificados.");
} finally { await browser.close(); }
