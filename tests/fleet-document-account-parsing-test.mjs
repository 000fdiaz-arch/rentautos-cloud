import assert from 'node:assert/strict';
import { extractFleetVehicleDataFromText } from '../src/pages/controlUnits/fleetVehicleDocumentParsing.ts';
import { missingFleetDocumentPatch, FLEET_DOCUMENT_DATA_COLUMNS } from '../src/pages/controlUnits/fleetDocumentDataRules.ts';

const account = extractFleetVehicleDataFromText(`
  CONTRATO DE AFILIACION AL SISTEMA PANAPASS
  2. Datos de la cuenta
  Número de cuenta: 0001341709
  3. Información de vehículo
  Sticker 01391957 Placa EI6793
`);
assert.equal(account.panapass_number, undefined, 'A labeled account is still entered manually.');
assert.equal(extractFleetVehicleDataFromText('Numero de cuenta: 0001341709').panapass_number, undefined, 'An unrelated bank account must not become a Panapass number.');
assert.equal(extractFleetVehicleDataFromText('PANAPASS No: 0011335608').panapass_number, undefined);
assert.equal(extractFleetVehicleDataFromText('DATOS DE LA CUENTA\nNumero de cuenta: 123').panapass_number, undefined, 'Do not accept incomplete account numbers.');
assert.equal(extractFleetVehicleDataFromText('No. de Panapass: 1304217').panapass_number, undefined);
assert.equal(extractFleetVehicleDataFromText('PANAPASS\nNúmero de cuenta: 001304217').panapass_number, undefined);
assert.equal(extractFleetVehicleDataFromText('1304217').panapass_number, undefined, 'An unlabelled seven-digit number cannot be guessed as Panapass.');
assert.equal(extractFleetVehicleDataFromText('Número de cuenta: 1304217').panapass_number, undefined, 'A seven-digit account still needs Panapass context.');
assert.equal(extractFleetVehicleDataFromText('PANAPASS\nSticker 1333126\nCelular: 69316321').panapass_number, undefined, 'Sticker and telephone must not become the account.');
assert.ok(!Object.hasOwn(FLEET_DOCUMENT_DATA_COLUMNS, 'panapass_number'));
const incoming = { panapass_number: '001311916', year: '2024' };
assert.deepEqual(missingFleetDocumentPatch({}, incoming), { model_year: 2024 }, 'Legacy reader results cannot write a blank manual account.');
assert.deepEqual(missingFleetDocumentPatch({panapass_number:'001304217'}, incoming), { model_year: 2024 }, 'Retain a manually saved account.');
console.log('PASS manual Panapass: no extraction from labeled/plain numbers; automatic saves ignore accounts and retain manual values.');
