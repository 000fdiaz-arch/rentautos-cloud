const assert = require("node:assert/strict");
const vm = require("node:vm");
const esbuild = require("esbuild");

const closingsKey = "cobrapp.module2.cash_closings.v1";
const auditKey = "cobrapp.module2.cash_closing_audit.v1";
const runsKey = "cobrapp.module2.charge_runs.v1";
const dbKey = key => `mirror.v1:${key}`;
const backupKey = key => `mirror.legacy-backup.v1:${key}`;
const supabaseMock = `
  export const supabase = {
    rpc: async (_name, args) => globalThis.__rpcMissing
      ? { error: { code: "PGRST202" } }
      : { data: { version: 1, values: Object.fromEntries(args.p_keys.map(key => [key, globalThis.__cloud[key] ?? []])) } },
    from: table => ({
      select: () => ({ eq: () => ({ range: async (from, to) => ({ data: (globalThis.__tables[table] ?? []).slice(from, to + 1) }) }) }),
      delete: () => ({ eq: () => ({ in: async (_key, ids) => {
        globalThis.__cloudWrites.push({ table, deleted: ids });
        return {};
      } }) }),
      upsert: async rows => {
        if (globalThis.__failCloudWrites) throw new Error("cloud unavailable");
        globalThis.__cloudWrites.push({ table, rows }); return {};
      }
    })
  };
`;

async function bundle(indexedDbMock) {
  const result = await esbuild.build({
    stdin: {
      contents: `export * from './src/storage/mirrorStorage'; export * from './src/cloudMirror';
        export * from './src/pages/payments/paymentStorage';
        export { getOperationalReferenceDate } from './src/pages/clients/clientRules';
        export { parseLocalJson } from './src/app/appShellRules';`,
      resolveDir: process.cwd(), loader: "ts"
    },
    bundle: true, write: false, platform: "browser", format: "iife", globalName: "api",
    define: { "import.meta.env": "{}" },
    plugins: [{ name: "storage-test-adapters", setup(build) {
      build.onResolve({ filter: /(?:^|\/)lib\/supabase$/ }, () => ({ path: "supabase", namespace: "test" }));
      if (indexedDbMock) build.onResolve({ filter: /indexedDbStorage$/ }, () => ({ path: "indexeddb", namespace: "test" }));
      build.onLoad({ filter: /.*/, namespace: "test" }, args => ({ loader: "js", contents: args.path === "supabase" ? supabaseMock : `
        export const readIndexedDb = async key => globalThis.__db.get(key);
        export const readIndexedDbMany = async keys => keys.map(key => globalThis.__db.get(key));
        export const writeIndexedDb = async (key, value) => {
          if (globalThis.__failWrites) throw new Error("IndexedDB write failed");
          globalThis.__db.set(key, structuredClone(value));
        };
      ` }));
    } }]
  });
  return result.outputFiles[0].text;
}

function open(code, db = new Map(), local = new Map()) {
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    console, structuredClone, __db: db, __cloud: {}, __tables: {}, __cloudWrites: [],
    localStorage: {
      getItem: key => local.get(key) ?? null,
      setItem: () => { throw Object.assign(new Error("quota exceeded"), { name: "QuotaExceededError" }); },
      removeItem: key => local.delete(key)
    },
    setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id)
  });
  context.window = context;
  vm.runInContext(code, context);
  return context;
}

