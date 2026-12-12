const assert = require("node:assert/strict");
const path = require("node:path");
const { buildSync } = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const compiled = { exports: {} };
const output = buildSync({
  stdin: {
    contents: `export * from './src/billing';
      export * from './src/cashClosingRules';
      export * from './src/pages/payments/manualPaymentWorkflow';
      export * from './src/components/paymentReceiptRules';
      export { ReceiptCardContent } from './src/components/PaymentReceipt';`,
    resolveDir: path.resolve(__dirname, "..")
  },
  bundle: true, packages: "external", platform: "node", format: "cjs", write: false
}).outputFiles[0].text;
new Function("require", "module", "exports", output)(require, compiled, compiled.exports);
const rules = compiled.exports;
const date = day => new Date(2026, 11, day, 12);

// Reproduce REC-52776 without real customer identifiers or database access.
const client = {
  id: "sunday-advance-client", unitId: "D49", name: "CLIENTE DE PRUEBA",
  frequency: "daily", rentAmount: 33, chargeFirstSunday: true,
  installmentsPaid: 0, installmentsRemaining: 1034, installmentsAgreed: 1034,
  installmentsIssued: 1, balance: 0, advanceBalance: 0, savings: 0,
  firstChargeDate: "2026-12-12", lastChargeDate: "2026-12-11",
  createdAt: "2026-12-12T17:29:15.000Z", status: "activo",
  otherCharges: [
    { id: "half-saturday", label: "MEDIA CUENTA SABADO", amount: 17, createdAt: "2026-12-12" },
    { id: "deposit", label: "ENGANCHE", amount: 200, createdAt: "2026-12-12" }
  ]
};
const before = structuredClone(client);
const transaction = rules.buildManualPaymentTransaction({
  clients: [client], selectedClient: client, payments: [],
  form: { paymentMethod: "Efectivo", cashDeliveryStatus: "delivered", amountReceived: "250", reference: "" },
  manualOtherChargesInput: { "id:half-saturday": "17", "id:deposit": "200" },
  retentionByClient: {}, overrideForcedOtherCharges: true,
  operationalDateKey: "2026-12-12", receiptNumber: "REC-TEST", currentActor: "operador"
});
const payment = transaction.payment;
const prepaid = transaction.updatedClients[0];
const storedPayment = structuredClone(payment);
assert.deepEqual(client, before, "Registering a payment must not mutate the input account");
assert.equal(payment.amountReceived, 250);
assert.equal(payment.advanceApplied, 33);
assert.equal(payment.advanceBalanceAfter, 33);
assert.equal(payment.firstSundayChargedAt, "2026-12-13");
assert.equal(payment.installmentsPaidAfter, 1);
assert.deepEqual(payment.otherChargesApplied.map(({ label, amount }) => ({ label, amount })), [
  { label: "MEDIA CUENTA SABADO", amount: 17 }, { label: "ENGANCHE", amount: 200 }
]);
assert.deepEqual(rules.buildCoveredPaymentRows(payment), [
  { dateLabel: "Domingo 13 de diciembre", status: "complete" }
]);
assert.equal(rules.toDateKey(rules.findNextPaymentDateForReceipt(payment)), "2026-12-14");
assert.equal(rules.toDateKey(rules.resolveFutureAdvanceReceiptState(payment).targetDate), "2026-12-14");

for (const format of ["history", "standard"]) {
  const text = renderToStaticMarkup(React.createElement(rules.ReceiptCardContent, { payment, format }))
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.ok(text.includes("$250.00"), format);
  assert.ok(!text.includes("Martes 15 de diciembre"), format);
  if (format === "history") {
    for (const expected of ["Cuota futura · Domingo 13 de diciembre", "Próxima fecha de pago Lunes 14 de diciembre", "MEDIA CUENTA SABADO", "ENGANCHE", "$33.00", "$17.00", "$200.00"]) {
      assert.ok(text.includes(expected), `Missing ${expected}`);
    }
  } else {
    assert.ok(!text.includes("por definir"), "The standard receipt must also resolve its advance target");
  }
}
assert.deepEqual(payment, storedPayment, "Rendering must preserve the saved receipt snapshot");

