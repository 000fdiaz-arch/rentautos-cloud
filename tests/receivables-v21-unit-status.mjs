import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

// Render the real page and canonical RPC adapter against an in-memory cloud client.
// Every browser request is intercepted; no real business status is changed.
const contents = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ReceivablesV21Page from "./src/pages/ReceivablesV21Page";
import "./src/styles.css";
const owner = "fixture-owner";
const client = { id: "client-a", unitId: "A01", name: "Cliente A", frequency: "monthly", rentAmount: 100,
  installmentsAgreed: 20, installmentsPaid: 10, installmentsRemaining: 10, balance: 10, advanceBalance: 0,
  savings: 0, otherCharges: [], createdAt: "2025-01-01T12:00:00Z", status: "activo" };
window.db = { fleet_units_cloud: [{ fleet_id: "fleet-a", user_id: owner, unit_id: "A01", operational_status: "activo" }],
  clients_cloud: [client, { ...client, id: "client-b", unitId: "B01", name: "Cliente B" }], street_management_items_cloud: [] };
window.statusRequests = []; window.syncPayloads = [];
function App() {
  const [clients, setClients] = useState(window.db.clients_cloud);
  const [actor, setActor] = useState({ isAdmin: false, currentUserId: "c7aa8241-3de1-44e0-a2f7-533e672d3f19", currentUserEmail: "ambary@auth.rentautos.local", canEdit: true });
  const [version, setVersion] = useState(0);
  window.fixture = { setActor, setClients, remount: () => { setClients(window.db.clients_cloud); setVersion(value => value + 1); } };
  return <div className="cxc-v21-production"><ReceivablesV21Page key={version} clients={clients} payments={[]}
    dataOwnerUserId={owner} canEditUnitStatus={actor.canEdit} readOnly={actor.readOnly ?? false}
    routePermissions={actor} lateFeeSettings={{ active: false, dailyAmount: 0, chargeLabel: "Mora", selectedUnits: [] }}
    onFleetClientStatusSync={payload => {
      window.syncPayloads.push(payload);
      setClients(current => current.map(client => payload.archivedClientIds.includes(client.id)
        ? { ...client, status: "archivado", archivedAt: payload.archivedAt, statusComment: payload.statusComment }
        : payload.updatedClientIds.includes(client.id) ? { ...client, status: payload.status, statusComment: payload.statusComment } : client));
    }} /></div>;
}
createRoot(document.getElementById("root")).render(<App />);
`;
const built = await build({
  stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" },
  loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [{ name: "in-memory-cloud", setup(builder) {
    builder.onResolve({ filter: /cloudClient$/ }, () => ({ path: "cloud", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: process.cwd(), contents: `
      export { PAGE_SIZE, withCloudRetry, dedupeLoad, hasRowChanged } from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts").replaceAll("\\", "/"))};
      export function getCloudClient() { return {
        rpc(name, args) {
          if (name === "read_control_units_snapshot") return Promise.resolve({ data: { version: 1, owner: args.p_user_id, rows: window.db.fleet_units_cloud }, error: null });
          if (name === "set_fleet_unit_status") return new Promise(resolve => window.statusRequests.push({ name, args, resolve }));
          throw new Error("Unexpected RPC: " + name);
        },
        from(table) {
          const query = new Proxy({}, { get(target, key) {
            if (key === "then") return resolve => resolve({ data: table === "street_management_items_cloud" ? window.db.street_management_items_cloud : [], error: null });
            if (key === "upsert") return batch => {
              if (table !== "street_management_items_cloud") throw new Error("Unexpected write: " + table);
              for (const row of batch) window.db.street_management_items_cloud = [...window.db.street_management_items_cloud.filter(old => old.client_id !== row.client_id), row];
              return query;
            };
            if (key === "maybeSingle" || key === "single") return () => Promise.resolve({ data: null, error: null });
            return () => query;
          }});
          return query;
        }
      }; }
    ` }));
  } }]
});
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(8_000);
  await page.clock.install({ time: new Date("2026-12-04T17:00:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/unit-status-review") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const status = label => page.getByRole("button", { name: "Cambiar estado de A01: " + label, exact: true });
  const modal = page.locator(".modal").filter({ has: page.getByRole("heading", { name: "Cambiar estado A01", exact: true }) });
  const resolveStatus = (index, failure = false) => page.evaluate(({ index, failure }) => {
    const request = window.statusRequests[index];
    if (failure) return request.resolve({ data: null, error: { code: "42501", message: "Sin permiso para cambiar estados" } });
    const { p_unit_id: unitId, p_status: status } = request.args;
    const archive = status === "libre" || status === "archivado";
    const ids = window.db.clients_cloud.filter(client => client.unitId === unitId && client.status !== "archivado").map(client => client.id);
    window.db.fleet_units_cloud = window.db.fleet_units_cloud.map(unit => unit.unit_id === unitId ? { ...unit, operational_status: status } : unit);
    window.db.clients_cloud = window.db.clients_cloud.map(client => ids.includes(client.id)
      ? { ...client, status: archive ? "archivado" : status, archivedAt: archive ? new Date().toISOString() : undefined } : client);
    request.resolve({ data: { unit_id: unitId, status, archived_client_ids: archive ? ids : [], updated_client_ids: archive ? [] : ids }, error: null });
  }, { index, failure });
  const waitRequests = count => page.waitForFunction(count => window.statusRequests.length === count, count);

  await page.goto("http://127.0.0.1:5174/unit-status-review");
  await status("Activo").click();
  assert.deepEqual(await modal.getByRole("combobox", { name: "Estado", exact: true }).locator("option").allTextContents(), ["LIBRE", "Activo", "Taller", "Chapisteria", "Custodia"]);
  await modal.getByRole("combobox").selectOption("taller");
  await modal.getByRole("button", { name: "Cancelar", exact: true }).click();
  assert.equal(await page.evaluate(() => window.statusRequests.length), 0);
  await status("Activo").click();
  await modal.getByRole("combobox").selectOption("taller");
  await modal.getByRole("button", { name: "Confirmar", exact: true }).click();
  await waitRequests(1);
  assert.deepEqual(await page.evaluate(() => ({ name: window.statusRequests[0].name, args: window.statusRequests[0].args })), {
    name: "set_fleet_unit_status", args: { p_owner_user_id: "fixture-owner", p_unit_id: "A01", p_status: "taller" }
  });
  assert(await modal.getByRole("combobox").isDisabled());
  assert(await modal.getByRole("button", { name: "Guardando...", exact: true }).isDisabled());
  assert.equal(await status("Activo").count(), 1); // No cosmetic success before the transaction.
  assert(await modal.getByRole("button", { name: "Cerrar", exact: true }).isDisabled());
  assert.equal(await modal.count(), 1);
  await resolveStatus(0);
  await status("Taller").waitFor();
  assert.equal(await modal.count(), 0);
  assert.equal(await page.evaluate(() => window.db.fleet_units_cloud[0].operational_status), "taller");
  assert.deepEqual(await page.evaluate(() => window.db.clients_cloud.map(client => client.status)), ["taller", "activo"]);
  assert.deepEqual(await page.evaluate(() => window.syncPayloads[0].updatedClientIds), ["client-a"]);
  assert.equal(await page.locator(".ar-essential-client-name").innerText(), "Cliente A");
  await page.evaluate(() => window.fixture.remount());
  await status("Taller").waitFor(); // Fresh page reads the saved fleet table, rather than an optimistic badge.
  console.log("PASS guardado canónico, sincronización de cliente, recarga y conservación de otra cartera.");

  await page.getByRole("checkbox", { name: "GPS revisado de A01", exact: true }).check();
  assert.equal(await page.getByRole("checkbox", { name: "Sin grupo de facturación de A01", exact: true }).count(), 0);
  await page.waitForFunction(() => {
    const checks = window.db.street_management_items_cloud.find(row => row.client_id === "client-a")?.data.operationalReviewChecks;
    return checks?.gpsReviewed && !checks.billingGroupAbsent && checks.status === "taller";
  });
  await page.evaluate(() => window.fixture.remount());
  await page.getByText("1/2 verificaciones", { exact: true }).waitFor();
  await page.getByRole("checkbox", { name: "Confirmo que el auto A01 está en el taller", exact: true }).check();
  await page.waitForFunction(() => window.db.street_management_items_cloud.find(row => row.client_id === "client-a")?.data.operationalReviewChecks?.workshopConfirmed);
  await page.evaluate(() => window.fixture.remount());
  await page.getByRole('button',{name:'Ver todas',exact:true}).click();
  await page.getByText("2/2 verificaciones", { exact: true }).waitFor();
  console.log("PASS Taller exige GPS y confirmación del taller y se recupera desde el adaptador de nube al recargar.");

  await status("Taller").click();
  await modal.getByRole("combobox").selectOption("custodia");
  await modal.getByRole("button", { name: "Confirmar", exact: true }).click();
  await waitRequests(2); await resolveStatus(1, true);
  await modal.getByText("No se pudo actualizar el estado.", { exact: false }).waitFor();
  assert.equal(await status("Taller").count(), 1);
  assert.equal(await page.evaluate(() => window.syncPayloads.length), 1);
  assert.equal(await page.evaluate(() => window.db.fleet_units_cloud[0].operational_status), "taller");
  assert.equal(await page.getByText("2/2 verificaciones", { exact: true }).count(), 1);
  await modal.getByRole("button", { name: "Cancelar", exact: true }).click();
  console.log("PASS fallo de guardado: no cambia la tabla, el cliente ni la etiqueta.");

  await page.setViewportSize({ width: 390, height: 844 });
  await status("Taller").click();
  await modal.getByRole("combobox").selectOption("libre");
  await modal.getByText(/pasara a Clientes archivados/).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  fs.mkdirSync("artifacts", { recursive: true });
  await page.screenshot({ path: "artifacts/receivables-v21-status-dialog-mobile.png" });
  await modal.getByRole("button", { name: "Confirmar", exact: true }).click();
  await waitRequests(3); await resolveStatus(2);
  await status("LIBRE").waitFor();
  assert.equal(await page.locator(".ar-essential-client-name").innerText(), "Sin cliente activo");
  assert.deepEqual(await page.evaluate(() => window.syncPayloads[1].archivedClientIds), ["client-a"]);
  assert.equal(await page.evaluate(() => window.db.fleet_units_cloud[0].operational_status), "libre");
  await page.waitForFunction(() => {
    const checks = window.db.street_management_items_cloud.find(row => row.client_id === "client-a")?.data.operationalReviewChecks;
    return checks?.status === "libre" && !checks.gpsReviewed && !checks.billingGroupAbsent;
  });
  await page.evaluate(() => window.fixture.remount());
  await status("LIBRE").waitFor();
  await page.getByText("0/3 verificaciones", { exact: true }).waitFor();
  fs.mkdirSync("artifacts", { recursive: true });
  await page.screenshot({ path: "artifacts/receivables-v21-status-mobile.png" });
  console.log("PASS móvil y cambio a Libre: avisa del archivo del cliente y persiste después de recargar.");

  await page.evaluate(() => window.fixture.setActor(actor => ({ ...actor, canEdit: false })));
  await page.waitForFunction(() => !document.querySelector(".ar-unit-status-edit"));
  await page.evaluate(() => window.fixture.setActor(actor => ({ ...actor, canEdit: true, readOnly: true })));
  assert.equal(await status("LIBRE").count(), 0);
  assert.equal(await page.evaluate(() => window.statusRequests.length), 3);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log("PASS sin permisos o en solo lectura: no permite cambios. Sin solicitudes externas ni errores de interfaz.");
} finally { await browser.close(); }