async function main() {
  const code = await bundle(true);
  const legacyClosing = [{ date: "2026-12-01", closedAt: "2026-12-01T23:00:00Z", extra: "preserve me" }];
  const legacyRun = [{ id: "run-1", closingDate: "2026-12-01", targetDate: "2026-12-02", chargedClients: 1,
    chargedTotal: 30, createdAt: "2026-12-01T23:00:00Z", status: "completed", lateFeeEntryIds: ["fee-1"],
    clientSnapshots: [{ clientId: "client-1", before: { balance: 30 }, after: { balance: 60 } }] }];
  const db = new Map();
  const local = new Map([[closingsKey, JSON.stringify(legacyClosing)], [runsKey, JSON.stringify(legacyRun)]]);
  const first = open(code, db, local);
  await first.api.initializeMirrorStorage();
  assert.equal(local.has(closingsKey), false, "Legacy quota is released after the transaction commits");
  assert.equal(db.get(backupKey(closingsKey)), JSON.stringify(legacyClosing), "The full legacy copy is archived");
  assert.equal(db.get(backupKey(runsKey)), JSON.stringify(legacyRun), "Reversible snapshots are archived intact");
  assert.equal(first.api.loadChargeRuns()[0].clientSnapshots[0].after.balance, 60);

  const big = "x".repeat(6 * 1024 * 1024);
  const cloudClosings = [{ date: "2026-12-03", closedAt: "2026-12-03T23:00:00Z", historicalPayload: big }];
  first.__cloud[closingsKey] = cloudClosings;
  first.__cloud[auditKey] = [{ id: "audit-1", date: "2026-12-03", action: "close", actor: "admin", reason: "cierre", createdAt: "2026-12-03T23:00:00Z" }];
  await first.api.initializeCloudMirror("owner-1", { hydrateKeys: [closingsKey, auditKey] });
  assert.equal(first.api.loadCashClosings()[0].historicalPayload.length, big.length);
  assert.equal(first.api.parseLocalJson(closingsKey, [])[0].date, "2026-12-03", "Backups read IndexedDB-backed data");
  assert.equal(first.api.getOperationalReferenceDate(new Date("2026-12-05T12:00:00Z")).getDate(), 4);
  assert.equal(first.__cloudWrites.length, 0, "Hydration and migration must not echo writes or deletes to cloud");
  assert.equal(db.get(backupKey(closingsKey)), JSON.stringify(legacyClosing), "Hydration cannot replace the legacy archive");

  const reloaded = open(code, db, local);
  await reloaded.api.initializeMirrorStorage();
  assert.equal(reloaded.api.loadCashClosings()[0].historicalPayload.length, big.length, "Reload retains large records");
  assert.equal(reloaded.api.loadCashClosingAudit()[0].id, "audit-1");
  assert.equal(reloaded.api.loadChargeRuns()[0].lateFeeEntryIds[0], "fee-1");

  const nextClosing = [{ date: "2026-12-04", closedAt: "2026-12-04T23:00:00Z" }];
  await first.api.saveCashClosings(nextClosing);
  await first.api.flushCloudMirror();
  const cloudWrite = first.__cloudWrites.find(write => write.rows);
  assert.equal(cloudWrite.rows[0].data.date, "2026-12-04", "Local changes still synchronize through the mirror");
  assert.equal(first.__cloudWrites.some(write => write.deleted?.length), false, "Freeing local quota cannot delete cloud records");

  first.__failWrites = true;
  await assert.rejects(first.api.saveCashClosings(legacyClosing), /IndexedDB write failed/);
  assert.equal(db.get(dbKey(closingsKey)), JSON.stringify(nextClosing), "A failed save leaves the durable copy intact");
  first.__failWrites = false;
  await first.api.flushCloudMirror();
  assert.equal(db.get(dbKey(closingsKey)), JSON.stringify(legacyClosing), "Flush retries the complete failed payload");

  await first.api.saveCashClosings(nextClosing);
  first.__failCloudWrites = true;
  await assert.rejects(first.api.flushCloudMirror(), /cloud unavailable/);
  first.__failCloudWrites = false;
  const writesBeforeRetry = first.__cloudWrites.length;
  await first.api.flushCloudMirror();
  assert.ok(first.__cloudWrites.length > writesBeforeRetry, "A failed cloud flush remains pending for retry");
  const writesBeforeInvalid = first.__cloudWrites.length;
  await first.api.writeStorageValue(closingsKey, "invalid-json");
  await assert.rejects(first.api.flushCloudMirror(), /lista valida/);
  assert.equal(first.__cloudWrites.length, writesBeforeInvalid, "Unreadable local data cannot delete cloud records");

  const failureLocal = new Map([[closingsKey, JSON.stringify(legacyClosing)]]);
  const failure = open(code, new Map(), failureLocal);
  failure.__failWrites = true;
  await assert.rejects(failure.api.initializeMirrorStorage(), /IndexedDB write failed/);
  assert.equal(failureLocal.get(closingsKey), JSON.stringify(legacyClosing), "Failed migration never removes the original");
  failure.__failWrites = false;
  await failure.api.initializeMirrorStorage();
  assert.equal(failure.api.loadCashClosings()[0].extra, "preserve me", "Migration is retryable");

  const fallback = open(code);
  fallback.__rpcMissing = true;
  fallback.__tables.cash_closings_cloud = Array.from({ length: 1005 }, (_, n) => ({ id: String(n), data: { date: `date-${n}`, closedAt: "now" } }));
  await fallback.api.initializeCloudMirror("owner-1", { hydrateKeys: [closingsKey] });
  assert.equal(fallback.api.loadCashClosings().length, 1005, "Paginated fallback retains all records under quota pressure");

  const concurrent = open(code);
  await concurrent.api.initializeMirrorStorage();
  await Promise.all([concurrent.api.writeStorageValue(closingsKey, "first"), concurrent.api.writeStorageValue(closingsKey, "latest")]);
  assert.equal(concurrent.__db.get(dbKey(closingsKey)), "latest", "Concurrent writes keep the latest payload");
  console.log("PASS mirror quota: migration/archive, >6 MiB bootstrap, reload, readers/backups, cloud sync without hydration deletes, failed-write recovery, paginated fallback and ordered saves.");
}

module.exports = { bundle, supabaseMock };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
