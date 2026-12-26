import assert from 'node:assert/strict';
import { build } from 'esbuild';
const built = await build({ stdin: { contents: `export * from './src/pages/receivablesV21/automaticDraftRecovery';export * from './src/pages/receivablesV21/managementDraftModel';`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'esm' });
const { hasAutomaticDraftWork, rememberDraftForReload, reloadDraftSnapshot, consumeReloadSnapshot, writeLocalDraft } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const storage = () => { const values = new Map(); return { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }; };
globalThis.localStorage = storage(); globalThis.sessionStorage = storage();
const make = (actor, suffix, updatedAt, field = 'supportNote', value = '') => ({ owner: 'owner', actor, portfolio: actor,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-' + suffix.padStart(12, '0'), sequence: 1, done: false, updatedAt,
  data: { version: 1, generation: { all: 0, scope: 0 }, sources: [], sections: { workspace: { pending: true,
    value: { changes: { A01: [{ path: [field], beforePresent: true, before: 'Antes', present: true, value }] }, contacts: [], navigation: { rowId: 'A01' }, forms: {} } } } } });
const mine = make('ambar', '1', '2026-12-26T15:00:00Z'), anotherTab = make('ambar', '2', '2026-12-26T15:05:00Z', 'supportNote', 'Otro borrador');
assert.equal(hasAutomaticDraftWork(mine), true, 'Deleting a note is also pending work');
assert.equal(hasAutomaticDraftWork(make('jose', '3', '2026-12-26T15:00:00Z', 'operationalReviewChecks', { whatsAppBalancesReviewed: false })), true, 'Unchecked intent is not lost');
const route = make('jose', '4', '2026-12-26T15:00:00Z', 'routeReleaseAmount', 200);
assert.equal(hasAutomaticDraftWork(route), false, 'Route-only drafts still require review');
writeLocalDraft(mine); writeLocalDraft(anotherTab); rememberDraftForReload(mine);
assert.equal(reloadDraftSnapshot(mine).id, mine.id, 'The tab pointer wins over another tab’s newer draft');
consumeReloadSnapshot(mine); rememberDraftForReload(anotherTab);
assert.equal(reloadDraftSnapshot(mine), null, 'Later work in the same document cannot trigger delayed automatic replay');
assert.equal(reloadDraftSnapshot({ owner: 'owner', actor: 'jose', portfolio: 'jose' }), null, 'Other collectors cannot restore these drafts');
const finished = make('yomira', '5', '2026-12-26T15:00:00Z'); finished.done = true;
rememberDraftForReload({ ...finished, done: false }); rememberDraftForReload(finished);
assert.equal(reloadDraftSnapshot(finished), null, 'Confirmed completion clears the automatic pointer');
const legacy = make('legacy', '6', '2026-12-26T15:00:00Z'); writeLocalDraft(legacy);
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { getEntriesByType: () => [{ type: 'reload' }] } });
assert.equal(reloadDraftSnapshot(legacy).id, legacy.id, 'A real reload can recover pending copies written by an older version');
console.log('PASS automatic draft model: exact tab, once per document, user isolation, completed work, legacy reload, cleared checks and empty notes, route review');
