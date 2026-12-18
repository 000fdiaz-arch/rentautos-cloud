import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const clients=['C02','C03','C04','C05','C06','B01'].map(unitId=>({id:unitId,unitId,name:'Cliente '+unitId,
 status:'activo',rentAmount:34,frequency:'daily',balance:65,advanceBalance:0,savings:0,otherCharges:[],
 installmentsAgreed:100,installmentsIssued:10,installmentsPaid:8,installmentsRemaining:92,createdAt:'2026-09-01T12:00:00Z'}));
const records=Object.fromEntries(clients.map(row=>[row.id,{status:['C03','C05'].includes(row.id)?'no_answer':'contacted',
 comment:'',supportNote:'Seguimiento guardado.',updatedAt:'2026-12-15T16:04:52Z'}]));
window.writes=[];
function App(){const[management,setManagement]=useState(records),[payments,setPayments]=useState([]);
 const[actor,setActor]=useState({isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'});
 window.fixture={setManagement,setPayments,setActor,records};
 return <div className='cxc-v21-production'><Page clients={clients} payments={payments} routePermissions={actor}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} streetManagementData={management}
 onStreetManagementPersist={value=>new Promise(resolve=>window.writes.push({value,resolve}))}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ timezoneId: "America/Panama" });
  page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-15T16:45:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/complete-traversal") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const unit = () => page.locator(".ar-essential-unit").innerText();
  const waitUnit = id => page.waitForFunction(id => document.querySelector(".ar-essential-unit")?.textContent === id, id);
  const next = page.getByRole("button", { name: "Siguiente", exact: true });
  const previous = page.getByRole("button", { name: "Anterior", exact: true });
  const counters = page.getByRole("region", { name: "Resumen de contactos de hoy" });
  const position = page.locator(".ar-ledger-pagination-status strong");
  const result = id => page.getByRole("combobox", { name: "Gestión de " + id, exact: true });
  const settle = async n => { await page.clock.runFor(800); await page.waitForFunction(n => window.writes.length === n, n); };
  const respond = (index, ok = true) => page.evaluate(({ index, ok }) => window.writes[index].resolve(ok), { index, ok });

  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("http://127.0.0.1:5174/complete-traversal"); await waitUnit("C02");
    await counters.getByRole("button", { name: "Sin marcar Contactado: 2", exact: true }).click(); await waitUnit("C03");
    assert.equal(await position.innerText(), "Unidad 2 de 5", "A counter locates a case within the whole portfolio");
    await next.click(); await waitUnit("C04");
    assert.equal(await result("C04").inputValue(), "contacted", "C04 remains in the sequence despite its route-review Contactado status");
    await page.evaluate(() => window.fixture.setManagement({ ...window.fixture.records, C05: { ...window.fixture.records.C05, status: "contacted" } }));
    await page.clock.runFor(1000); assert.equal(await unit(), "C04", "A live status update cannot move the visible unit");
    await next.click(); await waitUnit("C05"); await next.click(); await waitUnit("C06");
    assert.equal(await next.isDisabled(), true); assert.equal(await position.innerText(), "Unidad 5 de 5");
    await previous.click(); await waitUnit("C05"); await previous.click(); await waitUnit("C04");
    await counters.getByRole("button", { name: "Contacto por la mañana: 1 pendientes", exact: true }).click(); await waitUnit("C02");
    await next.click(); await waitUnit("C03");
    await next.click(); await waitUnit("C04");
    await page.evaluate(() => window.fixture.setPayments([{ id: "payment-C04", clientId: "C04", clientUnit: "C04", dateApplied: "2026-12-15", amountReceived: 41.04, appliedToRent: 41, paymentMethod: "ACH Express" }]));
    await counters.getByRole("button", { name: "Contactado, pagó hoy: 1", exact: true }).waitFor();
    assert.equal(await unit(), "C04", "Payment reclassification cannot remove C04");
    await counters.getByRole("button", { name: "Contactado, pagó hoy: 1", exact: true }).click(); await waitUnit("C04");
    await next.click(); await waitUnit("C05");
    await counters.getByRole("button", { name: "Contactado, no pagó hoy, renta al día: 0", exact: true }).click();
    assert.equal(await unit(), "C05", "An empty counter cannot empty the traversal");
    await counters.getByRole("button", { name: "Ver todas", exact: true }).click(); await waitUnit("C02");
    assert.equal(await position.innerText(), "Unidad 1 de 5");
    assert.equal(await page.locator(".ar-card-row").count(), 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    fs.mkdirSync("artifacts", { recursive: true });
    await page.screenshot({ path: "artifacts/cxc-recorrido-completo-" + width + ".png" });
    // Each viewport starts a fresh traversal; refresh persistence has its own fixture.
    await page.evaluate(() => {
      for (const storage of [localStorage, sessionStorage]) for (const key of Object.keys(storage)) if (key.startsWith('cxc.v21.view:')) storage.removeItem(key);
    });
  }

  await page.goto("http://127.0.0.1:5174/complete-traversal"); await waitUnit("C02");
  await counters.getByRole("button", { name: "Sin marcar Contactado: 2", exact: true }).click(); await waitUnit("C03");
  await result("C03").selectOption("contacted"); await settle(1);
  assert.equal(await unit(), "C03", "Optimistic status cannot advance");
  await respond(0, false); await page.getByRole("button", { name: "Reintentar guardado", exact: true }).waitFor();
  assert.equal(await unit(), "C03"); assert.equal(await next.isDisabled(), true);
  await page.getByRole("button", { name: "Reintentar guardado", exact: true }).click(); await settle(2);
  await respond(1); await waitUnit("C04"); await page.clock.runFor(3000);
  assert.equal(await unit(), "C04", "Confirmed management advances once to the immediately next Contactado unit");
  await next.click(); await waitUnit("C05");
  await result("C05").selectOption("contacted"); await settle(3); await respond(2); await waitUnit("C06");
  assert.equal(await next.isDisabled(), true);
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "200b40bb-c823-4267-b9f0-9f603b27539e" }));
  await waitUnit("B01"); assert.equal(await position.innerText(), "Unidad 1 de 1");
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS complete portfolio traversal: C03 → Contactado C04 → C05; counters locate without filtering, live updates preserve selection, confirmed saves advance once, failures stay, end never wraps, mobile and portfolio isolation preserved. Zero remote requests.");
} finally { await browser.close(); }
