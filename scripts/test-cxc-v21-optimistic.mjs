import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
const names = [
  'optimistic-management-data', 'optimistic-management-db', 'optimistic-management-ui',
  'management-read-failure-preserves-checks', 'clear-trigger-investigation',
  'daily-start-db', 'daily-start-ui',
  'management-activity-data', 'contact-save-data', 'contact-save-recovery',
  'management-drafts-conflict', 'management-drafts-reopen', 'management-drafts-db',
  'automatic-draft-model', 'autosave-backup-reconnect', 'route-publication-fast',
  'autosave-reload-values', 'reload-pending-work', 'reload-pending-contact-notes',
  'route-publication-confirmation-db', 'clear-management-db', 'clear-portfolio-db'
];
const queue = names.map(name => `tests/receivables-v21-${name}.mjs`), results = [];
await Promise.all(Array.from({ length: 2 }, async () => {
  while (queue.length) {
    const file = queue.shift(), start = Date.now();
    const result = await new Promise(resolve => {
      const process = spawn(globalThis.process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      process.stdout.on('data', chunk => output += chunk);process.stderr.on('data', chunk => output += chunk);
      const timeout = setTimeout(() => process.kill(), 120000);
      process.on('error', error => { clearTimeout(timeout);resolve({ file, passed: false, output: String(error) }); });
      process.on('close', code => { clearTimeout(timeout);resolve({ file, passed: code === 0, output, ms: Date.now() - start }); });
    });
    results.push(result);console.log(`${result.passed ? 'PASS' : 'FAIL'} ${file}`);
    if (!result.passed) console.error(result.output.slice(-4000));
  }
}));
await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/cxc-optimistic-management-tests.json', JSON.stringify({
  date: new Date().toISOString(), scope: 'Optimistic multi-tab management, local SQL and browser fixtures; no remote writes',
  passed: results.every(result => result.passed), results
}, null, 2));
console.log(`${results.filter(result => result.passed).length}/${results.length} comprobaciones correctas.`);
if (!results.every(result => result.passed)) process.exitCode = 1;
