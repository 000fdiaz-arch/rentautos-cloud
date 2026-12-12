import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { build } from "esbuild";

const built = await build({ entryPoints: ["src/pages/receivablesV21/paymentsTodayData.ts"], bundle: true, write: false, format: "esm", platform: "node",
  plugins: [{ name: "controlled-cloud", setup(builder) {
    builder.onResolve({ filter: /cloudClient$/ }, () => ({ path: "cloud", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export function getCloudClient(){return globalThis.cxcParallelClient}" }));
  } }] });
const { loadReceivablesPaymentsInRange: load } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
const receipt = index => ({ id: `payment-${index}`, clientId: "client-a", dateApplied: "2026-12-10", amountReceived: index + .25, otherChargesApplied: [{ label: "Cargo", amount: .25 }] });
const rows = Array.from({ length: 754 }, (_, index) => receipt(index));
const until = async check => { for (let i = 0; i < 100; i++) { if (check()) return; await nextTurn(); } assert.fail("Expected read did not start"); };
function fixture() {
  const requests = [];
  let active = 0, maxActive = 0;
  globalThis.cxcParallelClient = { rpc(name, args) {
    assert.equal(name, "read_payment_history_page");
    return { abortSignal(signal) { return new Promise((resolve, reject) => {
      active++; maxActive = Math.max(active, maxActive);
      let settled = false;
      const finish = callback => value => { if (settled) return; settled = true; active--; signal.removeEventListener("abort", aborted); callback(value); };
      const resolveOnce = finish(resolve), rejectOnce = finish(reject);
      const aborted = () => rejectOnce(signal.reason);
      signal.addEventListener("abort", aborted, { once: true });
      requests.push({ args, signal, respond(total = rows.length, payments = rows.slice(args.p_offset, args.p_offset + args.p_limit)) {
        resolveOnce({ data: { total, payments }, error: null, status: 200 });
      } });
      if (signal.aborted) aborted();
    }); } };
  } };
  return { requests, maxActive: () => maxActive };
}

// Complete later pages first: no partial result or change in receipt ordering.
let state = fixture(), result;
let pending = load("owner-a", "2026-12-07", "2026-12-10", new AbortController().signal).then(value => { result = value; return value; });
assert.equal(state.requests.length, 1);
state.requests[0].respond();
await until(() => state.requests.length === 5);
assert.deepEqual(state.requests.slice(1).map(request => request.args.p_offset), [100, 200, 300, 400]);
for (const index of [4, 3, 2]) state.requests[index].respond();
await nextTurn();
assert.equal(result, undefined);
assert.equal(state.requests.length, 5);
state.requests[1].respond();
await until(() => state.requests.length === 8);
assert.deepEqual(state.requests.slice(5).map(request => request.args.p_offset), [500, 600, 700]);
for (const index of [7, 6, 5]) state.requests[index].respond();
assert.deepEqual(await pending, rows);
assert.equal(state.maxActive(), 4);
console.log("PASS 754 pagos: como máximo cuatro consultas simultáneas, orden y campos originales, sin publicar resultados parciales.");

// A concurrent deletion invalidates the batch, aborts sibling requests, and
// restarts from zero instead of combining old pages with a new total.
state = fixture();
pending = load("owner-a", "2026-12-07", "2026-12-10", new AbortController().signal);
state.requests[0].respond(500);
await until(() => state.requests.length === 5);
state.requests[1].respond(499);
await until(() => state.requests.slice(2, 5).every(request => request.signal.aborted));
await new Promise(resolve => setTimeout(resolve, 450));
await until(() => state.requests.length === 6);
assert.equal(state.requests[5].args.p_offset, 0);
state.requests[5].respond(0, []);
assert.deepEqual(await pending, []);
console.log("PASS anulación durante la carga: cancela páginas pendientes y reinicia la lectura completa.");

state = fixture();
const controller = new AbortController();
pending = load("owner-a", "2026-12-07", "2026-12-10", controller.signal);
const rejected = assert.rejects(pending, { name: "AbortError" });
state.requests[0].respond();
await until(() => state.requests.length === 5);
controller.abort();
await rejected;
assert(state.requests.every(request => request.signal.aborted));
assert.equal(state.requests.length, 5);
console.log("PASS salir de la pantalla: aborta todas las consultas sin reintentar ni devolver pagos anteriores.");

state = fixture();
pending = load("owner-a", "2026-12-07", "2026-12-10", new AbortController().signal, "client-a");
const wrongScope = assert.rejects(pending, error => error.code === "PAYMENTS_TODAY_INVALID");
assert.equal(state.requests[0].args.p_filters.clientId, "client-a");
state.requests[0].respond(1, [{ ...receipt(0), clientId: "client-b" }]);
await wrongScope;
assert.equal(state.requests.length, 1);
console.log("PASS aislamiento por cliente: rechaza datos ajenos sin convertirlos en un resultado válido.");
