import assert from 'node:assert/strict';
import { extractFleetVehicleDataFromText } from '../src/pages/controlUnits/fleetVehicleDocumentParsing.ts';

const account = extractFleetVehicleDataFromText(`
  CONTRATO DE AFILIACION AL SISTEMA PANAPASS
  2. Datos de la cuenta
  Número de cuenta: 0001341709
  3. Información de vehículo
  Sticker 01391957 Placa EI6793
`);
assert.equal(account.panapass_number, '0001341709', 'Read the labeled account and preserve its leading zeros.');
assert.equal(extractFleetVehicleDataFromText('Numero de cuenta: 0001341709').panapass_number, undefined, 'An unrelated bank account must not become a Panapass number.');
assert.equal(extractFleetVehicleDataFromText('PANAPASS No: 0011335608').panapass_number, '0011335608', 'Preserve the previously supported format.');
assert.equal(extractFleetVehicleDataFromText('DATOS DE LA CUENTA\nNumero de cuenta: 123').panapass_number, undefined, 'Do not accept incomplete account numbers.');
assert.equal(extractFleetVehicleDataFromText('No. de Panapass: 1304217').panapass_number, '1304217', 'Accept a seven-digit number with an explicit Panapass label.');
assert.equal(extractFleetVehicleDataFromText('PANAPASS\nNúmero de cuenta: 001304217').panapass_number, '001304217', 'Preserve leading zeroes in a labeled account.');
assert.equal(extractFleetVehicleDataFromText('1304217').panapass_number, undefined, 'An unlabelled seven-digit number cannot be guessed as Panapass.');
assert.equal(extractFleetVehicleDataFromText('Número de cuenta: 1304217').panapass_number, undefined, 'A seven-digit account still needs Panapass context.');
assert.equal(extractFleetVehicleDataFromText('PANAPASS\nSticker 1333126\nCelular: 69316321').panapass_number, undefined, 'Sticker and telephone must not become the account.');
console.log('PASS Panapass account: document context, labeled number, leading zeros, legacy format and incomplete input.');
