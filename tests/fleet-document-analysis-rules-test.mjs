import assert from 'node:assert/strict';
import { loadFleetTs } from './helpers/load-fleet-ts.mjs';
const { reconcileFleetReadings: reconcile, fleetVisionTargets: targets } = await loadFleetTs('src/pages/controlUnits/fleetDocumentAnalysisRules.ts');
const source = (fileIndex, data, method = 'ocr', extra = {}) => ({ fileIndex, fileName: `${fileIndex}.pdf`, pageNumber: 1, kind: 'revisado', method, data, ...extra });
let result = reconcile([source(0, { plate: 'AB1234', chassis_serial: 'ABC0DE29FG0123456' }), source(1, { plate: 'AB-1234', chassis_serial: 'ABC0DE29FG0123456' })]);
assert.equal(result.data.plate, 'AB1234'); assert.equal(result.issues.length, 0);
result = reconcile([source(0, { plate: 'AB1234', chassis_serial: 'ABC0DE29FG0123456' }), source(1, { plate: 'CD5678', chassis_serial: 'ABC0DE29FG0123457' })]);
assert.equal(result.data.plate, undefined); assert.equal(result.data.chassis_serial, undefined); assert.equal(result.issues.length, 2);
result = reconcile([source(0, { panapass_number: '001311916' }, 'vision', { kind: 'panapass' })]);
assert.equal(result.data.panapass_number, undefined); assert.equal(result.issues.length, 0, 'Panapass is manual, not a reading to review.');
for (const method of ['pdf', 'ocr', 'handwriting', 'vision']) {
  result = reconcile([source(0, { panapass_number: '001311916' }, method), source(1, { panapass_number: '001311916' }, method)]);
  assert.equal(result.data.panapass_number, undefined, method);
  assert.equal(result.issues.length, 0, method);
}
result = reconcile([source(0, { plate: 'AB1234' }, 'vision'), source(0, { plate: 'AB1234' }, 'vision', { pageNumber: 2 })]);
assert.equal(result.data.plate, undefined, 'Two pages of one document are not independent documents.');
result = reconcile([source(0, { plate: 'AB1234' }, 'vision'), source(1, { plate: 'AB1234' }, 'vision')]);
assert.equal(result.data.plate, 'AB1234'); assert.equal(result.issues.length, 0);
result = reconcile([source(0, { engine_serial: 'ENGINE12345' }, 'ocr', { confidence: { engine_serial: 40 } })]);
assert.equal(result.data.engine_serial, undefined); assert.equal(result.issues[0].reason, 'uncertain');
assert.equal(targets('seguro', { data: { brand_model: 'TOYOTA RUSH', year: '2023', plate: 'AB1234', engine_serial: 'ENGINE12345', chassis_serial: 'ABC0DE29FG0123456' }, issues: [] }).length, 0, 'No request for Panapass or transmission when that document does not supply it.');
assert.deepEqual(targets('panapass', { data: {}, issues: [] }), []);
assert.ok(!targets(null, { data: {}, issues: [] }).includes('panapass_number'), 'Unknown files must not request the manual number either.');
console.log('PASS cross-document rules: conflicts withheld, normalized identity matching, independent sources, weak readings and targeted AI requests.');
