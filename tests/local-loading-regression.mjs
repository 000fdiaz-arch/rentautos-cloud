import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

// Real React/App lifecycle, synthetic auth and intercepted cloud reads only.
const testPort = Number(process.env.RENTAUTOS_LOADING_TEST_PORT ?? 4196);
const productionMode = process.env.RENTAUTOS_LOADING_PRODUCTION === "1";
const base = `http://127.0.0.1:${testPort}`;
const userId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const profile = { role: "admin", is_active: true, data_owner_user_id: ownerId, permissions: null };
const fleet = [{ fleet_id: "fleet-one", unit_id: "A01", brand_model: "Auto de prueba", operational_status: "libre", user_id: ownerId }];
const startupClients = [{ id: "startup-client", data: {
  id: "startup-client", unitId: "A01", name: "Cliente de prueba", status: "activo",
  balance: 30, rentAmount: 10, frequency: "weekly", installmentsAgreed: 80,
  installmentsRemaining: 77, installmentsPaid: 3, installmentsIssued: 9,
  otherCharges: [], advanceBalance: 0, savings: 0, createdAt: "2026-11-01T12:00:00Z"
} }];
const snapshotMappings = JSON.parse(readFileSync("tests/fixtures/cloud-mirror-snapshot-map.json", "utf8"));
const server = spawn(process.execPath, ["--input-type=module", "-e", `
  import { build, createServer, preview } from 'vite';
  let server;
  if (${productionMode}) {
    const outDir = 'tmp/route-loading-production-test';
    await build({ logLevel: 'error', build: { outDir, emptyOutDir: false } });
    server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: ${testPort}, strictPort: true } });
  } else {
    server = await createServer({ cacheDir: 'node_modules/.vite-local-loading-regression-${testPort}', server: { host: '127.0.0.1', port: ${testPort}, strictPort: true } });
    await server.listen();
  }
  server.printUrls();
`], {
  stdio: "pipe", windowsHide: true,
  env: { ...process.env, VITE_SUPABASE_URL: "https://local-loading-tests.invalid", VITE_SUPABASE_ANON_KEY: "synthetic-public-key",
    VITE_PERSISTENCE_MODE: "SUPABASE_ONLY", VITE_RENTAUTOS_TEST_BYPASS_AUTH: "0", VITE_RENTAUTOS_TEST_LEGACY_LOCAL_STORAGE: "0" }
});
let browser;
let output = "";
server.stdout.on("data", chunk => { output += chunk; });
server.stderr.on("data", chunk => { output += chunk; });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

