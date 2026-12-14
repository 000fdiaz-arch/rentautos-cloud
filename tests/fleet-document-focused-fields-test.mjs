import assert from 'node:assert/strict';
import { resolveFocusedFleetField as resolve, extractFleetVehicleDataFromText as extract } from '../src/pages/controlUnits/fleetVehicleDocumentParsing.ts';

const read = (text, confidence = 90) => ({ text, confidence });
const vin = 'ABC0DE29FG0123456';
const motor = 'H4AB0123A450';
for (const label of ['NUMERO DE MOTOR', 'No. Motor', 'Motor']) {
  assert.equal(extract(`${label}: ${motor} Chasis: ${vin}`).engine_serial, motor, 'Stop at the next label; keep A, 4 and 0 unchanged.');
}
assert.equal(resolve('engine_serial', [read(`MOTOR: ${motor}`), read(`NUMERO DE MOTOR: ${motor}`)]), motor);
assert.equal(resolve('engine_serial', [read(`MOTOR: ${motor}`), read(`MOTOR: HAAB0123A450`)]), undefined, 'Do not choose between A and 4 by confidence alone.');
assert.equal(resolve('engine_serial', [read(`MOTOR: ${motor}`), read(`MOTOR: ${motor}`, 74)]), undefined);
assert.equal(extract('MARCA MOTOR: GASOLINA').engine_serial, undefined);
assert.equal(extract('NUMERO DE MOTOR: H4AB 0123A450\nCOLOR: BLANCO').engine_serial, motor, 'Retain support for spaced serials.');
assert.equal(resolve('chassis_serial', [read(`NUMERO DE CHASIS: ${vin}`), read('VIN: ABCODE29FG0123456')]), vin);
assert.equal(resolve('transmission', [read('AUTOMATICA |'), read('AUTOMÁTICA | |')]), 'Automático');
assert.equal(resolve('transmission', [read('MANUAL'), read('MECANICA')]), 'Manual');
assert.equal(resolve('chassis_serial', [read('VIN: ABC0DE29FG0123456'), read('VIN: ABC0DE29FG0123457')]), undefined, 'Conflicting identifiers require review.');
assert.equal(resolve('transmission', [read('MANUAL'), read('AUTOMATICA')]), undefined);
assert.equal(resolve('chassis_serial', [read(`NUMERO DE MOTOR: ${vin}`), read(`NUMERO DE MOTOR: ${vin}`)]), undefined, 'A motor field cannot supply the chassis.');
assert.equal(resolve('chassis_serial', [read(vin), read(vin)]), undefined, 'A chassis must still have an explicit label in the focused line.');
assert.equal(resolve('transmission', [read('AUTORIDAD DEL TRANSITO'), read('AUTORIDAD DEL TRANSITO')]), undefined);
assert.equal(resolve('transmission', [read('AUTOMATICA')]), undefined, 'One reading cannot confirm a missing field.');
for (const confidence of [0, 74, NaN, Infinity]) {
  assert.equal(resolve('transmission', [read('AUTOMATICA'), read('AUTOMATICA', confidence)]), undefined, String(confidence));
}
assert.equal(resolve('transmission', []), undefined);
console.log('PASS focused fields: two confident agreeing reads, labeled chassis, automatic/manual; reject conflicts, weak reads and unrelated text.');
