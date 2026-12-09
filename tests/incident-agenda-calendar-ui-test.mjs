import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const url = process.env.AGENDA_TEST_URL || "http://127.0.0.1:5196";
const stamp = "2026-12-05T15:00:00.000Z";
function record(id, title, date, time = "", status = "pending") {
  return { id, title, type: "Inspección", date, time, responsible: "Equipo de prueba", location: "Oficina", notes: "", reminderDays: 0, targetKind: null, targetId: null, status, version: 1, createdAt: stamp, updatedAt: stamp, history: [{ action: "created", at: stamp, by: "fixture", date, time }] };
}
let items = [
  record("inspection", "Inspección programada", "2026-12-05", "10:00"),
  ...[1, 2, 3, 4].map(i => record(`followup-${i}`, `Seguimiento ${i}`, "2026-12-05", `${10 + i}:00`)),
  record("november", "Entrega de noviembre", "2026-11-30"),
  record("january", "Cita de enero", "2027-01-01", "08:00"),
  record("completed", "Gestión realizada", "2026-12-05", "07:00", "completed"),
  record("cancelled", "Cita cancelada", "2026-12-06", "", "cancelled")
];
const trial = { id: "trial", unit: "D54", driver: "Conductor de prueba", incidentDate: "2026-11-20", trialDate: "2026-12-05", placeTime: "09:00", court: "Juzgado de prueba", status: "PENDIENTE", plate: "TEST", vehicleDamage: "Puerta", ticketStub: "TEST-1", trialDateHistory: [], judicialFollowUps: [], insuranceClaim: null, expenseInvoice: null, judicialOutcomeEvidence: null, createdAt: stamp, updatedAt: stamp };
const errors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await page.clock.setFixedTime(new Date(stamp));
page.on("pageerror", error => errors.push(error.message));
await page.routeWebSocket("**/realtime/**", socket => socket.close());
await page.route("**/rest/v1/**", async route => {
  const request = route.request();
  const endpoint = new URL(request.url()).pathname;
  const wrap = values => values.map(value => ({ id: value.id, data: value }));
  if (endpoint.endsWith("/incident_agenda_cloud")) return route.fulfill({ json: wrap(items) });
  if (endpoint.endsWith("/collision_cases_cloud")) return route.fulfill({ json: wrap([trial]) });
  if (endpoint.endsWith("/rpc/save_incident_agenda_item")) {
    const { p_item: draft, p_expected_version: version } = request.postDataJSON();
    const previous = items.find(item => item.id === draft.id);
    assert.equal(version, previous?.version ?? null);
    const action = !previous ? "created" : draft.status !== "pending" ? draft.status : previous.date !== draft.date ? "rescheduled" : "updated";
    const next = { ...draft, version: (previous?.version ?? 0) + 1, createdAt: previous?.createdAt ?? stamp, updatedAt: stamp, history: [...(previous?.history ?? []), { action, at: stamp, date: draft.date, time: draft.time, previousDate: previous?.date, previousTime: previous?.time }] };
    items = [...items.filter(item => item.id !== next.id), next];
    return route.fulfill({ json: next });
  }
  assert.ok(request.method() === "GET" || endpoint.endsWith("/rpc/read_control_units_snapshot"), "Calendario no modifica otros módulos");
  return route.fulfill({ json: [] });
});
const agenda = page.getByRole("region", { name: "Agenda de siniestros", exact: true });
const day = date => agenda.locator(`button[data-agenda-date="${date}"]`);
const row = title => agenda.locator(".incident-agenda-item").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
try {
  await page.goto(`${url}/tests/fixtures/incident-agenda.html`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /^Agenda / }).click();
  await row("Inspección programada").waitFor();
  assert.equal(await agenda.getByRole("button", { name: "Lista de pendientes", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 8);
  await agenda.getByRole("button", { name: "Calendario mensual", exact: true }).click();
  await agenda.getByRole("heading", { name: "Diciembre de 2026", exact: true }).waitFor();
  assert.equal(await agenda.locator(".incident-agenda-calendar-day").count(), 35);
  assert.equal(await day("2026-12-05").getAttribute("aria-current"), "date");
  assert.match(await day("2026-12-05").getAttribute("aria-label"), /6 eventos/);
  assert.equal(await day("2026-12-05").locator(".incident-agenda-calendar-event").count(), 3);
  await day("2026-12-05").getByText("+3 más", { exact: true }).waitFor();
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 6, "El detalle incluye todos los eventos aunque la celda los resuma");
  await row("Juicio · D54").getByRole("button", { name: "Ver juicio", exact: true }).waitFor();
  assert.equal(await row("Juicio · D54").getByRole("button", { name: "Completar", exact: true }).count(), 0);
  await agenda.getByRole("button", { name: "Mes siguiente", exact: true }).click();
  await agenda.getByRole("heading", { name: "Enero de 2027", exact: true }).waitFor();
  await day("2027-01-01").click();
  await row("Cita de enero").waitFor();
  await agenda.getByRole("button", { name: "Mes anterior", exact: true }).click();
  await agenda.getByRole("button", { name: "Mes anterior", exact: true }).click();
  await agenda.getByRole("heading", { name: "Noviembre de 2026", exact: true }).waitFor();
  // Selecting an adjacent-month day opens the corresponding month and its details.
  await day("2026-12-05").click();
  await agenda.getByRole("heading", { name: "Diciembre de 2026", exact: true }).waitFor();
  await agenda.getByRole("searchbox", { name: "Buscar en agenda" }).fill("Inspección programada");
  assert.match(await day("2026-12-05").getAttribute("aria-label"), /1 evento\b/);
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 1);
  await agenda.getByRole("button", { name: "Lista de pendientes", exact: true }).click();
  assert.equal(await agenda.locator(".incident-agenda-calendar").count(), 0);
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 1, "Alternar conserva los filtros y la búsqueda");
  await agenda.getByRole("searchbox", { name: "Buscar en agenda" }).fill("");
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 8);
  await agenda.getByRole("button", { name: "Calendario mensual", exact: true }).click();
  await day("2026-12-15").click();
  await agenda.getByRole("button", { name: "+ Agendar para este día", exact: true }).click();
  let form = agenda.getByRole("form", { name: "Nueva cita o recordatorio" });
  assert.equal(await form.getByLabel("Fecha", { exact: true }).inputValue(), "2026-12-15");
  await form.getByLabel("Título", { exact: true }).fill("Cita del calendario");
  await form.getByRole("button", { name: "Guardar recordatorio", exact: true }).click();
  await row("Cita del calendario").waitFor();
  assert.equal(await agenda.getByRole("button", { name: "Calendario mensual", exact: true }).getAttribute("aria-pressed"), "true");
  await row("Cita del calendario").getByRole("button", { name: "Editar / Reprogramar", exact: true }).click();
  form = agenda.getByRole("form", { name: "Editar o reprogramar recordatorio" });
  await form.getByLabel("Fecha", { exact: true }).fill("2026-12-17");
  await form.getByRole("button", { name: "Guardar recordatorio", exact: true }).click();
  await form.waitFor({ state: "detached" });
  assert.equal(await day("2026-12-17").getAttribute("aria-pressed"), "true");
  assert.match(await day("2026-12-15").getAttribute("aria-label"), /0 eventos/);
  assert.match(await day("2026-12-17").getAttribute("aria-label"), /1 evento\b/);
  await row("Cita del calendario").getByRole("button", { name: "Completar", exact: true }).click();
  await row("Cita del calendario").waitFor({ state: "detached" });
  assert.match(await day("2026-12-17").getAttribute("aria-label"), /0 eventos/);
  await agenda.getByRole("button", { name: /^Completados / }).click();
  await row("Cita del calendario").waitFor();
  assert.equal(await day("2026-12-17").locator(".is-completed").count(), 1);
  assert.equal(await row("Cita del calendario").getByRole("button", { name: "Completar", exact: true }).count(), 0);
  await agenda.getByRole("button", { name: /^Cancelados / }).click();
  await day("2026-12-06").click();
  await row("Cita cancelada").waitFor();
  assert.equal(await day("2026-12-06").locator(".is-cancelled").count(), 1);
  await agenda.getByRole("button", { name: /^Pendientes / }).click();
  await agenda.getByRole("button", { name: "Ir a hoy", exact: true }).click();
  mkdirSync("artifacts/incident-agenda-calendar", { recursive: true });
  await page.screenshot({ path: "artifacts/incident-agenda-calendar/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/incident-agenda-calendar/mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Calendario móvil sin desbordamiento horizontal");
  await day("2026-12-06").click();
  await agenda.getByRole("heading", { name: "Agenda del 6 dic 2026", exact: true }).waitFor();
  assert.equal(await agenda.getByRole("button", { name: "+ Agendar para este día", exact: true }).isVisible(), true);
  await page.goto(`${url}/tests/fixtures/incident-agenda.html?readonly`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /^Agenda / }).click();
  await agenda.getByRole("button", { name: "Calendario mensual", exact: true }).click();
  await row("Inspección programada").waitFor();
  assert.equal(await agenda.getByRole("button", { name: /Agendar|Completar|Editar \/ Reprogramar/ }).count(), 0);
  assert.deepEqual(errors, []);
  console.log("OK calendario UI: mes/año, días adyacentes, juicios, filtros compartidos, lista conservada, agendar por día, reprogramar/completar, móvil y solo lectura.");
} finally { await browser.close(); }
