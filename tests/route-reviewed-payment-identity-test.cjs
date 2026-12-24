const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const compiled = ts.transpileModule(fs.readFileSync('src/routeReviewRules.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText;
const mod = new Module('route-reviewed-payment-identity');
mod._compile(compiled, 'route-reviewed-payment-identity.cjs');
const rules = mod.exports;
const day = '2026-12-21';
const item = { clientId: 'd19', unitId: 'D19', publishedAt: '2026-12-21T16:34:24Z',
  routeStartedAt: '2026-12-21T16:34:24Z', releaseAmount: 84,
  partialDecisionRentAmount: 35, partialDecisionAt: '2026-12-21T17:26:01Z' };
const report = { id: 'bank-d19', client_id: 'd19', published_at: item.publishedAt,
  status: 'confirmed', cash_amount: 0, bank_amount: 35.19, confirmed_bank_amount: 35.19,
  bank_confirmed_visually_at: '2026-12-21T17:22:48Z', confirmed_at: '2026-12-21T17:22:48Z' };
function check(route, payments, reports, expected) {
  const index = rules.buildRouteReviewIndex(payments, reports);
  assert.equal(rules.hasAcknowledgedPartialRouteDecision(payments, route, day, index), expected);
  assert.equal(rules.hasPendingPartialRouteDecision(payments, route, day, index), !expected);
  assert.equal(rules.getActiveRouteReviewItems([route], payments, day, reports, index).length, expected ? 0 : 1);
  assert.equal(rules.getRouteWorkItems([route], payments, day, reports, index).length, expected ? 1 : 0);
  assert.equal(rules.getRouteMenuAlertCounts([route], payments, day, reports).review, expected ? 0 : 1);
}
check(item, [], [report], true);
assert.equal(rules.routeRentAmountForDay([], item, day, rules.buildRouteReviewIndex([], [report])), 35.19,
  'Acknowledging the decision must not rewrite payment amounts');
check({ ...item, partialDecisionAt: undefined }, [], [report], false);
check({ ...item, partialDecisionAt: 'invalid' }, [], [report], false);
check({ ...item, partialDecisionAt: '2026-12-20T17:26:01Z' }, [], [report], false);
check(item, [], [{ ...report, bank_confirmed_visually_at: '2026-12-21T17:30:00Z' }], false);
const payment = { id: 'new', clientId: 'd19', dateApplied: day, amountReceived: 10,
  appliedToRent: 10, createdAt: '2026-12-21T17:30:00Z' };
check(item, [payment], [report], false);
check(item, [{ ...payment, createdAt: undefined }], [report], false);
check(item, [], [report, { ...report, id: 'new-report', confirmed_bank_amount: 10,
  bank_confirmed_visually_at: '2026-12-21T17:30:00Z' }], false);
// Settlement creates a receipt later, but it represents the already reviewed bank report.
const settled = { ...report, bank_settled_payment_id: 'settled-receipt' };
const receipt = { ...payment, id: 'settled-receipt', appliedToRent: 34, amountReceived: 35.19 };
check(item, [receipt], [settled], true);
check(item, [receipt, payment], [settled], false);
// Legacy decisions without a timestamp still use their exact rental amount.
check({ ...item, partialDecisionAt: undefined, partialDecisionRentAmount: 35.19 }, [], [report], true);
// A decision from another publication cannot acknowledge this route.
check({ ...item, routeStartedAt: '2026-12-21T17:28:00Z' }, [],
  [{ ...report, bank_confirmed_visually_at: '2026-12-21T17:29:00Z' }], false);
console.log('PASS reviewed route payment: D19, reload/badge/work parity, new receipts/reports, missing dates, settlement and legacy decisions.');
