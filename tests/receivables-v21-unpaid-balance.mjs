import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";

const built = await build({ entryPoints: ["src/pages/receivablesV21/collectionContactSummary.ts"], bundle: true, write: false, platform: "node", format: "cjs", define: { "import.meta.env": "{}" } });
const module = { exports: {} };
new Function("require", "module", "exports", built.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { collectionContactOverview, paymentsTodayByClient } = module.exports;
const today = "2026-12-09";
const row = (id, patch = {}) => ({ id, unitId: id, hasActiveClient: true, operationalStatus: "activo", totalPending: 0, totalOtherCharges: 0, ...patch });
const rows = [
  row("rent", { totalPending: 33 }), row("other", { totalOtherCharges: 725 }),
  row("fine", { outstandingFineAmount: 5 }), row("ticket", { outstandingTicketAmount: .01 }),
  row("clear"), row("credit", { totalPending: -10 }),
  row("credit-with-charge", { totalPending: -100, totalOtherCharges: 2 }),
  row("paid-with-balance", { totalPending: 100 }), row("paid-without-balance"),
  row("pending", { totalPending: 10 }), row("inactive", { operationalStatus: "taller", totalPending: 10 }),
  row("no-client", { hasActiveClient: false, totalPending: 10 }),
  row("discount-only"), row("yesterday-only"), row("future-only"), row("unverified", { totalPending: NaN })
];
const records = Object.fromEntries(rows.map(r => [r.id, { status: r.id === "pending" ? "pending" : "contacted" }]));
const payment = (clientId, patch = {}) => ({ id: clientId, clientId, dateApplied: today, amountReceived: 1, paymentMethod: "Efectivo", ...patch });
const payments = [payment("paid-with-balance"), payment("paid-without-balance"), payment("discount-only", { paymentMethod: "Descuento" }),
  payment("yesterday-only", { dateApplied: "2026-12-08" }), payment("future-only", { dateApplied: "2026-12-10" }), payment("unknown")];
const original = structuredClone({ rows, records, payments });
const periodCovered = new Map([["other", { status: "fulfilled", reason: "covered", amount: 20, paid: 20, remaining: 0 }]]);
const overview = () => collectionContactOverview([...rows, rows[0]], records, {}, paymentsTodayByClient(rows, payments, today), today, periodCovered);
let result = overview();
assert.deepEqual(result.groups.contactedUnpaidWithBalance, ["rent", "unverified"]);
assert.deepEqual(result.groups.contactedUnpaidWithoutBalance, ["other", "fine", "ticket", "clear", "credit", "credit-with-charge", "discount-only", "yesterday-only", "future-only"]);
assert.deepEqual(result.groups.contactedPaid, ["paid-with-balance", "paid-without-balance"]);
assert.deepEqual(result.groups.pending, ["pending"]);
assert.equal(result.summary.contactedUnpaidWithBalance + result.summary.contactedUnpaidWithoutBalance, 11);
assert.deepEqual({ rows, records, payments }, original, "Classification does not write balances, checks or management");
// A real balance update moves the unit between filters; today's payment takes
// precedence over its remaining balance and an annulment reverses that move.
rows.find(r => r.id === "rent").totalPending = 0;
result = overview(); assert(result.groups.contactedUnpaidWithoutBalance.includes("rent")); assert(!result.groups.contactedUnpaidWithBalance.includes("rent"));
payments.push(payment("other")); result = overview(); assert(result.groups.contactedPaid.includes("other")); assert(!result.groups.contactedUnpaidWithBalance.includes("other"));
payments.pop(); result = overview(); assert(result.groups.contactedUnpaidWithoutBalance.includes("other"));
rows.find(r => r.id === "other").totalPending = .01;
result = overview(); assert(result.groups.contactedUnpaidWithBalance.includes("other"));
rows.find(r => r.id === "other").totalPending = 0;
result = overview(); assert(result.groups.contactedUnpaidWithoutBalance.includes("other"));
console.log("PASS no pagó hoy: solo saldo de renta decide el grupo; cargos, multas y boletas no cuentan, ni siquiera solos. Abonos/anulación, cambios de saldo, centavos, fecha, duplicados y estados conservan sus reglas; sin alterar datos.");
