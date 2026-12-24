const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, '.tmp', 'tests');
fs.mkdirSync(directory, { recursive: true });
const output = path.join(directory, 'remaining-installments-billing.cjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/billing'; export * from './src/cashClosingRules'; export { computeManualPaymentAllocation } from './src/pages/payments/paymentRules';`, resolveDir: root },
  bundle: true, platform: 'node', format: 'cjs', outfile: output
});
const { applyAutomaticCharges, applyPendingCashClosingCharges, findNextChargeDay, getCashClosingPendingChargesError, computeManualPaymentAllocation, resolveInstallmentIssuance } = require(output);
const client = {
  id: 'a06', unitId: 'A06', name: 'PRUEBA A06', status: 'activo', frequency: 'daily',
  rentAmount: 31, balance: 60, advanceBalance: 0, savings: 6.72, otherCharges: [],
  installmentsAgreed: 732, installmentsPaid: 675, installmentsRemaining: 57,
  installmentsIssued: 732, chargeFirstSunday: false,
  firstChargeDate: '2026-07-05', lastChargeDate: '2026-12-02', createdAt: '2026-07-05T12:00:00Z'
};
const date = day => new Date(2026, 11, day, 12);
const initial = structuredClone(client);
const recovered = applyAutomaticCharges([client], date(9)).clients[0];
assert.equal(recovered.balance, 246, 'Six omitted weekdays add $186 despite a historical counter at the old limit');
assert.equal(recovered.installmentsRemaining, 57);
assert.equal(recovered.installmentsPaid, 675);
assert.equal(recovered.installmentsIssued, 738, 'Historical issuance records charges without limiting eligibility');
assert.equal(recovered.savings, 6.72);
assert.deepEqual(client, initial, 'Projection must not mutate the input');
assert.deepEqual(applyAutomaticCharges([recovered], date(9)).clients[0], recovered, 'Repeating a day never duplicates rent');
const tomorrow = applyAutomaticCharges([recovered], date(10)).clients[0];
assert.equal(tomorrow.balance, 277);
assert.equal(tomorrow.installmentsRemaining, 57);
assert.equal(findNextChargeDay(recovered, date(9)).getDate(), 10);
assert.equal(resolveInstallmentIssuance(tomorrow).needsReview, false, 'Crossing the historical total is valid under the remaining-installments rule');

const longUnpaid = applyAutomaticCharges([{ ...client, installmentsRemaining: 1 }], new Date(2027, 2, 1, 12)).clients[0];
assert.ok(longUnpaid.balance > client.balance + client.rentAmount, 'Accrual does not consume the remaining installment or cap unpaid days');
assert.equal(longUnpaid.installmentsRemaining, 1);
for (const overrides of [{ installmentsRemaining: 0 }, { installmentsRemaining: -1 }, { status: 'taller' }, { status: 'custodia' }, { status: 'chapisteria' }, { status: 'archivado' }, { archivedAt: '2026-12-01' }]) {
  const next = applyAutomaticCharges([{ ...client, ...overrides }], date(9)).clients[0];
  assert.equal(next.balance, 60, JSON.stringify(overrides));
}
assert.equal(findNextChargeDay({ ...client, installmentsRemaining: 0 }, date(9)), null);
const sunday = new Date(2026, 11, 6, 12);
for (const paid of [7, 8]) {
  const next = applyAutomaticCharges([{ ...client, lastChargeDate: '2026-12-05', chargeFirstSunday: true, installmentsPaid: paid }], sunday).clients[0];
  assert.equal(next.balance, paid === 7 ? 91 : 60, 'The existing first-Sunday rule stays in force');
}
assert.equal(findNextChargeDay({ ...recovered, installmentsRemaining: 2, installmentsIssued: 9999 }, date(9)).getDate(), 10, 'Editing remaining installments works regardless of the issuance history');
const prepaid = applyAutomaticCharges([{ ...client, balance: 0, advanceBalance: 62 }], date(4)).clients[0];
assert.equal(prepaid.balance, 0);
assert.equal(prepaid.advanceBalance, 0);
assert.equal(prepaid.installmentsRemaining, 57, 'Consuming an already recorded advance does not decrement remaining installments again');

for (const plan of [
  { frequency: 'weekly', weeklyChargeDay: 'wednesday' },
  { frequency: 'biweekly' },
  { frequency: 'monthly', monthlyChargeDay: 9 }
]) {
  const next = applyAutomaticCharges([{ ...client, ...plan, lastChargeDate: '2026-12-01' }], date(plan.frequency === 'biweekly' ? 15 : 9)).clients[0];
  assert.ok(next.balance > client.balance, plan.frequency);
  assert.equal(next.installmentsRemaining, 57);
}
const pending = { ...recovered, lastChargeDate: '2026-12-08' };
assert.match(getCashClosingPendingChargesError([pending], '2026-12-09'), /A06/);
const closing = applyPendingCashClosingCharges([pending], '2026-12-09');
assert.equal(closing.chargedTotal, 31);
assert.equal(closing.clients[0].installmentsRemaining, 57);
assert.equal(applyPendingCashClosingCharges(closing.clients, '2026-12-09').chargedTotal, 0);

const allocation = computeManualPaymentAllocation(recovered, 31.06, {}, {}, [], '2026-12-09');
assert.equal(allocation.balanceAfter, 215);
assert.equal(allocation.installmentsTotalInPayment, 1);
const afterPayment = { ...recovered, balance: allocation.balanceAfter, installmentsPaid: recovered.installmentsPaid + 1, installmentsRemaining: recovered.installmentsRemaining - 1 };
assert.equal(afterPayment.installmentsRemaining, 56, 'Only the payment reduces remaining installments');
assert.equal(applyAutomaticCharges([afterPayment], date(10)).clients[0].installmentsRemaining, 56);
console.log('OK remaining installments: A06 recovery, daily and periodic accrual, payments, advances, states, zero remaining, and idempotence.');
