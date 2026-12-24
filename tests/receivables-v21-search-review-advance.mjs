import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const clients=['A00','A08','A09','B01'].map((unitId,i)=>({id:unitId,unitId,name:i===1?'José Pérez':'Cliente '+unitId,cedula:i===1?'8-123-456':'1-000-'+i,
 status:i===1||i===2?'libre':'activo',rentAmount:100,frequency:'monthly',installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,
 installmentsRemaining:7,balance:i===3?100:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2026-01-01T12:00:00Z'}));
window.writes=[];
function App(){const[actor,setActor]=useState({isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'}),[records,setRecords]=useState({});
window.fixture={setActor,setRecords};return <div className='cxc-v21-production'><Page clients={clients} payments={[]} routePermissions={actor}
lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} streetManagementData={records}
onStreetManagementPersist={value=>new Promise(resolve=>window.writes.push({value,resolve}))}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text, css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: "America/Panama" });
  page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-10T18:00:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/search-review") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const url = "http://127.0.0.1:5174/search-review";
  const waitUnit = id => page.waitForFunction(id => document.querySelector(".ar-essential-unit")?.textContent === id, id);
  const unit = () => page.locator(".ar-essential-unit").innerText();
  const search = page.getByRole("searchbox", { name: "Buscar unidad o cliente", exact: true });
  const find = async value => { await search.fill(value); await page.getByRole("button", { name: "Buscar", exact: true }).click(); };
  const next = page.getByRole("button", { name: "Siguiente", exact: true });
  const clearSearch = page.getByRole("button", { name: "Limpiar búsqueda", exact: true });
  const gps = page.getByRole("checkbox", { name: /GPS revisado/ }), billing = page.getByRole("checkbox", { name: /Sin grupo de facturación/ });
  const settle = async n => { await page.clock.runFor(800); await page.waitForFunction(n => window.writes.length === n, n); };
  const respond = (index, ok = true) => page.evaluate(({ index, ok }) => window.writes[index].resolve(ok), { index, ok });

  await page.goto(url); await waitUnit("A08");
  assert(await next.isDisabled(), "The initial pending unit still requires its review");
  for (const [query, expected] of [["a-09", "A09"], ["8123456", "A08"]]) {
    await find(query); await waitUnit(expected);
    assert(await next.isDisabled(), "Searching cannot complete the consulted unit's review");
  }
  await find("B01"); await page.getByText("No hay clientes para esos filtros", { exact: true }).waitFor();
  assert.equal(await page.locator(".ar-essential-unit").count(), 0, "Collector search cannot expose another portfolio");
  await page.getByRole("button", { name: "Limpiar búsqueda", exact: true }).click(); await waitUnit("A00");
  // Consultations can be left without marking a contact or operational review.
  for (const [width, height] of [[1366, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await find("jose perez"); await waitUnit("A08");
    assert.equal(await search.isDisabled(), false);
    assert.equal(await clearSearch.isDisabled(), false);
    assert(await next.isDisabled(), "Normal next-unit navigation still requires the review");
    await clearSearch.click(); await waitUnit("A00");
    await find("A08"); await waitUnit("A08");
    await find("A09"); await waitUnit("A09");
    await find("A0"); await waitUnit("A00");
    await next.click(); await waitUnit("A08");
    assert(await next.isDisabled());
    await clearSearch.click(); await waitUnit("A00");
    assert.equal(await page.evaluate(() => window.writes.length), 0, "Searching must not complete or save a management record");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  // Searching must also work from an incomplete unit in the normal list.
  await next.click(); await waitUnit("A08");
  await find("A09"); await waitUnit("A09");
  await find("jose perez"); await waitUnit("A08");
  assert.equal(await gps.isChecked(), false); assert.equal(await billing.isChecked(), false);
  await billing.check(); await settle(1); await respond(0);
  assert.equal(await unit(), "A08"); assert(await next.isDisabled(), "One saved check cannot unlock navigation");
  await gps.check(); await settle(2);
  assert.equal(await unit(), "A08", "Optimistic second check cannot advance");
  await find("A09"); await waitUnit("A09");
  await respond(1, false);
  await page.getByText("No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente.", { exact: true }).waitFor();
  assert.equal(await unit(), "A09", "A late failed save cannot switch the consulted unit");
  await find("A08"); await waitUnit("A08");
  assert(await gps.isChecked()); assert(await billing.isChecked());
  assert(await next.isDisabled()); assert.equal(await unit(), "A08");
  await page.getByRole("button", { name: "Reintentar guardado", exact: true }).click(); await settle(3); await respond(2);
  await page.locator(".ar-unit-attention").waitFor({ state: "detached" });
  assert.equal(await unit(), "A08", "Last search result cannot wrap to the first unit");
  await find("A0"); await waitUnit("A00"); await next.click(); await waitUnit("A08");
  await page.clock.runFor(1000); assert.equal(await unit(), "A08", "Loading previously completed checks cannot auto-advance");
  await gps.uncheck(); await settle(4); await respond(3);
  await gps.check(); await settle(5); await respond(4); await waitUnit("A09");
  assert(await next.isDisabled());
  // Reverse order, cancellation while saving, and the final physical unit.
  await gps.check(); await settle(6); await respond(5);
  await billing.check(); await settle(7); await billing.uncheck(); await page.clock.runFor(800); await respond(6);
  await page.waitForFunction(() => window.writes.length === 8); await respond(7);
  await page.clock.runFor(100); assert.equal(await unit(), "A09"); assert(await next.isDisabled());
  await billing.check(); await settle(9); await respond(8);
  await page.locator(".ar-unit-attention").waitFor({ state: "detached" });
  assert.equal(await unit(), "A09");

  await page.evaluate(() => window.fixture.setActor({ isAdmin: true, currentUserId: "admin" })); await waitUnit("A08");
  for (const query of ["a-08", "jose perez", "8123456"]) {
    await find(query); await waitUnit("A08");
    await page.getByRole("button", { name: "Limpiar búsqueda", exact: true }).click(); await waitUnit("A00");
  }
  await find("B01"); await waitUnit("B01");
  await page.getByRole("button", { name: "Limpiar búsqueda", exact: true }).click(); await waitUnit("A00");
  await next.click(); await waitUnit("A08"); assert.equal(await next.isDisabled(), false, "ADMIN keeps free navigation");
  await gps.check(); await settle(10); await respond(9);
  await billing.check(); await settle(11); await next.click(); await waitUnit("A09"); await respond(10);
  await page.clock.runFor(100); assert.equal(await unit(), "A09", "Late save cannot skip after manual navigation");

  await page.getByRole("button", { name: "Sin marcar Contactado: 1", exact: true }).click(); await waitUnit("B01");
  await find("A08"); await waitUnit("A08");
  assert.equal(await page.locator(".ar-essential-unit").count(), 1, "Counter shortcuts cannot hide units from a later search");
  await page.getByRole("button", { name: "Limpiar búsqueda", exact: true }).click(); await waitUnit("A00");
  await page.getByRole("button", { name: "Ver todas", exact: true }).click(); await waitUnit("A00");

  for (const [width, height] of [[1366, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await find("sin coincidencia"); await page.getByText("No hay clientes para esos filtros", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Limpiar búsqueda", exact: true }).click(); await waitUnit("A00");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    fs.mkdirSync("artifacts", { recursive: true });
    await page.screenshot({ path: `artifacts/receivables-v21-search-${width}.png` });
  }
  // An active client with debt must also remain available for consultation.
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "200b40bb-c823-4267-b9f0-9f603b27539e" }));
  await waitUnit("B01");
  for (const [width, height] of [[1366, 768], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await find("B01"); await waitUnit("B01");
    assert(await next.isDisabled());
    assert.equal(await search.isDisabled(), false);
    await clearSearch.click();
    assert.equal(await search.inputValue(), ""); await waitUnit("B01");
    await find("sin coincidencia"); await page.getByText("No hay clientes para esos filtros", { exact: true }).waitFor();
    await clearSearch.click(); await waitUnit("B01");
    assert.equal(await page.evaluate(() => window.writes.length), 11, "Consulting a debtor must not mark the management as completed");
    assert(await page.getByRole("button", { name: /^Contacto por la tarde:/ }).isDisabled(), "Searching cannot unlock the next shift");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS cobrador busca por unidad, nombre y cédula en su cartera, limpia y vuelve al listado sin completar gestión, incluso con guardados pendientes o fallidos; avance normal y ADMIN conservados; 3 tamaños, sin solicitudes reales.");
} finally { await browser.close(); }