// The advance is consumed on its reserved Sunday, once, in either charge path.
// The real account also needs its first FULL charge moved past the separately
// paid half-Saturday. That data correction is prepared, not written to production.
const scheduledPrepaid = rules.applyAutomaticCharges([
  { ...prepaid, firstChargeDate: "2026-12-13" }
], date(12)).clients[0];
assert.equal(scheduledPrepaid.lastChargeDate, "2026-12-12");
assert.equal(scheduledPrepaid.balance, 0);
assert.equal(scheduledPrepaid.advanceBalance, 33, "The half-Saturday must not consume Sunday's advance");
assert.equal(rules.isChargeDay(prepaid, date(13)), true);
assert.equal(rules.isChargeDay(prepaid, date(20)), false);
for (const apply of [
  c => rules.applyAutomaticCharges([c], date(13)).clients[0],
  c => rules.applyPendingCashClosingCharges([c], "2026-12-13").clients[0]
]) {
  const sunday = apply(scheduledPrepaid);
  assert.equal(sunday.balance, 0);
  assert.equal(sunday.advanceBalance, 0);
  assert.equal(sunday.firstSundayChargedAt, "2026-12-13");
  assert.equal(sunday.lastChargeDate, "2026-12-13");
  assert.equal(sunday.installmentsPaid, 1);
  assert.equal(sunday.installmentsRemaining, 1033);
  assert.equal(sunday.installmentsIssued, scheduledPrepaid.installmentsIssued + 1);
  assert.deepEqual(apply(sunday), sunday, "Reprocessing Sunday must not duplicate the charge");
  assert.equal(rules.isChargeDay(sunday, date(13)), false);
  const nextSunday = rules.applyAutomaticCharges([sunday], date(20)).clients[0];
  assert.equal(nextSunday.balance, 6 * 33, "Only Monday through Saturday accrue after the first Sunday");
  assert.equal(nextSunday.firstSundayChargedAt, "2026-12-13");
}
assert.equal(rules.getCashClosingPendingChargesError([prepaid], "2026-12-13")?.includes("D49"), true);

// Partial, accumulated and multiple-week advances keep the same Sunday schedule.
const partial = { ...payment, amountReceived: 227, advanceApplied: 10, advanceBalanceAfter: 10,
  installmentsFromAdvance: 0, installmentsTotalInPayment: 0, installmentsPaidAfter: 0, installmentsRemainingAfter: 1034 };
const partialState = rules.resolveFutureAdvanceReceiptState(partial);
assert.equal(rules.toDateKey(partialState.targetDate), "2026-12-13");
assert.equal(partialState.accumulated, 10);
assert.equal(partialState.remaining, 23);
assert.deepEqual(rules.buildCoveredPaymentRows(partial), [
  { dateLabel: "Domingo 13 de diciembre", status: "partial", amount: 10 }
]);
assert.equal(rules.toDateKey(rules.findNextPaymentDateForReceipt({ ...payment, advanceApplied: 23 })), "2026-12-14");
assert.equal(rules.toDateKey(rules.findNextPaymentDateForReceipt({
  ...payment, advanceApplied: 8 * 33, advanceBalanceAfter: 8 * 33,
  installmentsFromAdvance: 8, installmentsPaidAfter: 8
})), "2026-12-22", "A reserved Sunday remains valid when its advance raises the paid count above seven");
assert.equal(rules.toDateKey(rules.findNextChargeDay({ ...prepaid, firstSundayChargedAt: undefined, advanceBalance: 7 * 33 }, date(12))), "2026-12-21",
  "Skipping an advance-covered first Sunday must not include the following Sunday");

// Existing historical Sunday and paid-installment exclusions remain in force.
for (const overrides of [
  { firstSundayChargedAt: "2026-12-06" },
  { chargeFirstSunday: false },
  { firstSundayChargedAt: undefined, installmentsPaidAfter: 8 }
]) {
  const historical = { ...payment, ...overrides };
  assert.equal(rules.buildCoveredPaymentRows(historical)[0].dateLabel, "Lunes 14 de diciembre");
  assert.equal(rules.toDateKey(rules.findNextPaymentDateForReceipt(historical)), "2026-12-15");
}
assert.equal(rules.findNextPaymentDateForReceipt({ ...payment, installmentsRemainingAfter: 0 }), null);
for (const paid of [7, 8]) {
  const unreserved = { ...scheduledPrepaid, firstSundayChargedAt: undefined, advanceBalance: 0, installmentsPaid: paid };
  assert.equal(rules.isChargeDay(unreserved, date(13)), paid === 7);
  const charged = rules.applyAutomaticCharges([unreserved], date(13)).clients[0];
  assert.equal(charged.balance, paid === 7 ? 33 : 0, "The original paid-installment lock still applies without a reserved Sunday");
}
const spanningTwoSundays = rules.applyAutomaticCharges([{ ...scheduledPrepaid, firstSundayChargedAt: undefined, advanceBalance: 0 }], date(20)).clients[0];
assert.equal(spanningTwoSundays.balance, 7 * 33, "A single accrual run must charge exactly one Sunday plus six weekdays");
assert.equal(spanningTwoSundays.firstSundayChargedAt, "2026-12-13");
console.log("OK first-Sunday advance: $250 allocation, both receipts, partial and accumulated advances, Sunday consumption, next Monday, idempotence and historical exclusions.");
