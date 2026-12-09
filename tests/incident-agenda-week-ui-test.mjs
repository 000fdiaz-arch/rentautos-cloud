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
  assert.ok(request.method() === "GET" || endpoint.endsWith("/rpc/read_control_units_snapshot"), "La vista semanal no modifica otros módulos");
  return route.fulfill({ json: [] });
});
const agenda = page.getByRole("region", { name: "Agenda de siniestros", exact: true });
const day = date => agenda.locator(`button[data-agenda-week-date="${date}"]`);
const row = title => agenda.locator(".incident-agenda-item").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const view = name => agenda.getByRole("button", { name, exact: true }).click();
try {
  await page.goto(`${url}/tests/fixtures/incident-agenda.html`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /^Agenda / }).click();
  await row("Inspección programada").waitFor();
  assert.equal(await agenda.getByRole("button", { name: "Lista de pendientes", exact: true }).getAttribute("aria-pressed"), "true");
  await view("Vista semanal");
  await agenda.getByRole("heading", { name: "30 nov 2026 – 6 dic 2026", exact: true }).waitFor();
  assert.equal(await agenda.locator(".incident-agenda-week-day").count(), 7);
  assert.equal(await day("2026-12-05").getAttribute("aria-current"), "date");
  assert.equal(await day("2026-12-05").getAttribute("aria-pressed"), "true");
  assert.match(await day("2026-12-05").getAttribute("aria-label"), /6 eventos/);
  assert.equal(await day("2026-12-05").locator(".incident-agenda-calendar-event").count(), 4);
  await day("2026-12-05").getByText("+2 más", { exact: true }).waitFor();
  assert.match(await day("2026-12-05").locator(".incident-agenda-calendar-event").first().textContent(), /Juicio · D54/);
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 6, "Detalle de todos los eventos del día, incluidos los resumidos");
  await row("Juicio · D54").getByRole("button", { name: "Ver juicio", exact: true }).waitFor();
  assert.equal(await row("Juicio · D54").getByRole("button", { name: "Completar", exact: true }).count(), 0);
  await day("2026-11-30").click();
  await row("Entrega de noviembre").waitFor();
  await view("Calendario mensual");
  await agenda.getByRole("heading", { name: "Noviembre de 2026", exact: true }).waitFor();
  await view("Vista semanal");
  await view("Semana siguiente");
  await agenda.getByRole("heading", { name: "7 dic 2026 – 13 dic 2026", exact: true }).waitFor();
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 0);
  await view("Semana anterior");
  await view("Ir a esta semana");
  await row("Inspección programada").waitFor();
  await agenda.getByLabel("Fecha de la semana", { exact: true }).fill("2027-01-01");
  await agenda.getByRole("heading", { name: "28 dic 2026 – 3 ene 2027", exact: true }).waitFor();
  await day("2027-01-01").click();
  await row("Cita de enero").waitFor();
  await view("Lista de pendientes");
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 8);
  await view("Calendario mensual");
  await agenda.getByRole("heading", { name: "Enero de 2027", exact: true }).waitFor();
  await view("Vista semanal");
  await view("Ir a esta semana");
  await agenda.getByRole("searchbox", { name: "Buscar en agenda" }).fill("Inspección programada");
  assert.match(await day("2026-12-05").getAttribute("aria-label"), /1 evento\b/);
  await view("Calendario mensual");
  assert.match(await agenda.locator('[data-agenda-date="2026-12-05"]').getAttribute("aria-label"), /1 evento\b/);
  await view("Lista de pendientes");
  assert.equal(await agenda.locator(".incident-agenda-item").count(), 1);
  await agenda.getByRole("searchbox", { name: "Buscar en agenda" }).fill("");
  await view("Vista semanal");
  await day("2026-12-06").click();
  await view("+ Agendar para este día");
  let form = agenda.getByRole("form", { name: "Nueva cita o recordatorio" });
  assert.equal(await form.getByLabel("Fecha", { exact: true }).inputValue(), "2026-12-06");
  await form.getByLabel("Título", { exact: true }).fill("Cita semanal de prueba");
  await form.getByLabel("Hora (opcional)").fill("16:30");
  await form.getByRole("button", { name: "Guardar recordatorio", exact: true }).click();
  await row("Cita semanal de prueba").waitFor();
  assert.match(await day("2026-12-06").getAttribute("aria-label"), /1 evento\b/);
  await row("Cita semanal de prueba").getByRole("button", { name: "Editar / Reprogramar", exact: true }).click();
  form = agenda.getByRole("form", { name: "Editar o reprogramar recordatorio" });
  await form.getByLabel("Fecha", { exact: true }).fill("2026-12-15");
  await form.getByRole("button", { name: "Guardar recordatorio", exact: true }).click();
  await form.waitFor({ state: "detached" });
  await agenda.getByRole("heading", { name: "14 dic 2026 – 20 dic 2026", exact: true }).waitFor();
  assert.equal(await day("2026-12-15").getAttribute("aria-pressed"), "true");
  assert.equal(await agenda.getByRole("button", { name: "Vista semanal", exact: true }).getAttribute("aria-pressed"), "true");
  await view("Semana anterior");
  await view("Semana anterior");
  assert.match(await day("2026-12-06").getAttribute("aria-label"), /0 eventos/);
  await view("Semana siguiente");
  await view("Semana siguiente");
  await day("2026-12-15").click();
  await row("Cita semanal de prueba").getByRole("button", { name: "Completar", exact: true }).click();
  await row("Cita semanal de prueba").waitFor({ state: "detached" });
  assert.match(await day("2026-12-15").getAttribute("aria-label"), /0 eventos/);
  await agenda.getByRole("button", { name: /^Completados / }).click();
  await row("Cita semanal de prueba").waitFor();
  assert.equal(await day("2026-12-15").locator(".is-completed").count(), 1);
  await row("Cita semanal de prueba").getByText("Historial (3)", { exact: true }).click();
  await row("Cita semanal de prueba").getByText("Reprogramado", { exact: true }).waitFor();
  await view("Calendario mensual");
  assert.equal(await agenda.locator('[data-agenda-date="2026-12-15"] .is-completed').count(), 1);
  await view("Lista de pendientes");
  await row("Cita semanal de prueba").waitFor();
  await agenda.getByRole("button", { name: /^Pendientes / }).click();
  assert.equal(await row("Cita semanal de prueba").count(), 0);
  await view("Vista semanal");
  await view("Ir a esta semana");
  await agenda.getByRole("button", { name: /^Cancelados / }).click();
  await day("2026-12-06").click();
  await row("Cita cancelada").waitFor();
  assert.equal(await day("2026-12-06").locator(".is-cancelled").count(), 1);
  await agenda.getByRole("button", { name: /^Pendientes / }).click();
  await view("Ir a esta semana");
  mkdirSync("artifacts/incident-agenda-week", { recursive: true });
  await page.screenshot({ path: "artifacts/incident-agenda-week/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/incident-agenda-week/mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Semana móvil sin desbordamiento horizontal");
  await day("2026-12-06").click();
  await agenda.getByRole("heading", { name: "Agenda del 6 dic 2026", exact: true }).waitFor();
  assert.equal(await agenda.getByRole("button", { name: "+ Agendar para este día", exact: true }).isVisible(), true);
  await page.goto(`${url}/tests/fixtures/incident-agenda.html?readonly`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /^Agenda / }).click();
  await view("Vista semanal");
  await row("Inspección programada").waitFor();
  assert.equal(await agenda.getByRole("button", { name: /Agendar|Completar|Editar \/ Reprogramar/ }).count(), 0);
  assert.deepEqual(errors, []);
  console.log("OK semana UI: navegación entre meses/años, juicios, filtros y tres vistas, alta, reprogramación entre semanas, completar, historial, móvil y solo lectura.");
} finally { await browser.close(); }
