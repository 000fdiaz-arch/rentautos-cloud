import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const date='2026-12-18',stamp=date+'T15:00:00Z';
const clients=['B01','B02','B03','B04','B05','B06','B07','B08','B09','A01'].map((unitId,i)=>({
 id:unitId,unitId,name:'Cliente '+unitId,status:['taller','libre','custodia','chapisteria','archivado'][i]??'activo',
 rentAmount:100,frequency:'monthly',balance:0,advanceBalance:0,savings:0,otherCharges:[],
 installmentsAgreed:12,installmentsIssued:6,installmentsPaid:6,installmentsRemaining:6,createdAt:'2026-01-01T12:00:00Z'}));
const records=Object.fromEntries(clients.map((r,i)=>[r.id,{status:'contacted',comment:'',updatedAt:stamp,
 ...(i<5?{operationalReviewChecks:{unitId:r.unitId,status:r.status,gpsReviewed:true,billingGroupAbsent:r.status==='libre',updatedAt:stamp}}:{}),
 dailyContactAttemptsByDate:{[date]:{morning:{result:'contacted',updatedAt:stamp}}}}]));
window.writes=[];
function App(){const[actor,setActor]=useState({isAdmin:false,currentUserId:'200b40bb-c823-4267-b9f0-9f603b27539e'}),[rows,setRows]=useState(clients);
 window.fixture={setActor,setRows,clients};return <div className='cxc-v21-production'><Page clients={rows} payments={[]}
 routePermissions={actor} streetManagementData={records} onStreetManagementPersist={value=>{window.writes.push(value);return true}}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></div>}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: "America/Panama" });
    page.setDefaultTimeout(8000);
    await page.clock.install({ time: new Date("2026-12-18T16:00:00Z") });
    const errors = [], external = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      if (new URL(route.request().url()).pathname === "/resume-navigation") return route.fulfill({ contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
      external.push(route.request().url()); return route.abort();
    });
    const waitUnit = id => page.waitForFunction(id => document.querySelector(".ar-essential-unit")?.textContent === id, id);
    const next = page.getByRole("button", { name: "Siguiente", exact: true });
    const search = page.getByRole("searchbox", { name: "Buscar unidad o cliente", exact: true });
    const position = page.locator(".ar-ledger-pagination-status strong");
    const morning = page.getByRole("button", { name: /^Contacto por la mañana:/ });
    const find = async value => { await search.fill(value); await page.getByRole("button", { name: "Buscar", exact: true }).click(); };
    const storage = () => page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage).filter(([key]) => key.includes(":selection:"))));

    await page.goto("http://127.0.0.1:5174/resume-navigation"); await waitUnit("B01");
    assert.equal(await position.innerText(), "Unidad 1 de 9", "The first daily traversal includes every unit, regardless of its status or previous contact");
    for (const id of ['B02','B03','B04','B05','B06','B07']) { await next.click(); await waitUnit(id); }
    assert.equal(await position.innerText(), "Unidad 7 de 9");
    await page.reload(); await waitUnit("B07");
    assert.equal(await position.innerText(), "Unidad 7 de 9", "Refreshing must resume José's traversal, without filtering out other units");

    await find("B03"); await waitUnit("B03");
    await page.reload(); await waitUnit("B03");
    assert.equal(await search.inputValue(), "B03");
    await morning.click(); await waitUnit("B07");
    assert.equal(await search.inputValue(), "");
    assert.equal(await position.innerText(), "Unidad 7 de 9", "Returning to Mañana resumes the full traversal rather than the consultation");
    await morning.click(); await waitUnit("B07");
    await next.click(); await waitUnit("B08");
    await page.reload(); await waitUnit("B08");
    await page.getByRole("button", { name: "Ver todas", exact: true }).click(); await waitUnit("B01");
    await next.click(); await waitUnit("B02");
    await morning.click(); await waitUnit("B08");

    // Returning to another account must not overwrite or inherit José's place.
    await page.evaluate(() => window.fixture.setActor({isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'}));
    await waitUnit("A01");
    await page.evaluate(() => window.fixture.setActor({isAdmin:false,currentUserId:'200b40bb-c823-4267-b9f0-9f603b27539e'}));
    await waitUnit("B08");
    // A unit removed since the previous render falls back to the nearest remaining one.
    await page.evaluate(() => window.fixture.setRows(window.fixture.clients.filter(row => row.id !== 'B08')));
    await waitUnit("B09");
    await morning.click(); await waitUnit("B09");
    assert.equal(await position.innerText(), "Unidad 8 de 8");
    assert(Object.keys(await storage()).length > 0);
    assert.equal(await page.evaluate(() => window.writes.length), 0, "Remembering position must never write management records");

    // Yesterday's position and consultation must never constrain today's first pass.
    await find("B03"); await waitUnit("B03");
    await page.clock.setFixedTime(new Date("2026-12-19T16:00:00Z"));
    await page.reload(); await waitUnit("B01");
    assert.equal(await search.inputValue(), "");
    assert.equal(await position.innerText(), "Unidad 1 de 9");

    // The same daily reset applies if the app stays open overnight.
    await find("B07"); await waitUnit("B07");
    await morning.click(); await waitUnit("B01");
    for (const id of ['B02','B03','B04','B05','B06','B07']) { await next.click(); await waitUnit(id); }
    await find("B03"); await waitUnit("B03");
    await page.clock.setFixedTime(new Date("2026-12-20T16:00:00Z"));
    await page.clock.runFor(60000); await waitUnit("B01");
    assert.equal(await search.inputValue(), "");
    assert.equal(await position.innerText(), "Unidad 1 de 9");

    await page.evaluate(() => {
      for (const key of Object.keys(sessionStorage)) if (key.includes('cxc.v21.view:')) sessionStorage.setItem(key, '{malformed');
    });
    await page.reload(); await waitUnit("B01");
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    await page.close();
  }
  console.log("PASS José resumes B07 after refresh and when returning to Mañana; first daily traversal includes all units from B01; searches, accounts and days stay isolated; desktop/mobile; no real requests or management writes.");
} finally { await browser.close(); }
