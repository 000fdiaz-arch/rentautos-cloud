import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

// Bundle the actual page with Supabase disabled. Every browser request is intercepted;
// contact changes persist only in this fixture's memory.
const contents = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ReceivablesV21Page from "./src/pages/ReceivablesV21Page";
import AppNavigation from "./src/app/AppNavigation";
import "./src/styles.css";
const clients = [];
const settings = { active: false, dailyAmount: 0, chargeLabel: "Mora", selectedUnits: [] };
const records = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["mock-" + (i + 1), {
  status: [0, 1, 4, 5].includes(i) ? "pending" : "contacted", comment: "", updatedAt: "2026-12-02T15:00:00Z",
  ...(i === 1 ? { dailyContactAttemptsByDate: { "2026-12-02": { morning: { result: "contacted" } } } } : {})
}]));
const receipts = [
  { id: "p0", clientId: "mock-3", dateApplied: "2026-11-30", amountReceived: 40, appliedToRent: 35, paymentMethod: "Efectivo" },
  { id: "p1", clientId: "mock-3", dateApplied: "2026-12-02", amountReceived: 20, appliedToRent: 15, paymentMethod: "Efectivo" },
  { id: "p2", clientId: "mock-3", dateApplied: "2026-12-02", amountReceived: 5, appliedToRent: 5, paymentMethod: "Efectivo" },
  { id: "p3", clientId: "mock-7", dateApplied: "2026-12-02", amountReceived: .01, paymentMethod: "Efectivo" }
];
function App() {
  const [payments, setPayments] = useState(receipts);
  const [management, setManagement] = useState(records);
  const [actor, setActor] = useState({ isAdmin: true, currentUserId: "admin-fixture", currentUserEmail: "admin@example.test" });
  const [clientRows, setClientRows] = useState(clients);
  window.fixture = { setPayments, setManagement, records, receipts, setActor, setClientRows };
  return <><AppNavigation page="receivables_v21" canViewClients canViewPayments canViewReceivables canViewRouteSearch canViewSettings syncStatus="ok" onPageChange={() => {}} onSignOut={() => {}} />
    <main className="page"><div className="cxc-v21-production"><ReceivablesV21Page clients={clientRows} payments={payments} lateFeeSettings={settings} routePermissions={actor}
      streetManagementData={management} onStreetManagementPersist={value => { window.persisted = value; return true; }} />
    </div></main></>;
}
createRoot(document.getElementById("root")).render(<App />);
`;
const built = await build({
  stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" },
  loader: { ".png": "dataurl", ".svg": "dataurl" }
});
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script></body></html>';
fs.mkdirSync("artifacts", { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await page.clock.install({ time: new Date("2026-12-02T23:30:00Z") });
  const errors = [], externalRequests = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/contact-filter-review") return route.fulfill({ contentType: "text/html", body: html });
    externalRequests.push(route.request().url());
    return route.abort();
  });
  const counters = page.getByRole("region", { name: "Resumen de contactos de hoy" });
  const nav = page.getByRole("navigation", { name: "Navegación de unidades" });
  const counter = index => counters.locator(".ar-contact-counter").nth(index);
  const unit = () => page.locator(".ar-essential-unit").innerText();
  const counts = () => counters.locator(".ar-contact-counter > strong").allTextContents();
  const waitCounts = expectedCounts => page.waitForFunction(expectedCounts => JSON.stringify([...document.querySelectorAll(".ar-contact-counter > strong")].map(element => element.textContent)) === JSON.stringify(expectedCounts), expectedCounts);
  const expected = [
    ["A-101", "T-311"], ["A-101", "B-205", "T-311"], ["A-101", "B-205", "T-311"],
    ["A-101", "B-205", "T-311"], ["B-119", "C-044"], ["C-071", "D-010", "D-404"], ["T-090"]
  ];
  const completeUnits = ["A-101", "A-118", "B-119", "B-205", "C-044", "C-071", "D-010", "D-404", "T-090", "T-311"];
  for (const [width, height] of [[1366, 768], [1280, 720], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/contact-filter-review");
    await counter(0).waitFor();
    await page.waitForFunction(() => document.querySelector(".ar-contact-counter--paid > strong")?.textContent === "2");
    assert.deepEqual(await counts(), ["2", "3", "3", "3", "2", "3", "1"]);
    for (let group = 0; group < 7; group++) {
      await counter(group).click();
      assert.equal(await counter(group).getAttribute("aria-pressed"), "true");
      const orderedUnits = group === 1 || group === 2 ? expected[group] : completeUnits;
      const startIndex = group === 0 ? 0 : orderedUnits.indexOf(expected[group][0]);
      const traversal = orderedUnits.slice(startIndex);
      const seen = [];
      for (let i = 0; i < traversal.length; i++) {
        if (i) await nav.getByRole("button", { name: "Siguiente", exact: true }).click();
        assert.equal(await page.locator(".ar-card-row").count(), 1);
        seen.push(await unit());
        const weekly = page.getByRole("region", { name: "Cumplimiento de renta semanal", exact: true });
        assert.equal(await weekly.count(), ["C-044", "C-071"].includes(seen.at(-1)) ? 1 : 0);
        if (seen.at(-1) === "C-044") {
          assert.deepEqual(await weekly.locator(".ar-weekly-rent-values strong").allTextContents(), ["$55.00", "$50.00"]);
          assert.equal(await weekly.getByText("Total recibido", { exact: true }).isVisible(), false);
          assert.equal(await weekly.locator(".ar-weekly-rent-installments").innerText(), "1 de 3 letras pagadas");
          await weekly.locator("summary").click();
          assert.equal(await weekly.getByText("Total recibido", { exact: true }).isVisible(), true);
          assert.match(await weekly.locator(".ar-weekly-rent-foot").innerText(), /Abono parcial: \$20.00/);
          await weekly.locator("summary").click();
          assert.equal(await weekly.locator("progress").count(), 0);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (width > 1100) {
            const bounds = await page.evaluate(() => {
              const finance = document.querySelector(".ar-essential-financial").getBoundingClientRect();
              const balances = document.querySelector(".ar-collector-debt-list").getBoundingClientRect();
              const weekly = document.querySelector(".ar-weekly-rent").getBoundingClientRect();
              return { financeBottom: finance.bottom, balancesBottom: balances.bottom, weeklyTop: weekly.top, weeklyBottom: weekly.bottom, financeTop: finance.top };
            });
            assert(bounds.balancesBottom <= bounds.financeBottom + 1 && bounds.weeklyBottom <= bounds.financeBottom + 1 && bounds.weeklyTop >= bounds.financeTop, JSON.stringify(bounds));
          }
          await page.screenshot({ path: "artifacts/receivables-v21-weekly-" + width + ".png" });
        }
        assert.equal(await nav.locator("strong").innerText(), "Unidad " + (startIndex + i + 1) + " de " + orderedUnits.length);
      }
      assert.deepEqual(seen, traversal, "Morning/results preserve the complete list; afternoon/night traverse their pending cases only");
      assert(await nav.getByRole("button", { name: "Siguiente", exact: true }).isDisabled());
      if (traversal.length > 1) {
        await nav.getByRole("button", { name: "Anterior", exact: true }).click();
        assert.equal(await unit(), traversal.at(-2));
      } else assert.equal(await nav.getByRole("button", { name: "Anterior", exact: true }).isDisabled(), true);
      assert.deepEqual(await counts(), ["2", "3", "3", "3", "2", "3", "1"]);
    }
    await counters.getByRole("button", { name: "Ver todas", exact: true }).click();
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 10");
    await counter(1).click();
    assert.equal(await unit(), "A-101");
    await page.screenshot({ path: "artifacts/receivables-v21-filter-" + width + ".png" });
    console.log("PASS " + width + "px: cifras conservadas; Mañana completa, Tarde/Noche filtradas; una unidad a la vez y sin vuelta al inicio.");
  }
  for (const [width, height] of [[1366, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/contact-filter-review");
    await page.waitForFunction(() => document.querySelector(".ar-contact-counter--paid > strong")?.textContent === "2");
    await counter(3).click();
    for (let i = 0; i < 3; i++) await nav.getByRole("button", { name: "Siguiente", exact: true }).click();
    assert.equal(await unit(), "B-205");
    await page.locator(".ar-essential-management select").selectOption("contacted");
    await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === "C-044");
    assert.equal(await unit(), "C-044", "Already Contactado units stay immediately after B-205");
    assert.equal(await nav.locator("strong").innerText(), "Unidad 5 de 10");
    for (let i = 0; i < 5; i++) await nav.getByRole("button", { name: "Siguiente", exact: true }).click();
    assert.equal(await unit(), "T-311");
    await page.locator(".ar-essential-management select").selectOption("contacted");
    await page.waitForFunction(() => document.querySelectorAll('.ar-contact-counter > strong')[3]?.textContent === "1");
    assert.equal(await unit(), "T-311", "Completing the final unit cannot wrap to a remaining pending case");
    await counter(3).click();
    assert.equal(await unit(), "A-101");
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 10");
    await page.locator(".ar-essential-management select").selectOption("contacted");
    await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === "A-118");
    assert.equal((await counts())[3], "0");

    await page.goto("http://127.0.0.1:5174/contact-filter-review");
    await counter(1).waitFor();
    await counter(1).click();
    assert.equal(await unit(), "A-101");
    await page.getByRole("checkbox", { name: /Tarde: contactado/ }).click();
    await page.locator(".ar-daily-contact-save-state.is-error").waitFor();
    assert.equal(await unit(), "A-101");
    assert.equal((await counts())[1], "3");
    await page.evaluate(() => window.fixture.setManagement({
      ...window.fixture.records,
      "mock-1": { ...window.fixture.records["mock-1"], updatedAt: new Date(Date.now()+1000).toISOString(),
        dailyContactAttemptsByDate: { "2026-12-02": { afternoon: { result: "contacted" } } } }
    }));
    await page.waitForFunction(() => document.querySelectorAll('.ar-contact-counter > strong')[1]?.textContent === "2");
    assert.equal(await unit(), "B-205", "A confirmed external check reclassifies the afternoon list to its next pending unit");
    assert.equal((await counts())[1], "2");
    assert.equal((await counts())[3], "3");
    console.log("PASS " + width + "px: contactos avanzan a la unidad inmediata, la última se conserva, Mañana conserva la cartera completa y Tarde se reclasifica con los checks confirmados.");
  }
  for (const [width, height] of [[1366, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("http://127.0.0.1:5174/contact-filter-review");
    await counter(0).waitFor();
    await page.evaluate(() => {
      const units = ["A01", "C01", "E01", "B01", "D01", "T01", "A02", "B02", "F01", "D02"];
      window.fixture.setClientRows(units.map((unitId, index) => ({
        id: "mock-" + (index + 1), unitId, name: "Cliente " + unitId, cedula: "id-" + index,
        rentAmount: 100, frequency: "monthly", installmentsAgreed: 12, installmentsIssued: 6,
        installmentsPaid: 5, installmentsRemaining: 7, otherCharges: [], balance: 100,
        advanceBalance: 0, savings: 0, createdAt: "2026-06-02T12:00:00Z", status: "activo"
      })));
      // These previously attended records keep the contact queue open by turn;
      // the separate attention-gate suite covers incomplete units and failures.
      window.fixture.setManagement(Object.fromEntries(Object.entries(window.fixture.records).map(([id,record]) => [id, {
        ...record, status:record.status==="pending"?"no_answer":record.status,
        supportNote:"Resultado anterior guardado; continuar el seguimiento por turno."
      }])));
      window.fixture.setPayments([...window.fixture.receipts, {
        id: "jose-payment", clientId: "mock-4", dateApplied: "2026-12-02", amountReceived: 40, paymentMethod: "Efectivo"
      }]);
    });
    const portfolios = page.getByRole("group", { name: "Seleccionar cartera", exact: true });
    const readUnits = async expectedUnits => {
      const seen = [];
      for (let i = 0; i < expectedUnits.length; i++) {
        if (i) await nav.getByRole("button", { name: "Siguiente", exact: true }).click();
        seen.push(await unit());
        assert.equal(await page.locator(".ar-card-row").count(), 1);
      }
      assert.deepEqual(seen, expectedUnits);
    };
    await portfolios.getByRole("button", { name: "Ambar · A, C", exact: true }).click();
    await waitCounts(["1", "2", "2", "2", "1", "0", "0"]);
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 3");
    assert.deepEqual(await counts(), ["1", "2", "2", "2", "1", "0", "0"]);
    assert.equal((await counter(4).innerText()).includes("$"), false);
    await readUnits(["A01", "A02", "C01"]);
    await counter(4).click();
    await readUnits(["A02"]);
    await counters.getByRole("button", { name: "Ver todas", exact: true }).click();
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 3");
    await portfolios.getByRole("button", { name: "José · B, D", exact: true }).click();
    await waitCounts(["1", "1", "1", "1", "1", "2", "0"]);
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 4");
    assert.deepEqual(await counts(), ["1", "1", "1", "1", "1", "2", "0"]);
    assert.equal((await counter(4).innerText()).includes("$"), false);
    await readUnits(["B01", "B02", "D01", "D02"]);
    await portfolios.getByRole("button", { name: "Nuevo cobrador · E, T", exact: true }).click();
    await waitCounts(["1", "1", "1", "1", "1", "0", "0"]);
    await readUnits(["E01", "T01"]);
    await portfolios.getByRole("button", { name: "Todos", exact: true }).click();
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 10");
    assert.equal((await counter(4).innerText()).includes("$"), false);

    await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "c7aa8241-3de1-44e0-a2f7-533e672d3f19", currentUserEmail: "ambary@auth.rentautos.local" }));
    await page.waitForFunction(() => document.querySelector(".ar-collector-portfolio > strong")?.textContent === "Ambar · A, C");
    await waitCounts(["1", "🔒", "🔒", "2", "1", "0", "0"]);
    assert.equal(await portfolios.count(), 0);
    assert.deepEqual(await counts(), ["1", "🔒", "🔒", "2", "1", "0", "0"]);
    await readUnits(["A01", "A02", "C01"]);
    await counters.getByRole("button", { name: "Ver todas", exact: true }).click();
    assert.equal(await nav.locator("strong").innerText(), "Unidad 1 de 3"); // All in her portfolio, not all company units.
    await counter(3).click();
    assert.equal(await unit(), "A01");
    await page.locator(".ar-essential-management select").selectOption("contacted");
    await page.waitForFunction(() => document.querySelector('.ar-essential-unit')?.textContent === "A02");
    assert.equal(await unit(), "A02", "Ambar must see the already Contactado unit before C01");
    await nav.getByRole("button", { name: "Siguiente", exact: true }).click();
    assert.equal(await unit(), "C01");
    await page.waitForFunction(() => window.persisted?.["mock-1"]?.status === "contacted");
    assert.equal(await page.evaluate(() => window.persisted["mock-5"].status), "no_answer");
    assert.equal(await page.evaluate(() => window.persisted["mock-6"].status), "no_answer");
    assert.equal((await counts())[3], "1");
    await page.screenshot({ path: "artifacts/receivables-v21-ambar-" + width + ".png" });

    await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "200b40bb-c823-4267-b9f0-9f603b27539e", currentUserEmail: "jose@auth.rentautos.local" }));
    await page.waitForFunction(() => document.querySelector(".ar-collector-portfolio > strong")?.textContent === "José · B, D");
    await waitCounts(["1", "🔒", "🔒", "1", "1", "2", "0"]);
    assert.equal(await portfolios.count(), 0);
    assert.deepEqual(await counts(), ["1", "🔒", "🔒", "1", "1", "2", "0"]);
    await readUnits(["B01", "B02", "D01", "D02"]);
    await counter(4).click();
    assert.equal(await unit(), "B01");
    assert.equal(await page.locator(".ar-client-payment-today > strong").innerText(), "$40.00");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "artifacts/receivables-v21-jose-" + width + ".png" });

    await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "unassigned", currentUserEmail: "otro@auth.rentautos.local" }));
    await page.getByText("No tienes una cartera asignada", { exact: true }).waitFor();
    assert.equal(await counters.count(), 0);
    assert.equal(await page.locator(".ar-card-row").count(), 0);
    console.log("PASS " + width + "px: acceso automático por usuario, A/C para Ambar, B/D para José, contadores y montos separados, administrador puede ver ambas y usuario desconocido sin cartera.");
  }
  // Regression for every configured collector: one true morning pending, one
  // already Contactado without a checkbox, and one pending with its check saved.
  await page.goto("http://127.0.0.1:5174/contact-filter-review");
  await counter(0).waitFor();
  await page.evaluate(() => localStorage.setItem("rentautos.cxc-v21.collector-portfolios.v1:local", JSON.stringify({ revision: 1, data: { version: 1, collectors: [
    {id:"ambar",name:"Ambar",groups:["A","C"],userId:"c7aa8241-3de1-44e0-a2f7-533e672d3f19",emails:[]},
    {id:"jose",name:"José",groups:["B","D"],userId:"200b40bb-c823-4267-b9f0-9f603b27539e",emails:[]},
    {id:"yomira",name:"Yomira",groups:["E","T"],userId:"33333333-3333-4333-8333-333333333333",emails:[]}
  ]} })));
  await page.reload();await counter(0).waitFor();
  await page.evaluate(() => {
    const units=["A55","A02","C01","B55","B02","D01","E55","E02","T01"];
    const records={};
    window.fixture.setClientRows(units.map((unitId,i)=>{
      const id="regression-"+unitId;
      records[id]={status:i%3===1?"contacted":"pending",comment:"",updatedAt:new Date(Date.now()+10000).toISOString(),
        ...(i%3===2?{dailyContactAttemptsByDate:{"2026-12-02":{morning:{result:"contacted",updatedAt:new Date().toISOString()}}}}:{})};
      return {id,unitId,name:"Cliente "+unitId,cedula:id,rentAmount:100,frequency:"monthly",installmentsAgreed:12,
        installmentsPaid:5,installmentsRemaining:7,balance:100,advanceBalance:0,savings:0,otherCharges:[],createdAt:"2026-06-02T12:00:00Z",status:"activo"};
    }));
    window.fixture.setManagement(records);
  });
  for (const [id,name,expectedUnit] of [
    ["c7aa8241-3de1-44e0-a2f7-533e672d3f19","Ambar","A55"],
    ["200b40bb-c823-4267-b9f0-9f603b27539e","José","B55"],
    ["33333333-3333-4333-8333-333333333333","Yomira","E55"]
  ]) {
    await page.evaluate(id=>window.fixture.setActor({isAdmin:false,currentUserId:id}),id);
    await page.waitForFunction(name=>document.querySelector(".ar-collector-portfolio > strong")?.textContent.startsWith(name),name);
    await waitCounts(["1","🔒","🔒","2","0","1","0"]);
    await counter(0).click();
    assert.equal(await unit(),expectedUnit.replace("55","02"),"Morning starts with the first unit even when already Contactado");
    assert.equal(await nav.locator("strong").innerText(),"Unidad 1 de 3");
    assert.equal(await counter(1).isDisabled(),true);
  }
  console.log("PASS regresión común: Ambar, José y Yomira conservan sus cifras reales; los accesos a pendientes mantienen Contactados y checks guardados dentro del recorrido completo.");
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  console.log("PASS página real: conserva notas, mantiene todas las unidades tras contacto y reclasifica contadores sin alterar el recorrido; sin solicitudes externas.");
} finally {
  await browser.close();
}
