import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const compiled = await build({ stdin: { contents: `
  export { buildClient, hasContractTermsChanged } from './src/pages/clients/clientRules';
  export { initialForm } from './src/pages/clients/clientConstants';
  export { loadClients, loadPayments } from './src/storage/coreStorage';
  export { buildManualPaymentTransaction } from './src/pages/payments/manualPaymentWorkflow';
  export { clientTenureProfile } from './src/pages/receivablesV21/receivablesPriority';`, resolveDir: process.cwd() },
  bundle: true, write: false, format: "cjs", platform: "node", define: { "import.meta.env": "{}" } });
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { buildClient, initialForm, hasContractTermsChanged, buildManualPaymentTransaction, clientTenureProfile, loadClients, loadPayments } = module.exports;
const client = { id: "a25", unitId: "A25", name: "Cliente A25", frequency: "weekly", weeklyChargeDay: "monday", rentAmount: 50,
  balance: 600, installmentsAgreed: 20, installmentsIssued: 20, installmentsPaid: 8, installmentsRemaining: 12,
  advanceBalance: 0, savings: 0, otherCharges: [], status: "activo", createdAt: "2026-08-17T12:00:00Z", firstChargeDate: "2026-08-17", lastChargeDate: "2026-12-28" };
const form = { ...initialForm, unitId: "A25", name: client.name, frequency: client.frequency, rentAmount: "50", initialBalance: "600",
  weeklyChargeDay: "monday", firstChargeDate: client.firstChargeDate, installmentsAgreed: "20", installmentsIssued: "20", installmentsPaid: "8", installmentsRemaining: "12", installmentConcept: "parts" };
const parts = buildClient(form, client, { canManageInstallmentConcept: true });
assert.equal(parts.installmentConcept, "parts");
assert.equal(parts.balance, client.balance);
assert.equal(parts.installmentsRemaining, client.installmentsRemaining);
assert.equal(hasContractTermsChanged(client, form), false);
const withRelatedData = { ...client, fines: [{ id: "existing-fine", amount: 25 }], tickets: [{ id: "existing-ticket", amount: 15 }],
  activeProvisionalRental: { id: "existing-rental" }, provisionalRentalHistory: [{ id: "returned-rental" }], monthlyChargeDay: 15 };
const changedConceptOnly = buildClient(form, withRelatedData, { canManageInstallmentConcept: true });
for (const field of ["fines", "tickets", "activeProvisionalRental", "provisionalRentalHistory"]) assert.deepEqual(changedConceptOnly[field], withRelatedData[field], field + " must survive a concept edit");
assert.equal(changedConceptOnly.monthlyChargeDay, undefined, "Only the selected schedule is retained");
assert.equal(buildClient(form, client).installmentConcept, undefined, "Default callers cannot mark parts");
assert.equal(buildClient({ ...form, installmentConcept: "rent" }, parts).installmentConcept, "parts", "Default callers cannot unmark parts");
assert.equal(buildClient({ ...form, installmentConcept: "rent" }, parts, { canManageInstallmentConcept: true }).installmentConcept, "rent");
assert.equal(clientTenureProfile(parts, new Date("2026-12-29T12:00:00Z")).level, "old");

const transaction = buildManualPaymentTransaction({ clients: [parts], payments: [], selectedClient: parts,
  form: { clientId: "a25", dateApplied: "2026-12-29", paymentMethod: "Efectivo", cashDeliveryStatus: "delivered", reference: "", amountReceived: "50" },
  manualOtherChargesInput: {}, retentionByClient: {}, operationalDateKey: "2026-12-29", overrideForcedOtherCharges: false, receiptNumber: "TEST", currentActor: "Editor" });
assert.equal(transaction.payment.installmentConcept, "parts");
assert.equal(transaction.updatedClients[0].installmentConcept, "parts");
assert.equal(transaction.payment.balanceAfter, 550);
assert.equal(transaction.payment.installmentsRemainingAfter, 11);
const values = new Map([
  ["cobrapp.module1.clients.v1", JSON.stringify([parts])],
  ["cobrapp.module2.payments.v1", JSON.stringify([transaction.payment])]
]);
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
assert.equal(loadClients()[0].installmentConcept, "parts", "Client read preserves the flag");
assert.equal(loadPayments()[0].installmentConcept, "parts", "Receipt read preserves its snapshot");
console.log("PASS concept permission defaults, administrator edits, balances/contract preserved, old-client classification, real payment snapshot, client/receipt storage round-trip.");
