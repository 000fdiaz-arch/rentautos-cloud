import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled = await build({ stdin: { contents: `export * from './src/pages/receivablesV21/managementDraftModel';export * from './src/pages/receivablesV21/receivablesDraftRecovery';export * from './src/pages/receivablesV21/operationalReview';`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'esm' });
const { draftOperations, recoverReceivablesRecords, operationalReviewProgress } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const before = { status: 'pending', comment: '', updatedAt: '2026-12-25T15:00:00Z', supportNote: 'Nota anterior',
  operationalReviewChecks: { unitId: 'A05', status: 'activo', whatsAppBalancesReviewed: true, gpsReviewed: false, billingGroupAbsent: false, updatedAt: '2026-12-25T15:00:00Z' } };
const pending = { ...before, updatedAt: '2026-12-26T15:00:00Z', supportNote: 'Nota pendiente',
  operationalReviewChecks: { ...before.operationalReviewChecks, updatedAt: '2026-12-26T15:00:00Z' } };
const units = new Map([['client', { unitId: 'A05', name: 'Cliente', status: 'activo' }]]);
for (const withNote of [false, true]) {
  const next = withNote ? pending : { ...pending, supportNote: before.supportNote };
  const restored = recoverReceivablesRecords({ client: before }, { client: draftOperations(before, next) }, units);
  assert.equal(restored.records.client.operationalReviewChecks.updatedAt, pending.operationalReviewChecks.updatedAt);
  assert.equal(operationalReviewProgress(restored.records.client, 'A05', 'activo', '2026-12-26').complete, true, 'A new review of the same already-true check survives reload');
  assert.equal(operationalReviewProgress(restored.records.client, 'A05', 'activo', '2026-12-27').complete, false, 'Reload never promotes a previous-day check to a new day');
  assert.equal(restored.records.client.supportNote, next.supportNote); assert.deepEqual(restored.changed, ['client']);
}
const newer = { ...before, operationalReviewChecks: { ...before.operationalReviewChecks, updatedAt: '2026-12-26T16:00:00Z' } };
const conflict = recoverReceivablesRecords({ client: newer }, { client: draftOperations(before, pending) }, units);
assert.equal(conflict.records.client.operationalReviewChecks.updatedAt, newer.operationalReviewChecks.updatedAt);
assert.ok(conflict.conflicts.some(conflict => conflict.operation.path.join('.') === 'operationalReviewChecks.updatedAt'), 'A newer confirmed review is preserved as a field conflict');
for (const value of ['invalid', null]) {
  const restored = recoverReceivablesRecords({ client: before }, { client: [{ path: ['operationalReviewChecks', 'updatedAt'], present: true, value, beforePresent: true, before: before.operationalReviewChecks.updatedAt }] }, units);
  assert.equal(restored.records.client.operationalReviewChecks.updatedAt, before.operationalReviewChecks.updatedAt);
  assert.deepEqual(restored.changed, []);
}
console.log('PASS reload review date: repeated daily check retained with/without note; original date retained; newer confirmed review protected; invalid dates ignored.');
