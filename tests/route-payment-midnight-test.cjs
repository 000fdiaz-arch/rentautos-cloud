const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const mod = new Module('route-payment-midnight');
mod._compile(ts.transpileModule(fs.readFileSync('src/routeReviewRules.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText, 'route-payment-midnight.cjs');
const rules = mod.exports;
const route = { clientId: 'abdiel', unitId: 'D99', publishedAt: '2026-12-24T02:08:01Z',
  routeStartedAt: '2026-12-24T02:08:02Z', releaseAmount: 204 };
const receipt = { id: 'REC-55424', clientId: 'abdiel', clientUnit: 'D99', dateApplied: '2026-12-23',
  fundsReceivedDate: '2026-12-23', createdAt: '2026-12-24T04:16:52Z', amountReceived: 204.99,
  appliedToRent: 204, paymentMethod: 'ACH Express' };
function check(item, payments, reports, day, amount, work, review) {
  const index = rules.buildRouteReviewIndex(payments, reports);
  assert.equal(rules.routeRentAmountSincePublication(payments, item, day, index), amount);
  assert.equal(rules.getRouteWorkItems([item], payments, day, reports, index).length, work);
  assert.equal(rules.getActiveRouteReviewItems([item], payments, day, reports, index).length, review);
  assert.equal(rules.getRouteMenuAlertCounts([item], payments, day, reports).review,
    review + reports.filter(r => r.status === 'review').length);
}
for (const day of ['2026-12-23', '2026-12-24', '2026-12-30']) {
  check(route, [receipt], [], day, 204, 0, 0);
  assert.equal(rules.routeRentAmountSincePublication([receipt], route, day), 204);
}
// Reloading a publication and changing the calendar day must have the same result.
check(JSON.parse(JSON.stringify(route)), [JSON.parse(JSON.stringify(receipt))], [], '2026-12-24', 204, 0, 0);
check(route, [], [], '2026-12-24', 0, 1, 0); // Deleted payment no longer releases it.
check(route, [{ ...receipt, appliedToRent: 200 }], [], '2026-12-24', 200, 0, 1);
check(route, [{ ...receipt, amountReceived: 300, appliedToRent: 100 }], [], '2026-12-24', 100, 0, 1);
const first = { ...receipt, amountReceived: 100, appliedToRent: 100 };
const second = { ...receipt, id: 'second', dateApplied: '2026-12-24', createdAt: '2026-12-24T14:00:00Z', appliedToRent: 104 };
check(route, [first, second], [], '2026-12-23', 100, 0, 1);
check(route, [first, second], [], '2026-12-24', 204, 0, 0);
// A new publication cannot reuse money collected for the previous one.
const republished = { ...route, publishedAt: '2026-12-24T15:00:00Z', routeStartedAt: '2026-12-24T15:00:00Z' };
check(republished, [receipt, second], [], '2026-12-24', 0, 1, 0);
check({ ...republished, routeStartedAt: undefined }, [receipt, second], [], '2026-12-24', 0, 1, 0);
for (const patch of [{ clientId: 'other' }, { clientUnit: 'D98' }, { paymentMethod: 'Descuento' },
  { paymentContext: 'provisional_rental' }, { dateApplied: '2026-12-25' }, { createdAt: 'invalid' },
  { createdAt: undefined }, { createdAt: '2026-12-24T02:08:01Z' }]) {
  check(route, [{ ...receipt, ...patch }], [], '2026-12-24', 0, 1, 0);
}
const bank = { id: 'bank', client_id: route.clientId, published_at: route.publishedAt,
  status: 'confirmed', confirmed_bank_amount: 204, bank_confirmed_visually_at: '2026-12-24T04:00:00Z',
  confirmed_at: '2026-12-24T04:00:00Z' };
check(route, [], [bank], '2026-12-24', 204, 0, 0);
check(route, [receipt], [{ ...bank, bank_settled_payment_id: receipt.id }], '2026-12-24', 204, 0, 0);
check(route, [], [{ ...bank, status: 'cancelled' }], '2026-12-24', 0, 1, 0);
check(republished, [], [bank], '2026-12-24', 0, 1, 0);
// Decisions survive midnight, but a genuinely new receipt requires another decision.
const decided = { ...route, partialDecisionRentAmount: 100, partialDecisionAt: '2026-12-24T04:30:00Z' };
check(decided, [first], [], '2026-12-24', 100, 1, 0);
check(decided, [first, { ...second, appliedToRent: 20 }], [], '2026-12-24', 120, 0, 1);
const visualPartial = { ...bank, confirmed_bank_amount: 100.99 };
check(decided, [], [visualPartial], '2026-12-24', 100.99, 1, 0);
check(decided, [first], [{ ...visualPartial, bank_settled_payment_id: first.id }], '2026-12-24', 100, 1, 0);
check({ ...route, releaseAmount: 0 }, [receipt], [], '2026-12-24', 204, 1, 0);
console.log('PASS route midnight: D99, reload, cumulative installments, publication boundaries, net rent, bank settlement, decisions and deleted receipts.');
