import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("routePermissions={actor}", 'routePermissions={actor} otherChargesRetentionByClient={{ "a04-example": { amount: 2, cycle: "daily" } }}');
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual",
  format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8_000);
  await page.clock.install({ time: new Date("2026-12-07T17:00:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/no-inner-scroll") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const checkLayout = async () => {
    const layout = await page.evaluate(() => {
      const root = document.querySelector(".ar-collection-workspace");
      const elements = [root, ...root.querySelectorAll("*")];
      const innerScroll = elements.filter(element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 2
        && ["auto", "scroll"].includes(getComputedStyle(element).overflowY)).map(element => ({ cls: element.className, content: element.scrollHeight, visible: element.clientHeight }));
      const finance = root.querySelector(".ar-essential-financial").getBoundingClientRect();
      const followup = root.querySelector(".ar-essential-followup").getBoundingClientRect();
      const week = root.querySelector(".ar-weekly-rent").getBoundingClientRect();
      const note = root.querySelector("textarea");
      const noteBounds = note.getBoundingClientRect();
      const tools = root.querySelector(".ar-collector-tools").getBoundingClientRect();
      const amountsOverlap = [...root.querySelectorAll(".ar-debt-open .ar-essential-value")].some(element => {
        const label = element.querySelector("span").getBoundingClientRect(), amount = element.querySelector("strong").getBoundingClientRect();
        return label.bottom > amount.top + 1;
      });
      const wrappedAmount = [...root.querySelectorAll(".ar-debt-open .ar-essential-value > strong")].some(element => element.getBoundingClientRect().height > parseFloat(getComputedStyle(element).lineHeight) + 1);
      return { innerScroll, amountsOverlap, wrappedAmount, viewport: innerWidth, docWidth: document.documentElement.scrollWidth, x: scrollX,
        horizontal: document.documentElement.scrollWidth > innerWidth + 1,
        wide: [...document.querySelectorAll("body *")].filter(element => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).overflowX === "visible").slice(-10).map(element => ({ cls: element.className, tag: element.tagName, width: element.clientWidth, content: element.scrollWidth, text: element.textContent.slice(0, 65) })),
        overflowElements: [...document.querySelectorAll("body *")].filter(element => element.getBoundingClientRect().right > innerWidth + 1).slice(-8).map(element => ({ cls: element.className, tag: element.tagName, text: element.textContent.slice(0, 65), width: element.getBoundingClientRect().width })),
        financeBottom: finance.bottom, followupBottom: followup.bottom, weekBottom: week.bottom,
        noteContent: note.scrollHeight, noteVisible: note.clientHeight, noteBottom: noteBounds.bottom, toolsTop: tools.top };
    });
    assert.deepEqual(layout.innerScroll, [], JSON.stringify(layout));
    assert.equal(layout.horizontal, false, JSON.stringify(layout));
    assert.equal(layout.amountsOverlap, false, JSON.stringify(layout));
    assert.equal(layout.wrappedAmount, false, JSON.stringify(layout));
    assert(layout.weekBottom <= layout.financeBottom + 1, JSON.stringify(layout));
    assert(layout.noteContent <= layout.noteVisible + 2 && layout.noteBottom <= layout.toolsTop + 1, JSON.stringify(layout));
    return layout;
  };
  for (const [width, height] of [[1920, 900], [1366, 768], [1280, 720], [1024, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/no-inner-scroll");
    await page.locator(".ar-essential-unit").waitFor();
    await page.evaluate(() => {
      window.fixture.setClientRows([{ id: "a04-example", unitId: "A04", name: "Cliente A04 de prueba", rentAmount: 35, frequency: "daily",
        installmentsAgreed: 600, installmentsPaid: 340, installmentsRemaining: 260, balance: 253, advanceBalance: 0, savings: 0,
        otherCharges: [{ label: "Otros cargos", amount: 1508 }], createdAt: "2025-01-01T12:00:00Z", firstChargeDate: "2025-01-01", status: "activo" }]);
      window.fixture.setPayments([{ id: "a04-rent", clientId: "a04-example", dateApplied: "2026-12-07", amountReceived: 40.04, appliedToRent: 38,
        otherChargesApplied: [{label:"Otros cargos",amount:2}], centavosAhorro:.04, paymentMethod: "Efectivo" }]);
      window.fixture.setManagement({ "a04-example": { status: "pending", comment: "", updatedAt: "2026-12-07T10:00:00Z" } });
    });
    await page.getByText("1 de 1 letra pagada", { exact: true }).waitFor();
    assert.match(await page.locator(".ar-other-charge-commitment").innerText(), /\$2.00 diarios/);
    const initial = await checkLayout();
    if (width > 1100) assert(Math.max(initial.financeBottom, initial.followupBottom) <= height, JSON.stringify({ width, height, ...initial }));
    fs.mkdirSync("artifacts", { recursive: true });
    await page.screenshot({ path: "artifacts/receivables-v21-no-scroll-" + width + ".png" });
    await page.getByRole("textbox", { name: "Notas de A04", exact: true }).fill("El cliente mantiene una cuota parcial pendiente. Debe completar la renta atrasada y revisar sus otros cargos. ".repeat(3).slice(0, 300));
    await checkLayout();
    const calculation = page.getByRole("button", { name: "Ver cálculo de las letras vencidas", exact: true });
    if (await calculation.count()) { await calculation.click(); await checkLayout(); }
    console.log("PASS " + width + "px: saldos y gestión sin barras internas, importes sin solaparse, resumen semanal completo y notas que crecen.");
  }
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
} finally { await browser.close(); }
