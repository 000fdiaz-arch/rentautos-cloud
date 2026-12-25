const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, "utf8").replaceAll("import.meta.env", "({})"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: filename }
).outputText, filename);

const rules = require("../src/pages/payments/paymentRules.ts");
let rows = [], cap = 1000, failAfter, requests = [];
const db = { from(table) {
  assert.equal(table, "other_charges_retention_checkpoints_cloud");
  const filters = [];
  let after, limit = Infinity, single = false;
  const q = {
    select() { return q; }, eq(key, value) { filters.push([key, value]); return q; },
    order(key, options) { assert.equal(key, "client_id"); assert.equal(options.ascending, true); return q; },
    limit(value) { limit = value; return q; }, gt(key, value) { assert.equal(key, "client_id"); after = value; return q; },
    maybeSingle() { single = true; return q; },
    then(resolve, reject) {
      requests.push({ after, single, filters });
      if (failAfter !== undefined && requests.length > failAfter) return Promise.resolve({ data: null, error: new Error("page failed") }).then(resolve, reject);
      const data = rows.filter(r => filters.every(([key, value]) => r[key] === value) && (!after || r.client_id > after))
        .sort((a, b) => a.client_id.localeCompare(b.client_id)).slice(0, Math.min(cap, limit));
      return Promise.resolve({ data: single ? data[0] ?? null : data, error: null }).then(resolve, reject);
    }
  };
  return q;
} };
const moduleObject = { exports: {} };
const filename = path.resolve(__dirname, "../src/cloud/paymentCloudData.ts");
const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
vm.runInThisContext("(function(require,module,exports){" + compiled + "\n})")(
  name => name === "./cloudClient" ? { getCloudClient: () => db, PAGE_SIZE: 1000 } : {}, moduleObject, moduleObject.exports
);
const cloud = moduleObject.exports;

(async () => {
  const makeRow = (i, user_id = "owner") => ({ user_id, client_id: "client-" + String(i).padStart(4, "0"),
    payment_id: "prior-" + i, date_applied: "2026-12-22", payment_created_at: "2026-12-22T12:00:00Z",
    retention_event: { mode: "automatic", cycle: "daily", baseAmount: 3, cyclesElapsed: 2, calculatedAmount: 6, appliedAmount: 6 } });
  rows = Array.from({ length: 2012 }, (_, i) => makeRow(i));
  rows.push(makeRow(3000, "other-owner"));
  for (const pageCap of [1000, 437]) {
    cap = pageCap; requests = [];
    const result = await cloud.loadCloudOtherChargesRetentionCheckpoints("owner");
    assert.equal(Object.keys(result).length, 2012, "Must load clients beyond the API's first page");
    assert.equal(result["client-2011"].paymentId, "prior-2011");
    assert.equal(result["client-3000"], undefined, "Owner scope must apply on every page");
    assert.ok(requests.length > 2);
    assert.ok(requests.slice(1).every(r => r.after), "Pages must use a stable key cursor");
  }
  requests = []; failAfter = 1;
  await assert.rejects(cloud.loadCloudOtherChargesRetentionCheckpoints("owner"), /page failed/, "Never return a partial map as ready");
  failAfter = undefined; requests = [];
  const cp = await cloud.loadCloudOtherChargesRetentionCheckpoint("owner", "client-2011");
  assert.equal(cp.paymentId, "prior-2011");
  assert.equal(requests.length, 1);
  rows.find(r => r.client_id === "client-2011").payment_id = "fresh-prior";
  assert.equal((await cloud.loadCloudOtherChargesRetentionCheckpoint("owner", "client-2011")).paymentId, "fresh-prior");
  assert.equal(await cloud.loadCloudOtherChargesRetentionCheckpoint("owner", "missing"), undefined);

  const client = { id: "client-2011", unitId: "D76", rentAmount: 35, frequency: "daily", balance: 159,
    savings: 10.64, advanceBalance: 0, installmentsPaid: 34, installmentsRemaining: 1061,
    otherCharges: [{ id: "claim", label: "Siniestro", amount: 369, createdAt: "2026-12-05" }] };
  const config = { [client.id]: { amount: 3, cycle: "daily" } };
  const allocation = rules.computeManualPaymentAllocation(client, 38, {}, config, [], "2026-12-25", false, undefined, cp);
  assert.equal(allocation.totalOtherCharges, 9);
  assert.equal(allocation.appliedToRent, 29);
  assert.equal(allocation.balanceAfter, 130);
  assert.equal(allocation.installmentsTotalInPayment, 1);
  assert.equal(allocation.otherChargesRetentionEvent.checkpointPaymentId, "prior-2011");
  const noPrior = rules.computeManualPaymentAllocation(client, 38, {}, config, [], "2026-12-25");
  assert.equal(noPrior.totalOtherCharges, 38, "Reproduce the incomplete-history failure");
  assert.equal(noPrior.otherChargesRetentionEvent.checkpointPaymentId, null, "The server can distinguish an omitted checkpoint");
  const payment = { id: cp.paymentId, clientId: client.id, dateApplied: cp.dateApplied, createdAt: cp.createdAt, otherChargesRetentionEvent: cp.retentionEvent };
  assert.equal(rules.computeManualPaymentAllocation(client, 38, {}, config, [payment], "2026-12-25").otherChargesRetentionEvent.checkpointPaymentId, cp.paymentId);
  const storage = require("../src/storage/coreStorage.ts");
  const stored = { id: "receipt", clientId: client.id, clientName: "Cliente", clientUnit: "D76", receiptNumber: "TEST", dateApplied: "2026-12-25", createdAt: "2026-12-25T12:00:00Z",
    paymentMethod: "Efectivo", amountReceived: 38, appliedToRent: 29, centavosAhorro: 0, balanceBefore: 159, balanceAfter: 130, savingsBefore: 0, savingsAfter: 0,
    installmentsDeducted: 1, installmentsPaidAfter: 35, installmentsRemainingAfter: 1060, rentAmount: 35, frequency: "daily", otherChargesRetentionEvent: allocation.otherChargesRetentionEvent };
  global.localStorage = { getItem: key => key === "cobrapp.module2.payments.v1" ? JSON.stringify([stored]) : null };
  assert.equal(storage.loadPayments()[0]?.otherChargesRetentionEvent.checkpointPaymentId, cp.paymentId, "Local normalization must preserve the reference");
  const errors = require("../src/pages/payments/paymentPersistenceErrors.ts");
  assert.match(errors.getPaymentSaveErrorMessage({ message: "OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED" }), /Actualiza la pantalla/);
  console.log("OK: complete paginated checkpoints, lower API caps, failed pages, fresh per-client reads and D76 $9/$29 regression.");
})().catch(error => { console.error(error); process.exitCode = 1; });
