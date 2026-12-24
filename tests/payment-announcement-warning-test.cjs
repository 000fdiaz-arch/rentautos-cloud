const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const compiled = { exports: {} };
const code = buildSync({ entryPoints: ['src/paymentAnnouncementWarning.ts'], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
new Function('module', 'exports', code)(compiled, compiled.exports);
const { collectPaymentAnnouncements, buildAdditionalPaymentConfirmation } = compiled.exports;
const confirmed = { id: 'bank', status: 'confirmed', cash_amount: 0, bank_amount: 35.47,
  confirmed_cash_amount: 0, confirmed_bank_amount: 35.47,
  bank_confirmed_visually_at: '2026-12-15T16:04:29Z', bank_settled_payment_id: null };
const linked = { id: 'linked', clientId: 'b47', amount: 35.47, routeReportId: 'bank' };
assert.deepEqual(collectPaymentAnnouncements([confirmed], [linked]), [{ amount: 35.47, confirmedInBank: true }], 'one report plus its persisted notice count once');
assert.deepEqual(collectPaymentAnnouncements([{ ...confirmed, bank_settled_payment_id: 'receipt' }], [linked]), [], 'a settled report cannot reappear through its stale copy');
assert.deepEqual(collectPaymentAnnouncements([{ ...confirmed, status: 'cancelled' }], [linked]), [], 'a cancelled report cannot reappear through its stale copy');
const mixed = { ...confirmed, status: 'review', cash_amount: 20, confirmed_cash_amount: 15 };
assert.deepEqual(collectPaymentAnnouncements([mixed], []), [{ amount: 40.47, confirmedInBank: true }], 'a mixed report includes only outstanding cash and the unsettled bank announcement');
const pending = { ...confirmed, status: 'review', confirmed_bank_amount: 0, bank_confirmed_visually_at: null };
assert.deepEqual(collectPaymentAnnouncements([pending], []), [{ amount: 35.47, confirmedInBank: false }]);
assert.deepEqual(collectPaymentAnnouncements([], [{ id: 'manual', clientId: 'b47', amount: 10 }]), [{ amount: 10, confirmedInBank: false }]);
const warning = buildAdditionalPaymentConfirmation('B47', 35, collectPaymentAnnouncements([confirmed, { ...pending, id: 'other' }], []));
assert.match(warning, /B47 ya tiene 2 pagos anunciados/);
assert.match(warning, /\$35\.47 · Confirmado en banco/);
assert.match(warning, /\$35\.47 · Pendiente de confirmar/);
assert.match(warning, /otro pago de \$35\.00/);
console.log('OK: confirmed, pending, mixed, standalone, linked-copy deduplication, settled/cancelled exclusions and warning details.');