async function createCase(options = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const state = { profileReads: 0, operationalReads: [], mirrorSnapshots: [], fleetReads: [], retiredReads: 0, coreReads: 0, mirrorReads: 0, detailReads: 0, auditReads: [], auditSaves: [], bankRuleSaves: [], signingReads: 0, badgeReads: [], modules: new Set(), writes: [], errors: [], ...options };
  page.on("pageerror", error => state.errors.push(error.message));
  await page.addInitScript(({ userId }) => {
    localStorage.setItem("sb-local-loading-tests-auth-token", JSON.stringify({
      access_token: "synthetic-access-token", refresh_token: "synthetic-refresh-token", token_type: "bearer",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: userId, email: "admin@example.test", user_metadata: {}, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" }
    }));
  }, { userId });
  await page.routeWebSocket("**", ws => ws.close());
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base) { state.modules.add(url.pathname); return route.continue(); }
    if (url.hostname !== "local-loading-tests.invalid") return route.abort();
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.endsWith("/user_profiles")) state.operationalReads.push(url.pathname);
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) && !/\/rpc\/(get_|read_|load_|list_|count_|resolve_|has_|can_)/.test(url.pathname)) state.writes.push(url.pathname);
    if (url.pathname.endsWith("/rpc/read_initial_payments_snapshot")) {
      const args = request.postDataJSON();
      (state.paymentSnapshots ??= []).push(args);
      if (!state.initialPayments) return route.fulfill({ status: 404, json: { code: "PGRST202" } });
      if (state.paymentsValidationGate) await state.paymentsValidationGate.promise;
      if (state.paymentsError) return route.fulfill({ status: 403, json: { code: "42501", message: "payments unavailable" } });
      const payload = JSON.stringify(state.initialPayments);
      const fingerprint = createHash("sha256").update(payload).digest("hex");
      const unchanged = args.p_fingerprint === fingerprint;
      return route.fulfill({ json: { version: 1, owner: ownerId, through_date: args.p_through_date, limit: args.p_limit, recent_count: state.initialPayments.recent.length, pending_count: state.initialPayments.pending.length, fingerprint, not_modified: unchanged, payload: unchanged ? null : payload } });
    }
    if (url.pathname.endsWith("/rpc/read_control_units_snapshot")) {
      (state.fleetSnapshots ??= []).push(request.postDataJSON());
      if (!state.batchedFleet) return route.fulfill({ status: 404, json: { code: "PGRST202" } });
      if (state.activeGate) await state.activeGate.promise;
      return route.fulfill({ json: { version: 1, owner: ownerId, rows: [{ ...fleet[0], key_coded: true, catalog_daily_rate: 25, catalog_photo_path: `${ownerId}/fleet-photo.jpg` }] } });
    }
    if (url.pathname.endsWith("/rpc/read_clients_snapshot_if_changed")) {
      const args = request.postDataJSON();
      (state.clientSnapshots ??= []).push(args);
      if (state.clientValidationGate) await state.clientValidationGate.promise;
      if (!state.clientSnapshotRows) return route.fulfill({ status: 404, json: { code: "PGRST202" } });
      const payload = JSON.stringify(state.clientSnapshotRows);
      const fingerprint = createHash("sha256").update(payload).digest("hex");
      const unchanged = args.p_fingerprint === fingerprint;
      return route.fulfill({ json: { version: 1, owner: ownerId, fingerprint, count: state.clientSnapshotRows.length, not_modified: unchanged, payload: unchanged ? null : payload } });
    }
    if (url.pathname.endsWith("/rpc/read_cloud_mirror_snapshot")) {
      const args = request.postDataJSON();
      state.mirrorSnapshots.push(args);
      if (state.reconciliationGate && args.p_keys.includes("cobrapp.module2.pending_bank.v1")) await state.reconciliationGate.promise;
      if (state.bankSettingsGate && args.p_keys.includes("cobrapp.settings.bank_rules.v1")) await state.bankSettingsGate.promise;
      if (!state.batchedMirror) return route.fulfill({ status: 404, json: { code: "PGRST202", message: "Snapshot function is not installed" } });
      if (state.snapshotForbidden) return route.fulfill({ status: 403, json: { code: "42501", message: "Snapshot access denied" } });
      const values = Object.fromEntries(args.p_keys.map(key => {
        const mapping = snapshotMappings.find(m => m.key === key);
        if (!mapping) throw new Error(`Unknown snapshot key: ${key}`);
        if (mapping.table === "bank_rules_cloud") return [key, state.bankRules ?? []];
        if (mapping.table === "pending_bank_items_cloud") return [key, Array.from({ length: state.pendingBankCount ?? 0 }, (_, i) => ({ id: `pending-${i}`, amount: i + 1 }))];
        if (mapping.table === "late_fee_settings_cloud") return [key, state.lateFeeSettings ? { user_id: ownerId, data: state.lateFeeSettings } : null];
        if (mapping.table === "other_charges_retention_cloud") return [key, state.retentionSettings ? { user_id: ownerId, data: state.retentionSettings } : null];
        return [key, mapping.array ? [] : null];
      }));
      if (state.snapshotIncomplete) delete values[args.p_keys.at(-1)];
      return route.fulfill({ json: { version: 1, values } });
    }
    if (url.pathname.endsWith("/user_profiles")) {
      state.profileReads++;
      if (state.profileGate) await state.profileGate.promise;
      if (state.profileError) return route.fulfill({ status: 403, json: { code: "42501", message: "profile unavailable" } });
      if (state.transientProfile && state.profileReads === 1) return route.fulfill({ status: 503, json: { code: "08006", message: "network timeout" } });
      return route.fulfill({ json: state.missingProfile ? null : profile });
    }
    if (/\/(collision_cases_cloud|insurance_claims_cloud|pending_incidents_cloud)$/.test(url.pathname)) {
      state.badgeReads.push(url.pathname);
      return route.fulfill({ json: [] });
    }
    if (url.pathname.endsWith("/clients_cloud")) {
      state.coreReads++;
      if (state.coreGate) await state.coreGate.promise;
      return route.fulfill({ json: state.clientRows ?? [] });
    }
    if (url.pathname.endsWith("/active_route_items_cloud")) {
      state.routeReads = (state.routeReads ?? 0) + 1;
      if (state.routeGate) await state.routeGate.promise;
      if (state.routeError) return route.fulfill({ status: 503, json: { message: "Route unavailable" } });
      return route.fulfill({ json: (state.routeItems ?? []).map(item => ({ client_id: item.clientId, data: item })) });
    }
    if (url.pathname.endsWith("/route_payment_reports")) {
      state.routeReportReads = (state.routeReportReads ?? 0) + 1;
      if (state.routeReportsGate) await state.routeReportsGate.promise;
      return route.fulfill({ json: state.routeReports ?? [] });
    }
    if (url.pathname.endsWith("/route_capture_events") || url.pathname.endsWith("/route_runs")) {
      if (state.routeAncillaryGate) await state.routeAncillaryGate.promise;
      return route.fulfill({ json: [] });
    }
    if (url.pathname.endsWith("/pending_bank_items_cloud")) {
      state.mirrorReads++;
      if (state.mirrorGate) await state.mirrorGate.promise;
      return route.fulfill({ json: [] });
    }
    if (url.pathname.endsWith("/bank_rules_cloud")) {
      if (request.method() === "POST") {
        state.bankRuleSaves.push(request.postDataJSON());
        return route.fulfill({ status: 201, json: [] });
      }
      return route.fulfill({ json: (state.bankRules ?? []).map(rule => ({ user_id: ownerId, id: rule.id, data: rule })) });
    }
    if (url.pathname.endsWith("/late_fee_settings_cloud")) return route.fulfill({ json: state.lateFeeSettings ? { data: state.lateFeeSettings } : null });
    if (url.pathname.endsWith("/other_charges_retention_cloud")) return route.fulfill({ json: state.retentionSettings ? { data: state.retentionSettings } : null });
    if (url.pathname.endsWith("/storage/v1/object/sign/fleet-catalog-photos")) {
      state.signingReads++;
      return route.fulfill({ json: [] });
    }
    if (url.pathname.endsWith("/manual_assignment_audit_cloud")) {
      if (request.method() === "POST") {
        state.auditSaves.push(request.postDataJSON());
        return route.fulfill({ status: 201, json: [] });
      }
      state.auditReads.push({ after: url.searchParams.get("id"), owner: url.searchParams.get("user_id") });
      if (state.auditGate) await state.auditGate.promise;
      if (state.auditError) return route.fulfill({ status: 403, json: { code: "42501", message: "audit unavailable" } });
      const after = (url.searchParams.get("id") ?? "gt.").slice(3);
      const audit = Array.from({ length: state.auditCount ?? 0 }, (_, i) => ({
        id: String(i).padStart(5, "0"), data: { id: String(i).padStart(5, "0"), folio: `test-${i}`, createdAt: "2026-11-24T12:00:00Z" }
      })).filter(row => row.id > after);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const pageRows = audit.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000));
      return route.fulfill({ json: pageRows });
    }
    if (url.pathname.endsWith("/vw_control_unidades")) {
      state.fleetReads.push(url.searchParams.get("user_id"));
      if (state.activeGate) await state.activeGate.promise;
      if (state.activeError) return route.fulfill({ status: 403, json: { code: "42501", message: "active fleet unavailable" } });
      return route.fulfill({ json: fleet });
    }
    if (url.pathname.endsWith("/fleet_units_cloud") && url.searchParams.get("retired_at") === "not.is.null") {
      state.retiredReads++;
      if (state.retiredGate) await state.retiredGate.promise;
      if (state.retiredError) return route.fulfill({ status: 403, json: { code: "42501", message: "retired fleet unavailable" } });
      return route.fulfill({ json: [] });
    }
    if (url.pathname.endsWith("/fleet_units_cloud") && /catalog_daily_rate|key_coded/.test(url.searchParams.get("select") ?? "")) {
      state.detailReads++;
      return route.fulfill({ json: [{ ...fleet[0], key_coded: true, catalog_daily_rate: 25, catalog_photo_path: state.publicPhoto ? `${ownerId}/fleet-photo.jpg` : null }] });
    }
    return route.fulfill({ json: [] });
  });
  return { context, page, state };
}

async function waitFor(check, message, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) throw Error(message);
    await delay(30);
  }
}

