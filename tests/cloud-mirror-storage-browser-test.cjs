const assert = require("node:assert/strict");
const http = require("node:http");
const { chromium } = require("playwright");
const { bundle } = require("./cloud-mirror-storage-quota-test.cjs");

async function main() {
  const script = await bundle(false);
  const server = http.createServer((request, response) => {
    response.setHeader("Content-Type", request.url === "/bundle.js" ? "text/javascript" : "text/html");
    response.end(request.url === "/bundle.js" ? script : `<!doctype html><meta charset="utf-8">
      <script>window.__cloud={};window.__tables={};window.__cloudWrites=[];</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base);
    const first = await page.evaluate(async () => {
      const key = "cobrapp.module2.cash_closings.v1";
      const legacy = JSON.stringify([{ date: "2026-12-01", closedAt: "2026-12-01T23:00:00Z", notes: "a".repeat(2 * 1024 * 1024) }]);
      localStorage.setItem(key, legacy);
      let quotaReached = false;
      for (let n = 0; n < 100; n++) {
        try { localStorage.setItem(`unrelated-${n}`, "x".repeat(64 * 1024)); }
        catch (error) { quotaReached = error.name === "QuotaExceededError"; break; }
      }
      if (!quotaReached) throw new Error("The browser quota was not exercised");
      await api.initializeMirrorStorage();
      const archived = await new Promise((resolve, reject) => {
        const request = indexedDB.open("cobrapp-storage", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("kv");
          const read = tx.objectStore("kv").get(`mirror.legacy-backup.v1:${key}`);
          read.onsuccess = () => resolve(read.result === legacy);
          tx.oncomplete = () => db.close();
        };
      });
      const notes = "z".repeat(6 * 1024 * 1024);
      __cloud[key] = [{ date: "2026-12-03", closedAt: "2026-12-03T23:00:00Z", notes }];
      __cloud["cobrapp.module2.cash_closing_audit.v1"] = [];
      __cloud["cobrapp.module2.pending_bank.v1"] = [{ folio: "test", amountReceived: 10 }];
      __cloud["cobrapp.payments.seq.v1"] = { seq: 51 };
      await api.initializeCloudMirror("owner-1", { hydrateKeys: Object.keys(__cloud) });
      return { quotaReached, archived, remainingLegacy: localStorage.getItem(key),
        notesLength: api.loadCashClosings()[0].notes.length,
        backupLength: api.parseLocalJson(key, [])[0].notes.length, cloudWrites: __cloudWrites.length,
        seq: localStorage.getItem("cobrapp.payments.seq.v1") };
    });
    assert.equal(first.quotaReached, true);
    assert.equal(first.archived, true);
    assert.equal(first.remainingLegacy, null);
    assert.equal(first.notesLength, 6 * 1024 * 1024);
    assert.equal(first.backupLength, first.notesLength);
    assert.equal(first.cloudWrites, 0);
    assert.equal(first.seq, "51");
    await page.reload();
    const reloaded = await page.evaluate(async () => {
      const open = indexedDB.open;
      let opens = 0;
      indexedDB.open = function (...args) { opens++; return open.apply(this, args); };
      try {
        await api.initializeMirrorStorage();
        return { date: api.loadCashClosings()[0].date, length: api.loadCashClosings()[0].notes.length, opens };
      } finally {
        indexedDB.open = open;
      }
    });
    assert.equal(reloaded.date, "2026-12-03");
    assert.equal(reloaded.length, first.notesLength);
    assert.equal(reloaded.opens, 1, "Startup reads all mirrored groups through one IndexedDB connection");
    assert.deepEqual(errors, []);
    console.log("PASS real Chromium: actual localStorage quota, migration with intact legacy archive, >6 MiB cloud snapshot in real IndexedDB, backups, markers/scalars and reload without cloud writes or browser errors.");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
