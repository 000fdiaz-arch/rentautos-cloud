import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/pages/receivablesV21/managementActivityData.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'contact-fixture', setup(b) {
    b.onResolve({ filter: /cloudData$/ }, () => ({ path: path.resolve('src/cloud/operationsCloudData.ts') }));
    b.onResolve({ filter: /cloudClient$/ }, () => ({ path: 'client', namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
      export const getCloudClient=()=>globalThis.contactClient;
      export const PAGE_SIZE=1000, dedupeLoad=(_key,load)=>load(), withCloudRetry=load=>load(), hasRowChanged=()=>true;
    ` }));
  } }]
});
const { saveProtectedContact } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const session = { owner: 'owner', portfolio: 'jose', session: 'device', generation: { all: 0, scope: 2 } };
const row = { user_id: 'owner', client_id: 'B01', contact_date: '2026-12-19', shift: 'morning', result: 'contacted', updated_at: '2026-12-19T14:00:00Z' };
const lost = () => new TypeError('Failed to fetch');
let writes, reads, responses, confirmed, readFailure;
function setup(next, stored = row, error = null) {
  writes = []; reads = []; responses = [...next]; confirmed = stored; readFailure = error;
  globalThis.contactClient = {
    rpc(name, args) {
      assert.equal(name, 'save_cxc_v21_contact_checked'); writes.push(structuredClone(args));
      return { async abortSignal() { const response = responses.shift(); if (response instanceof Error) throw response; return response; } };
    },
    from(table) {
      assert.equal(table, 'daily_contact_attempts_cloud'); const filter = {}; reads.push(filter);
      const chain = { select() { return chain; }, eq(key, value) { filter[key] = value; return chain; }, abortSignal() { return chain; },
        async maybeSingle() { return { data: confirmed, error: readFailure }; } };
      return chain;
    }
  };
}
const save = () => saveProtectedContact(session, 'B01', '2026-12-19', 'morning', 'contacted');

setup([lost()]);
assert.equal((await save()).clientId, 'B01');
assert.equal(writes.length, 1, 'A committed contact with a lost response is not written again');
assert.deepEqual(reads, [{ user_id: 'owner', client_id: 'B01', contact_date: '2026-12-19', shift: 'morning' }]);

for (const name of ['AbortError', 'TimeoutError']) {
  setup([new DOMException('The response was interrupted', name)]);
  assert.equal((await save()).clientId, 'B01', 'Browser exceptions with numeric codes also confirm a committed contact');
  assert.equal(writes.length, 1); assert.equal(reads.length, 1);
}

setup([lost(), { data: row, error: null }], { ...row, result: 'pending' });
assert.equal((await save()).result, 'contacted'); assert.equal(writes.length, 2);
assert.deepEqual(writes[0], writes[1], 'A transient retry retains the original scope, generation, client, date, shift and result');

setup([lost(), lost()], { ...row, result: 'pending' });
await assert.rejects(save(), /Failed to fetch/); assert.equal(writes.length, 2); assert.equal(reads.length, 2);

setup([lost(), lost()], null, { message: 'Read unavailable' });
await assert.rejects(save(), /Failed to fetch/);

for (const code of ['40001', '42501', '55000']) {
  setup([{ error: { code, message: 'Rejected protected write' } }]);
  await assert.rejects(save(), e => e.code === code);
  assert.equal(writes.length, 1); assert.equal(reads.length, 0, 'Rejected writes cannot be accepted through an unguarded confirmation');
}

setup([{ data: { ...row, client_id: 'B02' }, error: null }]);
assert.equal((await save()).clientId, 'B01', 'A mismatched receipt requires confirmation of the exact requested contact');

setup([{ data: row, error: null }]);
assert.equal((await save()).contactDate, '2026-12-19'); assert.equal(reads.length, 0);
const expected = { result: 'pending', updatedAt: '2026-12-19T13:00:00.123456Z' };
setup([{ data: row, error: null }]);
await saveProtectedContact(session, 'B01', '2026-12-19', 'morning', 'contacted', expected);
assert.deepEqual(writes[0].p_expected, expected, 'Expected server timestamps retain their full precision');
setup([{ error: { code: '40001', message: 'El check cambió en otra pestaña.' } }]);
await assert.rejects(save(), error => error.code === 'CXC_CONTACT_CONFLICT');
assert.equal(writes.length, 1);assert.equal(reads.length, 0, 'A conflicting check is never retried with a refreshed baseline');
console.log('PASS contact save data: real row parser, lost-response confirmation, bounded same-generation retry, exact contact matching and no reset/permission/session bypass. No real requests.');
