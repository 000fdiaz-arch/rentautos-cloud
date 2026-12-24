import assert from 'node:assert/strict';
import { extractFleetVehicleDataFromText } from '../src/pages/controlUnits/fleetVehicleDocumentParsing.ts';

for (const text of ['TIPO DE TRANSMISION: AUTOMÁTICA', '|\n\n  AUTOMATICA\n\nr\n', 'AUTOMATGA']) {
  assert.equal(extractFleetVehicleDataFromText(text).transmission, 'Automático', text);
}
for (const text of ['TRANSMISION: MANUAL', 'TIPO DE TRANSMISION: MECANICA', 'MANUAL']) {
  assert.equal(extractFleetVehicleDataFromText(text).transmission, 'Manual', text);
}
for (const text of ['', 'TIPO DE TRANSMISION: ILEGIBLE', 'AUTORIDAD DEL TRANSITO', 'TRANSMISION: SIN CONFIRMAR']) {
  assert.equal(extractFleetVehicleDataFromText(text).transmission, undefined, text);
}
console.log('PASS transmission: automatic/manual, noisy OCR and no inferred value for unreadable content.');
