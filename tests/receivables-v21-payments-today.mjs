import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { usePaymentsToday, loadReceivablesPaymentsToday } from "./src/pages/receivablesV21/usePaymentsToday";
import { collectionContactSummary, paymentsTodayByClient } from "./src/pages/receivablesV21/collectionContactSummary";
import { ReceivablesContactCounters } from "./src/pages/receivablesV21/ReceivablesContactCounters";
window.requests = [];
window.loadToday = loadReceivablesPaymentsToday;
function App() {
  const [owner, setOwner] = useState("owner-a"), [date, setDate] = useState("2026-12-03"), [recent, setRecent] = useState([]);
  const [dateFrom, setDateFrom] = useState(undefined);
  window.controls = { setOwner, setDate, setRecent, setDateFrom };
  const result = usePaymentsToday(owner, date, recent, dateFrom);
  const rows = [{ id: "client-1", unitId: "A01", hasActiveClient: true, operationalStatus: "activo", totalPending: 0, totalOtherCharges: 0 }];
  const summary = collectionContactSummary(rows, { "client-1": { status: "contacted" } }, {}, paymentsTodayByClient(rows, result.payments, date), date);
  return <><pre>{JSON.stringify(result)}</pre><ReceivablesContactCounters summary={summary} paymentsReady={result.ready} paymentError={result.error} onRetry={result.retry} /></>;
}
const root = createRoot(document.getElementById("root"));
window.unmount = () => root.unmount(); root.render(<App />);
`;
const built = await build({
  stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, plugins: [{ name: "fake-reads", setup(builder) {
    builder.onResolve({ filter: /cloud\/cloudClient$/ }, () => ({ path: "cloud", namespace: "fake" }));
    builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: "supabase", namespace: "fake" }));
    builder.onLoad({ filter: /.*/, namespace: "fake" }, ({ path }) => ({ contents: path === "cloud"
      ? 'export function getCloudClient(){return {rpc(name,args){return {abortSignal(signal){return new Promise((resolve,reject)=>window.requests.push({name,args,signal,resolve,reject}))}}}}}'
      : 'export const supabase={channel(){const channel={on(event,filter,callback){window.realtime=callback;return channel},subscribe(callback){window.subscribed=callback;return channel}};return channel},removeChannel(){window.removed=(window.removed||0)+1;return Promise.resolve()}};' }));
  } }]
});
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const html = '<div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>';
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8_000);
  await page.clock.install({ time: new Date("2026-12-03T17:00:00Z") });
  const external = [], pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/daily-read-test") return route.fulfill({ contentType: "text/html", body: html });
    external.push(route.request().url()); return route.abort();
  });
  const open = async () => { await page.goto("http://127.0.0.1:5174/daily-read-test"); await waitRequests(1); };
  const waitRequests = count => page.waitForFunction(count => window.requests.length >= count, count);
  const snapshot = () => page.locator("pre").innerText().then(JSON.parse);
  const paid = page.locator(".ar-contact-counter").nth(4), unpaid = page.locator(".ar-contact-counter").nth(6);
  const receipt = (id, amount = 1, date = "2026-12-03") => ({ id, clientId: "client-1", dateApplied: date, amountReceived: amount, paymentMethod: "Efectivo" });
  const respond = (index, payments, total = payments.length) => page.evaluate(({ index, payments, total }) => window.requests[index].resolve({ data: { payments, total }, error: null, status: 200 }), { index, payments, total });
  const fail = (index, code = "57014", status = 500) => page.evaluate(({ index, code, status }) => window.requests[index].resolve({ data: null, error: { code, message: code === "57014" ? "canceling statement due to statement timeout" : "simulated failure" }, status }), { index, code, status });
  const ready = () => page.waitForFunction(() => JSON.parse(document.querySelector("pre").textContent).ready);
  const error = () => page.waitForFunction(() => JSON.parse(document.querySelector("pre").textContent).error);

  await open();
  assert.equal((await snapshot()).ready, false);
  assert.equal(await paid.isDisabled(), true);
  const request = await page.evaluate(() => ({ name: window.requests[0].name, args: window.requests[0].args }));
  assert.equal(request.name, "read_payment_history_page");
  assert.deepEqual(request.args, { p_user_id: "owner-a", p_today: "2026-12-03", p_filters: { dateFrom: "2026-12-03", dateTo: "2026-12-03", sort: "date", direction: "desc" }, p_offset: 0, p_limit: 100 });
  await fail(0);
  assert.equal((await snapshot()).error, "");
  await page.clock.fastForward(500); await waitRequests(2);
  await fail(1, "PGRST000", 503);
  assert.equal((await snapshot()).error, "");
  await page.clock.fastForward(1300); await waitRequests(3);
  await respond(2, [receipt("paid", 34.56)]); await ready();
  assert.equal((await paid.innerText()).includes("$"), false);
  assert.equal(await page.getByRole("alert").count(), 0);
  console.log("PASS fallos de tiempo y conexión: tres intentos, recuperación silenciosa y monto exacto, sin falsos ceros.");

  // Many events during a read coalesce into a single catch-up read. They do not abort it.
  await page.evaluate(() => window.realtime()); await waitRequests(4);
  await page.evaluate(() => { for (let i = 0; i < 12; i++) { window.realtime(); window.dispatchEvent(new Event("focus")); } });
  assert.equal(await page.evaluate(() => window.requests.length), 4);
  assert.equal(await page.evaluate(() => window.requests[3].signal.aborted), false);
  await respond(3, [receipt("stale", 999)]);
  await waitRequests(5);
  assert.equal((await paid.innerText()).includes("$"), false);
  await respond(4, []);
  await page.waitForFunction(() => JSON.parse(document.querySelector("pre").textContent).ready && JSON.parse(document.querySelector("pre").textContent).payments.length === 0);
  assert.equal(await paid.locator("strong").innerText(), "0");
  assert.equal(await unpaid.locator("strong").innerText(), "1");
  console.log("PASS eventos simultáneos: una lectura y una actualización posterior; abonos anulados no permanecen contados.");

  await page.evaluate(() => window.realtime()); await waitRequests(6);
  await fail(5); await page.clock.fastForward(500); await waitRequests(7);
  await fail(6); await page.clock.fastForward(1300); await waitRequests(8);
  await fail(7); await error();
  assert.equal((await snapshot()).ready, false);
  assert.equal(await paid.locator("strong").innerText(), "…");
  assert.equal(await unpaid.locator("strong").innerText(), "…");
  assert.equal(await paid.isDisabled(), true);
  await page.clock.fastForward(15_500); await waitRequests(9);
  await respond(8, [receipt("recovered", .01)]); await ready();
  assert.equal((await snapshot()).error, "");
  assert.equal((await paid.innerText()).includes("$"), false);
  console.log("PASS caída persistente: contadores pendientes de verificar y recuperación automática, sin clasificarlos como no pagó.");

  await page.evaluate(() => window.realtime()); await waitRequests(10);
  await page.evaluate(() => window.controls.setOwner("owner-b"));
  await page.waitForFunction(() => !JSON.parse(document.querySelector("pre").textContent).ready);
  assert.equal((await snapshot()).payments.length, 0);
  await waitRequests(11);
  assert.equal(await page.evaluate(() => window.requests[9].signal.aborted), true);
  await respond(9, [receipt("wrong-owner", 900)]);
  assert.equal((await snapshot()).ready, false);
  await respond(10, [receipt("right-owner", 20)]); await ready();
  assert.equal((await snapshot()).payments[0].amountReceived, 20);
  await page.evaluate(() => window.controls.setDate("2026-12-04"));
  await page.waitForFunction(() => !JSON.parse(document.querySelector("pre").textContent).ready);
  await waitRequests(12); await respond(11, []); await ready();
  assert.equal((await snapshot()).payments.length, 0);
  console.log("PASS cambios de cuenta y fecha: sin reutilizar pagos anteriores ni aceptar respuestas atrasadas.");

  // Test real loader pagination independently of React state and background timers.
  await page.evaluate(() => window.unmount());
  await page.evaluate(() => {
    window.direct = undefined; window.directError = undefined; window.abort = new AbortController();
    void window.loadToday("owner-pages", "2026-12-03", window.abort.signal).then(value => { window.direct = value; }).catch(e => { window.directError = e.message; });
  });
  await waitRequests(13);
  const first = Array.from({ length: 100 }, (_, i) => receipt("p" + i));
  const second = Array.from({ length: 100 }, (_, i) => receipt("p" + (i + 100)));
  await respond(12, first, 230); await waitRequests(14);
  assert.equal(await page.evaluate(() => window.requests[13].args.p_offset), 100);
  await respond(13, second, 230); await waitRequests(15);
  assert.equal(await page.evaluate(() => window.requests[14].args.p_offset), 200);
  assert.equal(await page.evaluate(() => window.direct), undefined);
  await respond(14, Array.from({ length: 30 }, (_, i) => receipt("p" + (i + 200))), 230);
  await page.waitForFunction(() => window.direct?.length === 230);
  assert.equal(await page.evaluate(() => new Set(window.direct.map(p => p.id)).size), 230);
  console.log("PASS paginación: obtiene 230 abonos con sus datos completos, sin publicar resultados parciales.");

  await page.evaluate(() => {
    window.direct = undefined; window.directError = undefined; window.abort = new AbortController();
    void window.loadToday("owner-pages", "2026-12-03", window.abort.signal).then(value => { window.direct = value; }).catch(e => { window.directError = e.message; });
  });
  await waitRequests(16); await respond(15, first, 101); await waitRequests(17);
  await respond(16, [receipt("p100")], 100); // concurrent deletion changed the total
  await page.clock.fastForward(500); await waitRequests(18);
  assert.equal(await page.evaluate(() => window.requests[17].args.p_offset), 0);
  await respond(17, first, 100);
  await page.waitForFunction(() => window.direct?.length === 100);
  assert.equal(await page.evaluate(() => window.directError), undefined);

  await page.evaluate(() => {
    window.directError = undefined; window.abort = new AbortController();
    void window.loadToday("owner-denied", "2026-12-03", window.abort.signal).catch(e => { window.directError = e.code; });
  });
  await waitRequests(19); await fail(18, "42501", 403);
  await page.waitForFunction(() => window.directError === "42501");
  await page.clock.fastForward(2000);
  assert.equal(await page.evaluate(() => window.requests.length), 19);
  await open();
  await respond(0, []); await ready();
  await page.evaluate(() => window.controls.setDateFrom("2026-11-30"));
  await waitRequests(2);
  assert.equal(await page.evaluate(() => window.requests[1].args.p_filters.dateFrom), "2026-11-30");
  assert.equal(await page.evaluate(() => window.requests[1].args.p_filters.dateTo), "2026-12-03");
  await respond(1, [receipt("monday", 35, "2026-11-30"), receipt("today", 20)]); await ready();
  assert.equal((await snapshot()).payments.length, 2);
  assert.equal((await paid.innerText()).includes("$"), false);
  await page.evaluate(() => window.controls.setRecent([{ id: "monday", dateApplied: "2026-11-30", amountReceived: 35, appliedToRent: 30 }]));
  await waitRequests(3);
  await respond(2, [receipt("today", 20)]);
  await page.waitForFunction(() => JSON.parse(document.querySelector("pre").textContent).ready && JSON.parse(document.querySelector("pre").textContent).payments.length === 1);
  assert.equal((await paid.innerText()).includes("$"), false);
  console.log("PASS lectura semanal completa y actualización al editar/anular un pago anterior a hoy, sin mezclarlo con los contadores diarios.");
  // Initial realtime establishment must close its event gap in the background,
  // while the first complete result becomes usable without waiting twice.
  await open();
  await page.evaluate(() => window.subscribed("SUBSCRIBED"));
  await respond(0, [receipt("first-verified", 35)]);
  await waitRequests(2); await ready();
  assert.equal((await snapshot()).payments[0].id,"first-verified");
  await page.evaluate(() => { for(let i=0;i<20;i++)window.dispatchEvent(new Event("focus")); });
  assert.equal(await page.evaluate(() => window.requests.length),2);
  await respond(1, [receipt("after-subscription", 35)]);
  await page.waitForFunction(() => JSON.parse(document.querySelector("pre").textContent).payments[0]?.id === "after-subscription");
  console.log("PASS primer resultado disponible antes de la comprobación de suscripción, sin duplicados por eventos de foco.");
  assert.deepEqual(pageErrors, []); assert.deepEqual(external, []);
  console.log("PASS cambios durante paginación: reinicia la lectura completa; denegaciones de permiso no se disfrazan de cero abonos ni se reintentan como fallos temporales.");
} finally { await browser.close(); }
