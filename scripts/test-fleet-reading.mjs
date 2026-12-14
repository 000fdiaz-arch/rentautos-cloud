import { spawnSync } from 'node:child_process';
const ui = process.argv.includes('--ui');
const tests = ui ? ['tests/fleet-document-performance-ui-test.cjs','tests/fleet-document-image-ocr-ui-test.cjs','tests/fleet-document-multipage-vision-ui-test.cjs','tests/fleet-document-content-reader-ui-test.cjs','tests/fleet-existing-batch-documents-ui-test.cjs','tests/fleet-stored-documents-ui-test.cjs','tests/fleet-pending-data-modal-ui-test.cjs','tests/fleet-panapass-handwriting-ui-test.cjs'] : [
  'tests/fleet-document-analysis-rules-test.mjs','tests/fleet-document-vision-handler-test.mjs','tests/fleet-document-vision-quota-db-test.mjs',
  'tests/fleet-document-focused-fields-test.mjs','tests/fleet-document-content-classification-test.mjs',
  'tests/fleet-document-chassis-parsing-test.mjs','tests/fleet-document-transmission-parsing-test.mjs','tests/fleet-document-account-parsing-test.mjs','tests/fleet-handwritten-digit-model-test.mjs'
];
for (const test of tests) {
  const result = spawnSync(process.execPath, [test], { stdio: 'inherit', windowsHide: true, env: { ...process.env, ...(ui ? { FLEET_TEST_URL: process.env.FLEET_TEST_URL || 'http://127.0.0.1:5282' } : {}) } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`${tests.length} fleet reading ${ui ? 'browser' : 'rule/service'} suites passed.`);
