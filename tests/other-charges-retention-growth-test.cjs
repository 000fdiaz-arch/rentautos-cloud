const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

// This number is a test workload, never an application limit. It can be raised
// from the command line without changing either the loader or this test.
const stressClients = Number(process.env.RENTAUTOS_RETENTION_STRESS_CLIENTS ?? 100003);
assert.ok(Number.isSafeInteger(stressClients) && stressClients >= 0);
let total = 0, requests = 0, growDuringRead = false;
const key = i => "client-" + String(i).padStart(12, "0");
const db = { from(table) {
  assert.equal(table, "other_charges_retention_checkpoints_cloud");
  let cursor = -1, pageSize;
  const query = {
    select() { return query; },
    eq(column, value) { assert.equal(column, "user_id"); assert.equal(value, "owner"); return query; },
    order(column, options) { assert.equal(column, "client_id"); assert.equal(options.ascending, true); return query; },
    limit(value) { pageSize = value; return query; },
    gt(column, value) { assert.equal(column, "client_id"); assert.match(value, /^client-\d{12}$/); cursor = Number(value.slice(7)); return query; },
    then(resolve, reject) {
      requests++;
      if (growDuringRead && requests === 3) total++;
      // Vary the API's cap between requests, always below or equal to its usual
      // maximum. A short page must not silently truncate the growing portfolio.
      const cap = Math.min(pageSize, [1000, 211, 777][(requests - 1) % 3]);
      const length = Math.min(cap, Math.max(0, total - cursor - 1));
      const data = Array.from({ length }, (_, offset) => {
        const i = cursor + offset + 1;
        return { client_id: key(i), payment_id: "payment-" + i, date_applied: "2026-12-22", payment_created_at: "2026-12-22T12:00:00Z" };
      });
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    }
  };
  return query;
} };
const compiled = ts.transpileModule(fs.readFileSync("src/cloud/paymentCloudData.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const moduleObject = { exports: {} };
vm.runInThisContext("(function(require,module,exports){" + compiled + "\n})")(
  name => name === "./cloudClient" ? { getCloudClient: () => db, PAGE_SIZE: 1000 } : {}, moduleObject, moduleObject.exports
);

(async () => {
  const results = [];
  for (const workload of [...new Set([0, 1, 1000, 1001, stressClients])]) {
    total = workload; requests = 0; growDuringRead = workload >= 2000;
    const started = performance.now();
    const loaded = await moduleObject.exports.loadCloudOtherChargesRetentionCheckpoints("owner");
    assert.equal(Object.keys(loaded).length, total);
    for (let i = 0; i < total; i++) assert.equal(loaded[key(i)]?.paymentId, "payment-" + i, "No client may be skipped or duplicated");
    assert.ok(requests > 0);
    results.push({ initialClients: workload, loaded: total, requests, ms: Math.round(performance.now() - started) });
  }
  console.log(JSON.stringify({ passed: true, synthetic: true, noFixedTotalLimit: true, variablePageCaps: true, growthDuringRead: true, results }));
})().catch(error => { console.error(error); process.exitCode = 1; });
