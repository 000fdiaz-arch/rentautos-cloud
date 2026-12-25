import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const ambar = { isAdmin: false, currentUserId: "c7aa8241-3de1-44e0-a2f7-533e672d3f19" };
const jose = { isAdmin: false, currentUserId: "200b40bb-c823-4267-b9f0-9f603b27539e" };
const yomira = { isAdmin: false, currentUserId: "8928ab5f-4eda-4626-b199-ff117fc7ac5c" };
const config = process.env.CXC_SUNDAY_CONFIG_FILE ? JSON.parse(fs.readFileSync(process.env.CXC_SUNDAY_CONFIG_FILE, "utf8")) : { version: 1, collectors: [
  { id: "ambar", name: "Ambar", groups: ["A", "T"], userId: ambar.currentUserId, emails: [] },
  { id: "jose", name: "José", groups: ["B", "D"], userId: jose.currentUserId, emails: [] },
  { id: "collector-et", name: "Yomira", groups: ["C", "E"], userId: yomira.currentUserId, emails: [] }
] };
const contents = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const clients=['A01','B01','C01','D01','E01','T01'].map((unitId,i)=>({id:unitId,unitId,name:'Cliente '+unitId,cedula:'1-000-'+i,
 status:'activo',rentAmount:100,frequency:'monthly',installmentsAgreed:12,installmentsIssued:6,installmentsPaid:5,
 installmentsRemaining:7,balance:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:'2026-01-01T12:00:00Z'}));
function App(){const[actor,setActor]=useState(${JSON.stringify(ambar)});
window.fixture={setActor};return <div className='cxc-v21-production'><Page clients={clients} payments={[]} routePermissions={actor} readOnly={actor.readOnly??false}
lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} streetManagementData={{}}
onStreetManagementPersist={()=>true}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const html = '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo" });
  page.setDefaultTimeout(12_000);
  const errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/sunday") return route.fulfill({ contentType: "text/html", body: html });
    requests.push(route.request().url()); return route.abort();
  });
  await page.clock.install({ time: new Date("2026-12-20T04:59:59Z") });
  await page.addInitScript(config => {
    localStorage.setItem("rentautos.cxc-v21.collector-portfolios.v1:local", JSON.stringify({ data: config, revision: 1 }));
  }, config);
  await page.goto("http://127.0.0.1:5174/sunday");
  const sunday = () => page.getByRole("button", { name: "Gestionar toda la cartera", exact: true });
  await sunday().waitFor();
  assert.equal(await sunday().isDisabled(), false, "Available on Saturday in Panama");
  await page.clock.runFor(1_100);
  await page.waitForFunction(() => !document.querySelector('.ar-sunday-access button').disabled);
  await sunday().click();
  assert.equal(await sunday().getAttribute("aria-pressed"), "true");
  await page.getByText("Todos los autos · Sin división por carteras", { exact: true }).waitFor();
  const search = async unit => {
    await page.getByLabel("Buscar unidad o cliente", { exact: true }).fill(unit);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.waitForFunction(unit => document.querySelector(".ar-essential-unit")?.textContent.trim() === unit, unit).catch(async error => {
      console.error(JSON.stringify({ requested: unit, unit: await page.locator(".ar-essential-unit").allTextContents(), body: (await page.locator("body").innerText()).slice(0, 2000) }));
      throw error;
    });
  };
  for (const unit of ["A01", "B01", "C01", "D01", "E01", "T01"]) await search(unit);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.ar-sunday-access button')?.getAttribute('aria-pressed') === 'true');
  await search("B01");
  await page.getByRole("button", { name: "Volver a mi cartera", exact: true }).click();
  assert.equal(await sunday().getAttribute("aria-pressed"), "false");
  const ambarConfig = config.collectors.find(row => row.userId === ambar.currentUserId);
  await page.getByText(`${ambarConfig.name} · ${ambarConfig.groups.join(", ")}`, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Ver todas", exact: true }).click();
  assert.match(await page.getByRole("navigation", { name: "Navegación de unidades" }).innerText(), /de 2/);
  await page.evaluate(actor => window.fixture.setActor(actor), jose);
  await page.getByText("José · B, D", { exact: true }).waitFor();
  await sunday().click();
  await search("A01");
  await search("T01");
  // All three production identities can make the complete six-group round.
  for (const collector of config.collectors) {
    await page.evaluate(actor => window.fixture.setActor(actor), { isAdmin: false, currentUserId: collector.userId });
    if (await sunday().getAttribute("aria-pressed") !== "true") await sunday().click();
    const clear = page.getByRole("button", { name: "Limpiar búsqueda", exact: true });
    if (await clear.count()) await clear.click();
    await page.getByRole("button", { name: "Ver todas", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Navegación de unidades" });
    assert.match(await nav.innerText(), /de 6/);
    const seen = [];
    for (const unit of ["A01", "B01", "C01", "D01", "E01", "T01"]) {
      await search(unit);
      seen.push((await page.locator(".ar-essential-unit").innerText()).trim());
    }
    assert.deepEqual(seen, ["A01", "B01", "C01", "D01", "E01", "T01"], `${collector.name} can traverse every group`);
  }
  await page.evaluate(actor => window.fixture.setActor(actor), jose);
  if (await sunday().getAttribute("aria-pressed") !== "true") await sunday().click();
  await search("T01");
  // The shared list contains every group, and still fits a mobile screen.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  fs.mkdirSync("artifacts", { recursive: true });
  await page.screenshot({ path: "artifacts/cxc-domingo-mobile.png", fullPage: true });
  // Changing days and reloading retain the explicit full-portfolio choice.
  await page.clock.setSystemTime(new Date("2026-12-21T04:59:59Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.runFor(1_100);
  assert.equal(await sunday().isDisabled(), false);
  assert.equal(await sunday().getAttribute("aria-pressed"), "true");
  await page.reload();await sunday().waitFor();
  assert.equal(await sunday().getAttribute("aria-pressed"), "true");
  await page.evaluate(() => window.fixture.setActor({ isAdmin: true, currentUserId: "admin-fixture" }));
  await page.getByRole("button", { name: "Todos", exact: true }).waitFor();
  assert.equal(await sunday().isDisabled(), false);
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "unassigned-editor" }));
  await page.getByText("No tienes una cartera asignada", { exact: true }).waitFor();
  await sunday().click();await search("T01");
  assert.equal(await page.getByRole("button", { name: "Volver a mi cartera", exact: true }).count(), 0);
  await page.reload();
  // An assigned readonly account cannot use a previously saved full-portfolio choice.
  await page.evaluate(actor => window.fixture.setActor({...actor,readOnly:true}), jose);
  await page.getByText("José · B, D", { exact: true }).waitFor();
  assert.equal(await sunday().isDisabled(), true);
  assert.equal(await sunday().getAttribute("aria-pressed"), "false");
  await page.evaluate(() => window.fixture.setActor({ isAdmin: false, currentUserId: "unassigned-readonly", readOnly:true }));
  await page.getByText("No tienes una cartera asignada", { exact: true }).waitFor();
  assert.equal(await sunday().count(), 0);
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  console.log("PASS full portfolio UI: every group, assigned and unassigned editors, readonly, reload, exit, mobile, Saturday and Panama midnight persistence; no external requests.");
} finally { await browser.close(); }