try {
  await waitFor(() => output.includes(base + "/") || server.exitCode !== null, "Vite startup timeout", productionMode ? 120000 : 15000);
  assert.equal(server.exitCode, null, output);
  browser = await chromium.launch({ headless: true });

  if (productionMode) {
    const now = new Date().toISOString();
    const routeItems = Array.from({ length: 14 }, (_, index) => ({
      clientId: `route-client-${index}`, unitId: `A${String(index + 1).padStart(2, "0")}`,
      clientName: "Cliente de prueba", assignedDelta: "delta1", releaseAmount: 30, pendingAmount: 30,
      overdueBalance: 30, rentAmount: 10, daysLate: 3, publishedAt: now, routeStartedAt: now, lastPaymentDate: null
    }));
    const { context, page, state } = await createCase({
      batchedMirror: true, clientSnapshotRows: startupClients, initialPayments: { recent: [], pending: [] }, routeItems
    });
    try {
      await page.goto(base + "/ruta-en-calle", { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      assert.equal(await page.getByRole("article").count(), 14);
      await page.waitForFunction(() => sessionStorage.getItem("cobrapp.route-search-preview.v1") !== null);
      const samples = [];
      for (let sample = 0; sample < 5; sample++) {
        state.routeGate = deferred();
        const started = Date.now();
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.getByRole("article", { name: "A01 · Cliente de prueba", exact: true }).waitFor();
        samples.push(Date.now() - started);
        await page.getByText("Mostrando la última consulta.", { exact: false }).waitFor();
        assert.equal(await page.getByRole("article").count(), 14);
        assert.equal(await page.getByRole("button", { name: "Organizar asignación", exact: true }).count(), 0);
        state.routeGate.resolve();
        await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      }
      assert.deepEqual(state.errors, []);
      assert.deepEqual(state.writes, []);
      console.log(`Ruta COMPILED preview benchmark (localhost, 14 synthetic units, cloud withheld): ${samples.join(", ")}ms; mean ${Math.round(samples.reduce((sum, ms) => sum + ms, 0) / samples.length)}ms. This does not measure production cloud latency.`);
    } finally {
      state.routeGate?.resolve();
      await context.close();
    }
  } else {
  if (process.env.RENTAUTOS_LOADING_ROUTE_ONLY !== "1") {
  for (const publicRoute of [
    { path: "/portal-cliente", heading: "Bienvenido", module: "/src/pages/ClientPortalPage.tsx" },
    { path: `/catalogo/${ownerId}`, heading: "Catálogo", module: "/src/pages/PublicFleetCatalogPage.tsx" }
  ]) {
    const { context, page, state } = await createCase();
    await page.goto(base + publicRoute.path, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: publicRoute.heading, exact: true }).waitFor();
    assert.ok(state.modules.has(publicRoute.module));
    assert.ok(!state.modules.has("/src/AppShell.tsx"), "Public portals do not download the operational shell");
    assert.equal(state.profileReads, 0);
    assert.equal(state.fleetReads.length, 0);
    assert.equal(state.writes.length, 0);
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log(`PASS public route ${publicRoute.path} loads independently without operational session or data reads.`);
  }

  for (const [path, module] of [
    ["/clientes", "ClientsPage"], ["/leads", "LeadsPage"], ["/pagos", "PaymentsPage"],
    ["/cuentas-por-cobrar", "ReceivablesV21Page"], ["/cuentas-por-cobrar-2", "ReceivablesV21Page"],
    ["/cuentas-por-cobrar-2-1", "ReceivablesV21Page"],
    ["/ruta-en-calle", "RouteSearchPage"], ["/control-de-siniestros", "IncidentsControlPage"],
    ["/configuraciones", "SettingsPage"]
  ]) {
    const gate = deferred();
    const { context, page, state } = await createCase({ profileGate: gate });
    try {
      await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.getByText("Cargando perfil...").waitFor();
      const modulePath = `/src/pages/${module}.tsx`;
      await waitFor(() => state.modules.has(modulePath), `${module} did not preload during profile validation`);
      // Complete module evaluation to catch imports with premature data side effects.
      await page.evaluate(async modulePath => { await import(modulePath); }, modulePath);
      assert.deepEqual(state.operationalReads, [], `${module} fetched data before access validation`);
      assert.deepEqual(state.writes, []);
      assert.equal(await page.getByRole("navigation").count(), 0);
      assert.deepEqual(state.errors, []);
    } finally {
      gate.resolve();
      await context.close();
    }
    console.log(`PASS ${module} preloads code while profile is pending without operational reads, writes or provisional access.`);
  }

  {
    const reconciliationGate = deferred();
    const { context, page, state } = await createCase({ batchedMirror: true, reconciliationGate, clientSnapshotRows: startupClients });
    const startedAt = Date.now();
    await page.goto(base + "/clientes", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Clientes", exact: true }).waitFor();
    const visibleMs = Date.now() - startedAt;
    await waitFor(() => state.mirrorSnapshots.some(item => item.p_keys.includes("cobrapp.module2.pending_bank.v1")), "Background reconciliation never started");
    assert.deepEqual(state.mirrorSnapshots[0].p_keys, ["cobrapp.settings.bank_rules.v1"]);
    await page.getByRole("button", { name: "Agregar cliente", exact: true }).click();
    await page.getByRole("heading", { name: "Agregar cliente", exact: true }).waitFor();
    await page.locator(".modal-close").click();
    await page.getByRole("link", { name: "Pagos", exact: true }).click();
    await page.getByText("Cargando data de nube...", { exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Registrar pago", exact: true }).count(), 0, "Payments cannot mount with incomplete reconciliation");
    await page.getByRole("link", { name: "Clientes", exact: true }).click();
    await page.getByRole("heading", { name: "Clientes", exact: true }).waitFor();
    assert.equal(state.clientSnapshots.length, 1, "Navigation reuses the validated client snapshot");
    reconciliationGate.resolve();
    await page.getByText("Estado nube: En nube", { exact: true }).waitFor({ state: "attached" });
    await page.getByRole("link", { name: "Pagos", exact: true }).click();
    await page.getByRole("heading", { name: "Registrar pago", exact: true }).waitFor();
    const allKeys = state.mirrorSnapshots.flatMap(item => item.p_keys);
    assert.equal(allKeys.length, new Set(allKeys).size, "Navigation must not overwrite or reload hydrated collections");
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log(`PASS Clients opens and its dialog works while reconciliation is withheld (${visibleMs}ms local synthetic startup); Payments waits, navigation stays usable, snapshots are reused.`);
  }

  {
    const paymentsValidationGate = deferred();
    const { context, page, state } = await createCase({ batchedMirror: true, initialPayments: { recent: [], pending: [] }, paymentsValidationGate, paymentsError: true, clientSnapshotRows: startupClients });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    await waitFor(() => state.paymentSnapshots?.length === 1, "Payments never started in the background");
    await page.getByRole("link", { name: "Clientes", exact: true }).click();
    await page.getByText("Cargando data de nube...", { exact: true }).waitFor();
    await page.clock.install();
    await page.clock.fastForward(10001);
    assert.equal(await page.getByRole("heading", { name: "Clientes", exact: true }).count(), 0, "The startup deadline must never expose an incomplete operational screen");
    await page.clock.resume();
    paymentsValidationGate.resolve();
    await page.getByText(/No se pudieron cargar los datos de esta pantalla/).waitFor();
    await page.getByRole("link", { name: "Autos", exact: true }).click();
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    await page.getByRole("link", { name: "Clientes", exact: true }).click();
    state.paymentsError = false;
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).click();
    await page.getByRole("heading", { name: "Clientes", exact: true }).waitFor();
    assert.equal(state.paymentSnapshots.length, 2, "Retry reloads only the failed dependency");
    assert.equal(state.clientSnapshots.length, 1, "Retry preserves the successfully validated clients");
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS Autos opens while payments are pending/failed; required screens stay gated past 10s and recover with a targeted retry.");
  }

  for (const batchedMirror of [false, true]) {
    const bankRule = { id: "bank-one", accountNumber: "12345", accountName: "Banco de prueba", groupCode: "A", active: true, createdAt: "2026-11-24T12:00:00Z", updatedAt: "2026-11-24T12:00:00Z" };
    const lateFeeSettings = { active: true, dailyAmount: 7, chargeLabel: "Cargo de prueba", selectedUnits: ["A01"] };
    const { context, page, state } = await createCase({ bankRules: [bankRule], lateFeeSettings, retentionSettings: {}, publicPhoto: true, batchedMirror, pendingBankCount: batchedMirror ? 2501 : 0 });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    const photo = page.getByRole("img", { name: "Auto de prueba en catálogo", exact: true });
    assert.equal(await photo.getAttribute("src"), `https://local-loading-tests.invalid/storage/v1/object/public/fleet-catalog-photos/${ownerId}/fleet-photo.jpg`);
    assert.equal(state.signingReads, 0, "Already public photos must not block fleet loading on signed URLs");
    await page.getByText("Estado nube: En nube", { exact: true }).waitFor({ state: "attached" });
    assert.deepEqual(await page.evaluate(async () => {
      const { loadBankRules, loadLateFeeSettings } = await import("/src/storage.ts");
      return { bankRules: loadBankRules(), lateFeeSettings: loadLateFeeSettings() };
    }), { bankRules: [bankRule], lateFeeSettings });
    await page.getByText("Estado nube: En nube", { exact: true }).waitFor({ state: "attached" });
    // Let the normal 1s mirror debounce expire to catch hydration echo writes.
    await delay(1600);
    for (const table of ["bank_rules_cloud", "late_fee_settings_cloud", "other_charges_retention_cloud", "other_charges_retention_checkpoints_cloud"]) {
      assert.equal(state.operationalReads.filter(path => path.endsWith(`/${table}`)).length, batchedMirror && table !== "other_charges_retention_checkpoints_cloud" ? 0 : 1, `${table} should not have duplicate reads`);
    }
    assert.equal(state.mirrorSnapshots.length, 5);
    assert.equal(state.mirrorSnapshots[0].p_user_id, ownerId);
    assert.deepEqual(state.mirrorSnapshots[0].p_keys, ["cobrapp.settings.bank_rules.v1"], "Autos must request its own settings first");
    const hydratedKeys = state.mirrorSnapshots.flatMap(snapshot => snapshot.p_keys);
    assert.equal(new Set(hydratedKeys).size, hydratedKeys.length, "Background hydration must not reread keys");
    assert.ok(!state.mirrorSnapshots[0].p_keys.includes("cobrapp.module2.manual_assignment_audit.v1"));
    if (batchedMirror) {
      assert.equal(await page.evaluate(async () => {
        const { readIndexedDb } = await import("/src/storage/indexedDbStorage.ts");
        return (await readIndexedDb("pending_bank.v1")).length;
      }), 2501, "The snapshot must commit every record, beyond REST page limits");
    }
    assert.deepEqual(state.writes, [], "Downloading settings must not write them back to the server");
    await page.evaluate(async () => {
      const { loadBankRules, saveBankRules } = await import("/src/storage.ts");
      saveBankRules([...loadBankRules(), { id: "bank-two", accountNumber: "67890", accountName: "Otro banco", groupCode: "B", active: true }]);
      const { flushCloudMirror } = await import("/src/cloudMirror.ts");
      await flushCloudMirror();
    });
    assert.equal(state.bankRuleSaves.length, 1, "Real settings edits must still synchronize");
    assert.equal(state.bankRuleSaves[0].length, 2, "An edit must preserve the settings loaded from cloud");
    assert.ok(state.bankRuleSaves[0].every(row => row.user_id === ownerId));
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log(`PASS ${batchedMirror ? "batched" : "legacy"} settings hydrate completely without duplicate reads or echo writes; real edits still sync all records; public photos need no signing request.`);
  }

  for (const snapshotForbidden of [false, true]) {
    const { context, page, state } = await createCase({ batchedMirror: true, snapshotIncomplete: !snapshotForbidden, snapshotForbidden, bankRules: [{ id: "must-not-commit" }] });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText(/Fallo la sincronizacion inicial con nube/).waitFor();
    assert.equal(state.mirrorSnapshots.filter(snapshot => snapshot.p_keys.includes("cobrapp.settings.bank_rules.v1")).length, 1);
    assert.equal(await page.getByRole("heading", { name: "Auto de prueba", exact: true }).count(), 0);
    assert.equal(state.mirrorReads, 0, "Invalid or unauthorized snapshots must not silently fall back");
    assert.equal(await page.evaluate(() => localStorage.getItem("cobrapp.settings.bank_rules.v1")), null, "An invalid snapshot must not commit even its valid keys");
    assert.deepEqual(state.writes, []);
    await context.close();
    console.log(`PASS ${snapshotForbidden ? "unauthorized" : "incomplete"} snapshot reports an error without partial commits, fallback or writes.`);
  }

  {
    const auditGate = deferred();
    const { context, page, state } = await createCase({ auditGate, auditCount: 2501 });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    assert.equal(state.auditReads.length, 0, "Unrelated screens must not download payment audit history");
    await page.getByRole("link", { name: "Pagos", exact: true }).click();
    await page.getByRole("heading", { name: "Registrar pago", exact: true }).waitFor();
    assert.equal(state.auditReads.length, 0, "Payment entry must not download bank assignment audit history");
    assert.equal(state.operationalReads.filter(path => /\/charge_run_headers_cloud$/.test(path)).length, 0,
      "Hidden cash charge runs must not issue database reads");
    await page.getByRole("tab", { name: "Ver pendientes", exact: true }).click();
    await page.getByText("Cargando auditoria de pagos...", { exact: true }).waitFor();
    await waitFor(() => state.auditReads.length > 0, "Bank assignment must load its full audit on demand");
    await page.getByRole("tab", { name: "Registrar pago", exact: true }).click();
    await page.getByRole("heading", { name: "Registrar pago", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("tab", { name: "Ver pendientes", exact: true }).click();
    auditGate.resolve();
    await page.getByRole("heading", { name: "Pendientes del banco", exact: true }).waitFor();
    const snapshot = await page.evaluate(async () => {
      const { loadManualBankAssignmentAuditFromIndexedDb } = await import("/src/storage.ts");
      const rows = await loadManualBankAssignmentAuditFromIndexedDb();
      return { count: rows.length, first: rows[0]?.id, last: rows.at(-1)?.id, marker: localStorage.getItem("cobrapp.module2.manual_assignment_audit.v1") };
    });
    assert.deepEqual(snapshot, { count: 2501, first: "00000", last: "02500", marker: "__indexeddb__" });
    assert.equal(state.auditReads.length, 3, "Entire audit is loaded without truncating history");
    assert.ok(state.auditReads.every(read => read.owner === `eq.${ownerId}`));
    assert.equal(state.writes.length, 0, JSON.stringify(state.writes));
    assert.deepEqual(state.errors, []);
    await page.getByRole("tab", { name: "Registrar pago", exact: true }).click();
    await page.getByRole("tab", { name: "Ver pendientes", exact: true }).click();
    assert.equal(state.auditReads.length, 3, "Reopening the bank tab reuses its complete owner snapshot");
    await page.evaluate(async () => {
      const { loadManualBankAssignmentAuditFromIndexedDb, saveManualBankAssignmentAudit } = await import("/src/storage.ts");
      const rows = await loadManualBankAssignmentAuditFromIndexedDb();
      saveManualBankAssignmentAudit([...rows, { id: "new-audit", folio: "new-folio", createdAt: "2026-11-24T13:00:00Z" }]);
      const { flushCloudMirror } = await import("/src/cloudMirror.ts");
      // Wait for the IndexedDB commit used by the normal debounced mirror.
      await new Promise(resolve => setTimeout(resolve, 50));
      await flushCloudMirror();
    });
    assert.equal(state.auditSaves.length, 1, "Normal mirror synchronization stays enabled after background hydration");
    assert.equal(state.auditSaves[0].length, 2502, "A new event preserves every hydrated row");
    assert.ok(state.auditSaves[0].every(row => row.user_id === ownerId));
    assert.equal(state.auditSaves[0].filter(row => row.id === "new-audit").length, 1);
    await context.close();
    console.log("PASS payment entry stays usable with slow bank audit; bank assignment waits for all 2501 rows, reuses the snapshot and preserves all 2502 rows on later edits.");
  }

  {
    const { context, page, state } = await createCase({ auditError: true, auditCount: 2 });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    await page.getByRole("link", { name: "Pagos", exact: true }).click();
    await page.getByRole("heading", { name: "Registrar pago", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Ver pendientes", exact: true }).click();
    await page.getByText("No se pudo cargar la auditoria de pagos. Vuelve a intentar.").waitFor();
    await page.getByRole("tab", { name: "Registrar pago", exact: true }).click();
    await page.getByRole("heading", { name: "Registrar pago", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("tab", { name: "Ver pendientes", exact: true }).click();
    await page.getByText("No se pudo cargar la auditoria de pagos. Vuelve a intentar.").waitFor();
    await waitFor(() => state.auditReads.length >= 2, "Reopening the failed bank tab must finish its new read");
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).waitFor();
    state.auditError = false;
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).click();
    await page.getByRole("heading", { name: "Pendientes del banco", exact: true }).waitFor();
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS bank audit failure leaves payment entry available, blocks incomplete assignments, and retry recovers.");
  }

  {
    const coreGate = deferred(), mirrorGate = deferred(), activeGate = deferred();
    const { context, page, state } = await createCase({ coreGate, mirrorGate, activeGate });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await waitFor(() => state.coreReads > 0 && state.mirrorSnapshots.length > 0, "Requested core and bank settings must start together");
    await waitFor(() => state.fleetReads.length > 0, "Fleet did not start during requested core hydration");
    assert.equal(state.mirrorReads, 0, "Unrelated reconciliation must not start before the requested screen is ready");
    activeGate.resolve();
    assert.equal(await page.getByRole("button", { name: "Nuevo auto", exact: true }).count(), 0);
    coreGate.resolve();
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    await waitFor(() => state.mirrorReads > 0, "Reconciliation must start in the background after Autos opens");
    assert.equal(await page.getByText("Cargando data de nube...", { exact: true }).count(), 0);
    mirrorGate.resolve();
    assert.equal(state.fleetReads.length, 1, "The screen consumes the live fleet hook without starting a second fetch");
    assert.ok(![...state.modules].some(path => /\/pages\/(ClientPortalPage|SellerLeadPortalPage|PublicFleetCatalogPage|CatalogWorkflowDemoPage)\.tsx$/.test(path)), "Operational startup must not download unrelated public portals");
    assert.ok(!state.modules.has("/src/components/ForcePasswordChangePanel.tsx"));
    await waitFor(() => state.badgeReads.length > 0, "Deferred menu badges must still load after startup");
    assert.deepEqual(state.errors, []);
    assert.equal(state.writes.length, 0, JSON.stringify(state.writes));
    await context.close();
    console.log("PASS requested clients, banks and fleet load concurrently; Autos opens while unrelated reconciliation remains pending.");
  }

  {
    const gate = deferred();
    const { context, page, state } = await createCase({ profileGate: gate });
    await page.clock.install();
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText("Cargando perfil...").waitFor();
    await waitFor(() => state.profileReads > 0, "Profile query never started");
    await waitFor(() => state.modules.has("/src/AppShell.tsx"), "Shell code must download during profile validation");
    await waitFor(() => state.modules.has("/src/pages/ControlUnitsPage.tsx"), "Requested page code must download during profile validation");
    assert.equal(state.coreReads, 0, "Preloading code must not start core reads before access is validated");
    assert.equal(state.mirrorReads, 0, "Preloading code must not hydrate another owner's settings");
    assert.ok(!state.modules.has("/src/pages/PaymentsPage.tsx"), "Only the requested page should preload");
    await page.clock.fastForward(2600);
    assert.equal(await page.getByText("Cargando perfil...").count(), 1, "Slow profile must not open the application with a provisional role");
    assert.equal(state.fleetReads.length, 0, "No data reads with a provisional owner");
    gate.resolve();
    await page.getByRole("link", { name: "Clientes", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    assert.ok(state.fleetReads.every(value => value === `eq.${ownerId}`));
    assert.equal(state.writes.length, 0, JSON.stringify(state.writes));
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS slow profile keeps loading past 2.5s, then opens the complete admin menu and correct owner fleet.");
  }

  for (const missingProfile of [false, true]) {
    const { context, page, state } = await createCase({ profileError: !missingProfile, missingProfile });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText("No se pudo cargar tu perfil de acceso. Revisa tu conexion y vuelve a intentar.").waitFor();
    assert.equal(state.fleetReads.length, 0);
    assert.equal(await page.getByRole("navigation").count(), 0);
    state.profileError = false;
    state.missingProfile = false;
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).click();
    await page.getByRole("link", { name: "Clientes", exact: true }).waitFor();
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log(`PASS ${missingProfile ? "missing" : "failed"} profile reports a recoverable error without silently downgrading permissions.`);
  }

  {
    const { context, page, state } = await createCase({ transientProfile: true });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("link", { name: "Clientes", exact: true }).waitFor();
    assert.ok(state.profileReads >= 2);
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS transient profile network failure retries and restores the admin menu.");
  }

  {
    const gate = deferred();
    const { context, page, state } = await createCase({ profileGate: gate });
    await page.clock.install();
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText("Cargando perfil...").waitFor();
    await waitFor(() => state.profileReads > 0, "Profile query never started");
    await page.clock.fastForward(12001);
    await page.getByText("La carga del perfil tardo demasiado. Revisa tu conexion y vuelve a intentar.").waitFor();
    gate.resolve();
    assert.equal(state.fleetReads.length, 0);
    assert.equal(await page.getByRole("navigation").count(), 0);
    await context.close();
    console.log("PASS profile deadline shows retry instead of infinite loading or provisional access.");
  }

  {
    const gate = deferred();
    const { context, page, state } = await createCase({ retiredGate: gate, retiredError: true });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    assert.equal(await page.getByText("Cargando flota...", { exact: true }).count(), 0, "Retired fleet must not block active fleet");
    gate.resolve();
    await page.getByRole("button", { name: /^Dados de baja/ }).click();
    await page.getByText("No se pudieron cargar los autos dados de baja. Vuelve a intentar.").waitFor();
    state.retiredError = false;
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).click();
    await page.getByRole("alert").waitFor({ state: "detached" });
    await page.getByRole("button", { name: /^Catálogo \(/ }).click();
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS slow/failed retired reads leave active autos usable; retry clears the separate error.");
  }

  {
    const { context, page, state } = await createCase({ activeError: true });
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText("No se pudieron cargar los autos activos. Vuelve a intentar.").waitFor();
    state.activeError = false;
    await page.getByRole("button", { name: "Volver a intentar", exact: true }).click();
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS active fleet retry restores autos and clears the error without a full page reload.");
  }
  {
    const rows = Array.from({ length: 2501 }, (_, i) => ({ id: `client-${i}`, data: { id: `client-${i}`, name: `Cliente ${i}`, unitId: `C${i}`, status: "activo", balance: i + 0.25, rentAmount: 10, frequency: "weekly", installmentsPaid: 3, installmentsAgreed: 80, installmentsIssued: 9, installmentsRemaining: 77, otherCharges: [], advanceBalance: 0, savings: 0, createdAt: "2026-11-01T12:00:00Z", customHistory: ["ñ", i] } }));
    const payment = { id: "payment-current", clientId: "client-0", amount: 12.5, dateApplied: "2026-11-24", createdAt: "2026-11-24T12:00:00Z", paymentMethod: "Efectivo", moneyDelivered: false, customHistory: ["preservar", 23] };
    const initialPayments = { recent: [payment], pending: [{ ...payment, id: "payment-old-pending", dateApplied: "2025-01-01" }] };
    const { context, page, state } = await createCase({ clientSnapshotRows: rows, initialPayments, batchedMirror: true, batchedFleet: true });
    const ready = async () => {
      try {
        await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
        await page.getByText("Estado nube: En nube", { exact: true }).waitFor({ state: "attached" });
      }
      catch (error) {
        console.error(JSON.stringify({ phase: "snapshot-case", clients: state.clientSnapshots, fleet: state.fleetSnapshots, errors: state.errors, body: (await page.locator("body").innerText()).slice(0, 1600) }));
        throw error;
      }
    };
    const cacheKey = `cloud-clients-snapshot.v1:https://local-loading-tests.invalid:${ownerId}`;
    const paymentsCacheKey = `cloud-initial-payments-snapshot.v1:https://local-loading-tests.invalid:${ownerId}`;
    const readCache = () => page.evaluate(async key => (await import("/src/storage/indexedDbStorage.ts")).readIndexedDb(key), cacheKey);
    const readPaymentsCache = () => page.evaluate(async key => (await import("/src/storage/indexedDbStorage.ts")).readIndexedDb(key), paymentsCacheKey);
    await page.goto(base + "/autos", { waitUntil: "domcontentloaded", timeout: 60000 });
    await ready();
    assert.equal(state.clientSnapshots.length, 1);
    assert.equal(state.clientSnapshots[0].p_fingerprint, null);
    assert.deepEqual(JSON.parse((await readCache()).payload), rows);
    assert.deepEqual(JSON.parse((await readPaymentsCache()).payload), initialPayments);
    assert.equal(state.paymentSnapshots[0].p_fingerprint, null);
    state.clientValidationGate = deferred();
    state.paymentsValidationGate = deferred();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitFor(() => state.clientSnapshots.length === 2, "Warm cache validation never started");
    await page.getByText("Cargando data de nube...", { exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Auto de prueba", exact: true }).count(), 0, "Cached data cannot open the app before server validation");
    state.clientValidationGate.resolve();
    state.clientValidationGate = null;
    await waitFor(() => state.paymentSnapshots.length === 2, "Warm payments validation never started");
    await page.getByRole("heading", { name: "Auto de prueba", exact: true }).waitFor();
    await page.getByRole("link", { name: "Clientes", exact: true }).click();
    await page.getByText("Cargando data de nube...", { exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Clientes", exact: true }).count(), 0, "Clients still require freshly validated payments");
    state.paymentsValidationGate.resolve();
    state.paymentsValidationGate = null;
    await page.getByText("Estado nube: En nube", { exact: true }).waitFor({ state: "attached" });
    await page.getByRole("link", { name: "Autos", exact: true }).click();
    await ready();
    assert.equal(state.clientSnapshots[1].p_fingerprint, (await readCache()).fingerprint);
    assert.equal(state.paymentSnapshots[1].p_fingerprint, (await readPaymentsCache()).fingerprint);
    state.clientSnapshotRows = [{ ...rows[0], data: { ...rows[0].data, balance: 987.65 } }, ...rows.slice(2)];
    state.initialPayments = { recent: [{ ...payment, amount: 25.25, moneyDelivered: true }], pending: [] };
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready();
    assert.deepEqual(JSON.parse((await readCache()).payload), state.clientSnapshotRows, "Cloud updates/deletions must replace the full cache");
    assert.deepEqual(JSON.parse((await readPaymentsCache()).payload), state.initialPayments, "New payments and delivered cash must replace the full payment cache");
    await page.evaluate(async key => {
      const storage = await import("/src/storage/indexedDbStorage.ts");
      const cached = await storage.readIndexedDb(key);
      cached.payload = "[]";
      await storage.writeIndexedDb(key, cached);
    }, cacheKey);
    await page.evaluate(async key => {
      const storage = await import("/src/storage/indexedDbStorage.ts");
      const cached = await storage.readIndexedDb(key);
      cached.payload = "{}";
      await storage.writeIndexedDb(key, cached);
    }, paymentsCacheKey);
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready();
    assert.equal(state.clientSnapshots.at(-1).p_fingerprint, null, "Corrupt cache must be rejected before server validation");
    assert.deepEqual(JSON.parse((await readCache()).payload), state.clientSnapshotRows);
    assert.equal(state.paymentSnapshots.at(-1).p_fingerprint, null);
    assert.deepEqual(JSON.parse((await readPaymentsCache()).payload), state.initialPayments);
    assert.equal(state.paymentSnapshots.length, 4);
    assert.equal(state.operationalReads.filter(path => path.endsWith("/payments_cloud") || path.endsWith("/rpc/read_pending_cash_payments")).length, 0, "Payment snapshot replaces both previous startup reads");
    assert.equal(state.coreReads, 0, "Installed snapshot RPC replaces the two full range transfers");
    assert.equal(state.fleetReads.length, 0, "Installed fleet snapshot replaces the view read");
    assert.equal(state.detailReads, 0, "Catalog and key details arrive in the same complete snapshot");
    assert.ok(state.fleetSnapshots.length >= 5, "Reloads and returning to Autos validate the live fleet via snapshots");
    assert.deepEqual(state.writes, [], "Cache hydration must never echo writes to the cloud");
    assert.deepEqual(state.errors, []);
    await context.close();
    console.log("PASS validated startup snapshots: 2501 clients, recent and older pending payments, fresh server validation, remote updates/deletions, corruption recovery, grouped fleet and no echo writes.");
  }
  }
  {
    const paymentsValidationGate = deferred();
    const routeAncillaryGate = deferred();
    const item = {
      clientId: "startup-client", unitId: "A01", clientName: "Cliente de prueba", assignedDelta: "delta1",
      releaseAmount: 30, pendingAmount: 30, overdueBalance: 30, rentAmount: 10, daysLate: 3,
      publishedAt: new Date().toISOString(), routeStartedAt: new Date().toISOString(), lastPaymentDate: null
    };
    const { context, page, state } = await createCase({
      batchedMirror: true, clientSnapshotRows: startupClients, initialPayments: { recent: [], pending: [] },
      paymentsValidationGate, routeAncillaryGate, routeItems: Array.from({ length: 14 }, (_, index) => ({
        ...item, clientId: index ? `route-client-${index}` : item.clientId,
        unitId: `A${String(index + 1).padStart(2, "0")}`
      }))
    });
    try {
      await page.goto(base + "/ruta-en-calle", { waitUntil: "domcontentloaded", timeout: 60000 });
      const card = page.getByRole("article", { name: "A01 · Cliente de prueba", exact: true });
      await card.waitFor();
      await page.getByText("Actualizando ruta, saldos y pagos…", { exact: true }).waitFor();
      assert.ok(state.routeReads >= 1, "Route read runs before the payment startup finishes");
      await waitFor(() => state.routeReportReads >= 2, "Both rent report reads must start while payments and ancillary reads are pending");
      assert.equal(await card.getByRole("button", { name: "Cambiar ruta de A01" }).count(), 0, "No changes while payments are unvalidated");
      assert.equal(await page.getByRole("button", { name: "Organizar asignación", exact: true }).count(), 0);
      paymentsValidationGate.resolve();
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      routeAncillaryGate.resolve();
      await page.waitForFunction(() => sessionStorage.getItem("cobrapp.route-search-preview.v1") !== null);
      assert.ok(!state.modules.has("/src/components/PaymentReceipt.tsx"), "Receipt code must not delay the initial route list");
      assert.ok(!state.modules.has("/src/pages/payments/PaymentDialogs.tsx"), "Receipt dialogs load only when requested");

      const previewChecks = await page.evaluate(async () => {
        const key = "cobrapp.route-search-preview.v1";
        const original = sessionStorage.getItem(key);
        const saved = JSON.parse(original);
        const { readRouteSearchPreview } = await import("/src/pages/routeSearchPreview.ts");
        const wrongUser = readRouteSearchPreview("different-user");
        sessionStorage.setItem(key, JSON.stringify({ ...saved, savedAt: Date.now() - 300001 }));
        const expired = readRouteSearchPreview(saved.scope);
        sessionStorage.setItem(key, "malformed");
        const corrupt = readRouteSearchPreview(saved.scope);
        sessionStorage.setItem(key, original);
        return { wrongUser, expired, corrupt };
      });
      assert.deepEqual(previewChecks, { wrongUser: null, expired: null, corrupt: null });

      state.routeGate = deferred();
      state.paymentsValidationGate = deferred();
      await page.reload({ waitUntil: "domcontentloaded" });
      await card.waitFor();
      await page.getByText("Mostrando la última consulta.", { exact: false }).waitFor();
      assert.equal(await page.getByText("Cargando ruta...", { exact: true }).count(), 0, "Cached cards appear while the route request is still pending");
      assert.equal(await card.getByRole("button", { name: "Cambiar ruta de A01" }).count(), 0);
      state.routeItems = state.routeItems.map(row => row.clientId === item.clientId ? { ...row, releaseAmount: 45 } : row);
      state.routeGate.resolve();
      await card.getByText("$45.00", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Organizar asignación", exact: true }).count(), 0, "Fresh route alone cannot unlock changes before payments validate");
      state.paymentsValidationGate.resolve();
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();

      const previewTimes = [];
      for (let sample = 0; sample < 3; sample++) {
        state.routeGate = deferred();
        const started = Date.now();
        await page.reload({ waitUntil: "domcontentloaded" });
        await card.waitFor();
        previewTimes.push(Date.now() - started);
        if (process.env.RENTAUTOS_LOADING_TRACE === "1") console.log(JSON.stringify(await page.evaluate(() => ({
          atMs: Math.round(performance.now()),
          phases: Object.fromEntries(Array.from(document.documentElement.attributes).filter(attr => attr.name.startsWith("data-rentautos-phase-")).map(attr => [attr.name, attr.value])),
          resources: performance.getEntriesByType("resource").filter(entry => new URL(entry.name).origin === location.origin)
            .sort((a, b) => b.responseEnd - a.responseEnd).slice(0, 12).map(entry => ({ path: new URL(entry.name).pathname, start: Math.round(entry.startTime), end: Math.round(entry.responseEnd) }))
        })), null, 2));
        await page.getByText("Mostrando la última consulta.", { exact: false }).waitFor();
        state.routeGate.resolve();
        await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      }
      console.log(`Ruta preview benchmark (local, synthetic data, cloud withheld): ${previewTimes.join(", ")}ms; mean ${Math.round(previewTimes.reduce((sum, ms) => sum + ms, 0) / previewTimes.length)}ms.`);

      state.routeGate = deferred();
      await page.getByRole("button", { name: "Actualizar", exact: true }).click();
      await page.getByRole("button", { name: "Actualizando...", exact: true }).waitFor();
      assert.equal(await card.isVisible(), true, "Refreshing retains the existing cards");
      state.routeError = true;
      state.routeGate.resolve();
      await page.getByText("No se pudo cargar Cobro en Ruta.", { exact: true }).waitFor();
      assert.equal(await card.isVisible(), true, "A temporary network error must retain the existing list");

      state.routeError = false;
      state.routeItems = [];
      await page.getByRole("button", { name: "Actualizar", exact: true }).click();
      await page.getByText("No hay unidades pendientes con estos filtros.", { exact: true }).waitFor();
      await card.waitFor({ state: "detached" });
      await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("cobrapp.route-search-preview.v1")).items.length === 0);

      const businessDay = await page.evaluate(async () => (await import("/src/billing.ts")).getBusinessDateKey());
      const collectedAt = new Date().toISOString();
      state.initialPayments = { recent: [{
        id: "route-receipt-preview", receiptNumber: "TEST-0001", clientId: item.clientId, clientUnit: item.unitId,
        clientName: item.clientName, source: "route", amountReceived: 30, amount: 30, appliedToRent: 30,
        paymentMethod: "Efectivo", moneyDelivered: false, dateApplied: businessDay, createdAt: collectedAt,
        outsideRouteCollection: { version: "legacy", delta: "delta1", team: "PTY", collectedAt }
      }], pending: [] };
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      await page.getByRole("button", { name: /^Gestionados hoy \(/ }).click();
      await page.getByRole("button", { name: "Ver recibo", exact: true }).click();
      await page.getByRole("button", { name: "Cerrar vista previa", exact: true }).waitFor();
      assert.ok(state.modules.has("/src/components/PaymentReceipt.tsx"), "Opening a receipt downloads its code on demand");
      await page.getByRole("button", { name: "Cerrar vista previa", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Ver recibo", exact: true }).isVisible(), true);

      const reportedItem = { ...item, clientId: "reported-client", unitId: "A02" };
      const workItem = { ...item, clientId: "work-client", unitId: "A03" };
      state.routeItems = [item, reportedItem, workItem];
      state.initialPayments = { recent: [{ ...state.initialPayments.recent[0], appliedToRent: 10, amountReceived: 10 }], pending: [] };
      state.routeReports = [{ id: "cached-review", user_id: ownerId, client_id: reportedItem.clientId,
        published_at: reportedItem.publishedAt, status: "review", method: "cash", amount: 10,
        cash_amount: 10, bank_amount: 0, confirmed_cash_amount: 0, confirmed_bank_amount: 0,
        reported_at: collectedAt, reported_by: userId, reporter_name: "Delta 1", snapshot: reportedItem }];
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      await page.getByRole("button", { name: "Trabajo (1)", exact: true }).waitFor();
      await page.getByRole("button", { name: "Pagos por revisar (2)", exact: true }).waitFor();
      await page.waitForFunction(() => {
        const cache = JSON.parse(sessionStorage.getItem("cobrapp.route-search-preview.v1"));
        return cache.version === 2 && cache.payments.length === 1 && cache.reports.length === 1;
      });
      state.routeGate = deferred(); state.paymentsValidationGate = deferred(); state.routeReportsGate = deferred();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText("Mostrando la última consulta.", { exact: false }).waitFor();
      await page.getByRole("button", { name: "Trabajo (1)", exact: true }).waitFor();
      assert.equal(await page.getByRole("article", { name: "A01 · Cliente de prueba", exact: true }).count(), 0, "Partial payments must not briefly reappear as work in the preview");
      assert.equal(await page.getByRole("article", { name: "A02 · Cliente de prueba", exact: true }).count(), 0, "Reported payments keep their review classification before cloud validation");
      await page.getByRole("button", { name: "Pagos por revisar (2)", exact: true }).click();
      await page.getByRole("article", { name: "A01 · Cliente de prueba", exact: true }).waitFor();
      await page.getByRole("article", { name: "A02 · Cliente de prueba", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Organizar asignación", exact: true }).count(), 0);
      state.routeGate.resolve(); state.paymentsValidationGate.resolve(); state.routeReportsGate.resolve();
      await page.getByRole("button", { name: "Organizar asignación", exact: true }).waitFor();
      assert.deepEqual(state.writes, [], "Preview/cache operations must never write to the cloud");
      assert.deepEqual(state.errors, []);
      console.log("PASS Ruta: rent reports overtake slow ancillary reads; parallel route/core reads, instant session preview, fresh amounts replace cache, actions wait for validated payments, error retains list, empty cloud clears cache, scope/expiry/corruption rejection and no writes.");
    } finally {
      paymentsValidationGate.resolve();
      routeAncillaryGate.resolve();
      state.routeGate?.resolve();
      state.paymentsValidationGate.resolve();
      state.routeReportsGate?.resolve();
      await context.close();
    }
  }
  }
  console.log("PASS local loading regression suite. No production sessions or database writes.");
} catch (error) {
  console.error(output);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
