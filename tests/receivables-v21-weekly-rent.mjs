import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const built = await build({ stdin: { contents: 'export { currentRentWeek, weeklyRentByClient } from "./src/pages/receivablesV21/weeklyRentSummary"; export { paymentsTodayByClient } from "./src/pages/receivablesV21/collectionContactSummary"; export { WeeklyRentProgress } from "./src/pages/receivablesV21/WeeklyRentProgress"; export {renderToStaticMarkup} from "react-dom/server"; export {createElement} from "react";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", loader: { ".css": "empty" }, define: { "import.meta.env": "{}" } });
const mod = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const { currentRentWeek, weeklyRentByClient, paymentsTodayByClient } = mod.exports;
const { WeeklyRentProgress, renderToStaticMarkup, createElement } = mod.exports;
const today = "2026-12-03";
const row = { id: "c1", unitId: "A01", name: "Cliente diario", cedula: "ced-1", plan: "daily", hasActiveClient: true, operationalStatus: "activo", installmentsPaid: 20, rentAmount: 35 };
const client = { id: "c1", unitId: "A01", frequency: "daily", rentAmount: 35, installmentsPaid: 20, createdAt: "2025-01-01T12:00:00Z" };
const payment = (id, dateApplied, amountReceived, appliedToRent, extra = {}) => ({ id, clientId: "c1", clientUnit: "A01", clientName: row.name, dateApplied, amountReceived, appliedToRent, paymentMethod: "Efectivo", ...extra });
const payments = [
  payment("prior-sunday", "2026-11-29", 100, 100),
  payment("monday", "2026-11-30", 50, 35),
  payment("tuesday", "2026-12-01", 80, 60),
  payment("thursday", today, 20, 10),
  payment("monday", "2026-11-30", 50, 35), // duplicate delivery, not another receipt
  payment("future-friday", "2026-12-04", 100, 100),
  payment("future-sunday", "2026-12-06", 100, 100),
  payment("discount", today, 100, 100, { paymentMethod: "Descuento" }),
  payment("refund", today, -10, -10),
  payment("zero", today, 0, 10),
  payment("other-client", today, 100, 100, { clientId: "c2", clientName: "Otro ocupante", clientCedula: "ced-2" })
];
const summarize = (p = payments, c = client, r = row, date = today) => weeklyRentByClient([r], c ? [c] : [], p, date).get(r.id);
assert.deepEqual(currentRentWeek(today), { start: "2026-11-30", end: "2026-12-06" });
assert.deepEqual(currentRentWeek("2026-12-06"), currentRentWeek(today));
assert.deepEqual(currentRentWeek("2026-12-07"), { start: "2026-12-07", end: "2026-12-13" });
assert.deepEqual(currentRentWeek("2027-01-01"), { start: "2026-12-28", end: "2027-01-03" });
assert.deepEqual(currentRentWeek("2024-02-29"), { start: "2024-02-26", end: "2024-03-03" });
assert.deepEqual(summarize(), { start: "2026-11-30", end: "2026-12-06", asOf: today, paid: 105, received:150, otherChargesPaid:0, savingsPaid:0, target: 140, remaining: 35, paidInstallments: 3, partialPayment: 0, chargeDays: 4, dailyRent: 35, unclassifiedPayments: 0 });
assert.equal(paymentsTodayByClient([row], payments, today).get("c1").amount, 20);
console.log("PASS semana de lunes a domingo, cambio de mes/año y año bisiesto; suma solo renta aplicada, sin duplicados, futuros, descuentos u otros clientes; contador de hoy independiente.");

assert.equal(summarize([], { ...client, firstChargeDate: today }).target, 35);
assert.equal(summarize([], { ...client, chargeFirstSunday: true, installmentsPaid: 0 }).target, 140);
assert.equal(summarize([], { ...client, chargeFirstSunday: true, installmentsPaid: 0 }, row, "2026-12-06").target, 245);
assert.equal(summarize([], { ...client, chargeFirstSunday: true, installmentsPaid: 20 }, row, "2026-12-06").target, 210);
assert.equal(summarize([], { ...client, chargeFirstSunday: true, installmentsPaid: 20, firstSundayChargedAt: "2026-12-06" }, row, "2026-12-06").target, 245);
assert.equal(summarize([], { ...client, chargeFirstSunday: true, firstSundayChargedAt: "2026-11-29" }).target, 140);
assert.equal(summarize([], { ...client, firstChargeDate: "2026-12-07" }).target, 0);
assert.equal(summarize([payment("almost", today, 139.99, 139.99)]).remaining, .01);
assert.equal(summarize([payment("almost", today, 139.99, 139.99)]).paidInstallments, 3);
assert.equal(summarize([payment("almost", today, 139.99, 139.99)]).partialPayment, 34.99);
assert.equal(summarize([payment("all", today, 140, 140)]).remaining, 0);
assert.equal(summarize([payment("extra", today, 250, 250)]).paid, 250);
assert.equal(summarize([payment("extra", today, 250, 250)]).remaining, 0);
assert.equal(summarize([payment("legacy", today, 40, undefined)]).unclassifiedPayments, 1);
assert.equal(summarize([payment("legacy", today, 40, undefined)]).paid, 0);
const unknownMarkup = renderToStaticMarkup(createElement(WeeklyRentProgress, { summary: summarize([payment("legacy", today, 40, undefined)]), ready: true }));
assert.match(unknownMarkup, /Renta identificada/);
assert.match(unknownMarkup, /Renta por verificar/);
assert(!unknownMarkup.includes("0% de la meta"));
assert(!unknownMarkup.includes("<progress"));
const loadingMarkup = renderToStaticMarkup(createElement(WeeklyRentProgress, { summary: summarize(), ready: false }));
assert.match(loadingMarkup, /Verificando pagos/);
assert(!loadingMarkup.includes("$55.00"));
console.log("PASS letras exigibles hasta hoy, comienzo del cobro y primer domingo; centavos exactos y pagos sin desglose sin inventar cumplimiento.");

const wednesday = "2026-12-09";
const daily33 = (amount, date = wednesday, firstChargeDate) => summarize([payment("example", date, amount, amount)],
  { ...client, rentAmount: 33, firstChargeDate }, { ...row, rentAmount: 33 }, date);
const render = summary => renderToStaticMarkup(createElement(WeeklyRentProgress, { summary, ready: true }));
const example = daily33(66);
assert.equal(example.chargeDays, 3);
assert.equal(example.paidInstallments, 2);
assert.equal(example.target, 99);
assert.equal(example.remaining, 33);
assert.match(render(example), /2 de 3 letras pagadas/);
assert(!render(example).includes("%") && !render(example).includes("<progress"));
assert.match(render(example), /Exigible hasta hoy/);
assert.match(render(daily33(33, "2026-12-07")), /1 de 1 letra pagada/);
assert.match(render(daily33(0)), /0 de 3 letras pagadas/);
assert.match(render(daily33(80)), /2 de 3 letras pagadas/);
assert.match(render(daily33(80)), /Abono parcial: \$14.00/);
assert.match(render(daily33(132)), /3 de 3 letras pagadas/);
assert.match(render(daily33(132)), /1 letra adelantada/);
assert.equal(daily33(66, wednesday, "2026-12-08").chargeDays, 2);
assert.match(render(daily33(0, wednesday, "2026-12-10")), /Sin letras exigibles hasta hoy/);
assert.equal(daily33(0, "2026-12-13").chargeDays, 6);
const cents = summarize([payment("cents", wednesday, 66.65, 66.65)], { ...client, rentAmount: 33.33 }, { ...row, rentAmount: 33.33 }, wednesday);
assert.equal(cents.paidInstallments, 1);
assert.equal(cents.partialPayment, 33.32);
assert.match(render(summarize([], client, { ...row, rentAmount: 0 })), /Falta definir el monto de la letra/);
console.log("PASS miércoles, letra $33 y $66 pagados: 2 de 3 letras; lunes 1 de 1, abonos parciales, adelantos y tarifa decimal sin redondear letras incompletas.");

const split38 = summarize([payment("split-38", today, 38, 36, { otherChargesApplied: [{ label: "Compromiso", amount: 2 }], centavosAhorro: 0 })]);
assert.equal(split38.received, 38); assert.equal(split38.paid, 36); assert.equal(split38.otherChargesPaid, 2);
assert.match(render(split38), /Total recibido/); assert.match(render(split38), /Solo a renta/); assert.match(render(split38), /Otros cargos/);
const a04Receipt = summarize([payment("a04-recorded", today, 40.04, 38, { otherChargesApplied: [{ label: "Otros cargos", amount: 2 }], centavosAhorro: .04,
  otherChargesRetentionEvent: { mode: "automatic", appliedAmount: 2, baseAmount: 2, cycle: "daily" } })]);
assert.equal(a04Receipt.received, 40.04); assert.equal(a04Receipt.paid, 38); assert.equal(a04Receipt.otherChargesPaid, 2); assert.equal(a04Receipt.savingsPaid, .04);
assert.equal(summarize([payment("retention-snapshot", today, 38, 36, { otherChargesRetentionEvent: { appliedAmount: 2 } })]).otherChargesPaid, 2);
console.log("PASS $38 recibidos = $36 renta + $2 cargos; recibo A04 $40.04 = $38 renta + $2 cargos + $0.04 ahorro, sin descontar cargos dos veces.");

for (const plan of ["weekly", "biweekly", "monthly"]) assert.equal(summarize(payments, client, { ...row, plan }), undefined);
assert.equal(summarize(payments, client, { ...row, hasActiveClient: false }), undefined);
const fallback = payment("fallback", today, 35, 35, { clientId: "legacy-id", clientCedula: "ced-1" });
assert.equal(summarize([fallback]).paid, 35);
const rentalClient = { ...client, activeProvisionalRental: { id: "rental-1", status: "active", startDate: "2026-11-30", frequency: "daily" } };
const rental = payment("rental", today, 35, 35, { paymentContext: "provisional_rental", provisionalRentalId: "rental-1" });
assert.equal(summarize([rental, payment("regular", today, 100, 100)], rentalClient).target, 140);
assert.equal(summarize([], rentalClient, row, "2026-12-06").target, 245);
assert.equal(summarize([rental, payment("regular", today, 100, 100)], rentalClient).paid, 35);
assert.equal(summarize([rental]).paid, 0);
console.log("PASS solo planes diarios, coincidencia de identidad y alquiler provisional separado de la renta regular.");
