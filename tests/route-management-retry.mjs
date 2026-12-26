import assert from 'node:assert/strict';
import { build } from 'esbuild';
const output = await build({ stdin: { contents: "export * from './src/pages/receivablesV21/routeManagementRetry';", resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node' });
const { createRouteManagementRetries } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
const originalTimeout = globalThis.setTimeout, originalClear = globalThis.clearTimeout, timers = new Map(); let sequence = 0;
globalThis.setTimeout = (fn, delay) => { const id = ++sequence; timers.set(id, { fn, delay }); return id; };
globalThis.clearTimeout = id => { timers.delete(id); };
const target = { owner: 'owner', epoch: 1, revisions: [['B01', '2026-12-26T15:00:00Z']] }, calls = [];
try {
  let current = true; const queue = createRouteManagementRetries(value => { if (!current) return false; calls.push(value); return true; });
  queue.failed(target, { code: '08006', message: 'Connection interrupted' });
  queue.failed(target, { code: '08006' }); assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 1000);
  queue.resume(); assert.deepEqual(calls, [target]); assert.equal(timers.size, 0);
  queue.failed(target, { code: '08006' }); queue.confirmed(target); queue.resume();
  assert.equal(calls.length, 1); assert.equal(timers.size, 0);
  queue.failed(target, { code: '42501', message: 'Connection unavailable' });
  assert.equal(timers.size, 0, 'Permission errors cannot be retried as network failures');
  queue.failed(target, { code: '08006' }); current = false; queue.resume();
  assert.equal(calls.length, 1, 'An obsolete owner, reset or revision is rejected by the current-work guard');
  queue.failed(target, { code: '08006' }); queue.clear(); queue.resume();
  assert.equal(timers.size, 0); assert.equal(calls.length, 1);
  console.log('PASS atomic route retry queue: reconnect, deduplicated scheduling, success cleanup, obsolete revision cancellation, permanent-error exclusion and unmount cleanup');
} finally { globalThis.setTimeout = originalTimeout; globalThis.clearTimeout = originalClear; }
