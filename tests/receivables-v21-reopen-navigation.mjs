import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const actors = {
  ambar: { id: "c7aa8241-3de1-44e0-a2f7-533e672d3f19", group: "A", position: 4 },
  jose: { id: "200b40bb-c823-4267-b9f0-9f603b27539e", group: "B", position: 7 },
  tercero: { id: "11111111-1111-4111-8111-111111111111", group: "E", position: 5 }
};
const contents = `
import React from 'react';import{createRoot}from'react-dom/client';import Page from './src/pages/ReceivablesV21Page';import './src/styles.css';
const actors=${JSON.stringify(actors)},params=new URLSearchParams(location.search),actor=actors[params.get('actor')??'jose'],shifts=params.has('shifts');
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Panama'}).format(new Date()),stamp=new Date().toISOString();
const collectors=Object.entries(actors).map(([id,a])=>({id,name:id,groups:[a.group],userId:a.id,emails:[]}));
localStorage.setItem('rentautos.cxc-v21.collector-portfolios.v1:local',JSON.stringify({revision:1,data:{version:1,collectors}}));
if(shifts)localStorage.setItem('cxc.v21.preview:'+JSON.stringify(['local',actor.id+':']),JSON.stringify(params.get('actor')??'jose'));
const clients=Object.values(actors).flatMap(a=>Array.from({length:9},(_,i)=>({id:a.group+String(i+1).padStart(2,'0'),unitId:a.group+String(i+1).padStart(2,'0'),
 name:'Cliente '+a.group+(i+1),status:shifts?'activo':['taller','libre','custodia','chapisteria','archivado'][i]??'activo',frequency:'monthly',rentAmount:100,
 balance:shifts?100:0,advanceBalance:0,savings:0,otherCharges:[],installmentsAgreed:12,installmentsIssued:6,installmentsPaid:6,installmentsRemaining:6,createdAt:'2026-01-01T12:00:00Z'})));
const records=Object.fromEntries(clients.map(r=>[r.id,{status:shifts?'pending':'contacted',comment:'',updatedAt:stamp,
 operationalReviewChecks:{unitId:r.unitId,status:r.status,gpsReviewed:true,billingGroupAbsent:r.status==='libre',updatedAt:stamp},
 dailyContactAttemptsByDate:{[date]:{morning:{result:'contacted',updatedAt:stamp}}}}]));
window.writes=[];createRoot(document.getElementById('root')).render(<div className='cxc-v21-production'><Page clients={clients} payments={[]} streetManagementData={records}
 routePermissions={{isAdmin:shifts,currentUserId:actor.id}} onStreetManagementPersist={value=>{window.writes.push(value);return true}}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></div>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const body = '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>';
for (const width of [1366, 390]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "rentautos-cxc-reopen-"));
  let context;
  const errors = [], external = [];
  const open = async (actor = "jose", day = "18", shifts = false) => {
    context = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width, height: 844 }, timezoneId: "America/Panama" });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    await page.clock.install({ time: new Date(`2026-12-${day}T16:00:00Z`) });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      if (new URL(route.request().url()).pathname === "/reopen-navigation") return route.fulfill({ contentType: "text/html", body });
      external.push(route.request().url()); return route.abort();
    });
    await page.goto(`http://127.0.0.1:5174/reopen-navigation?actor=${actor}${shifts ? "&shifts=1" : ""}`);
    return page;
  };
  const close = async page => { assert.equal(await page.evaluate(() => window.writes.length), 0); await context.close(); context = undefined; };
  const wait = (page, id) => page.waitForFunction(id => document.querySelector(".ar-essential-unit")?.textContent === id, id);
  const advance = async (page, group, from, to) => { for (let n = from + 1; n <= to; n++) { await page.getByRole("button", { name: "Siguiente", exact: true }).click(); await wait(page, group + String(n).padStart(2, "0")); } };
  try {
    // Every collector has a separate daily cursor, even after the browser process closes.
    for (const [name, actor] of Object.entries(actors)) {
      const page = await open(name); await wait(page, actor.group + "01");
      assert.equal(await page.locator(".ar-ledger-pagination-status strong").innerText(), "Unidad 1 de 9");
      await advance(page, actor.group, 1, actor.position); await close(page);
    }
    for (const [name, actor] of Object.entries(actors)) {
      const page = await open(name); await wait(page, actor.group + String(actor.position).padStart(2, "0"));
      assert.equal(await page.evaluate(() => sessionStorage.length), 0, "A reopened browser must not depend on its old tab session");
      await close(page);
    }
    // Upgrade existing tab-only positions without losing today's work.
    let page = await open(); await wait(page, "B07");
    await page.evaluate(actor => { for (const key of Object.keys(localStorage)) if (key.startsWith('cxc.v21.view.v2:') && key.includes(actor)) { sessionStorage.setItem(key, localStorage.getItem(key)); localStorage.removeItem(key); } }, actors.jose.id);
    await page.reload(); await wait(page, "B07"); await close(page);
    page = await open(); await wait(page, "B07"); await close(page);

    // ADMIN bypasses review locks so the fixture can visit uncompleted later-turn cases.
    page = await open("jose", "18", true); await wait(page, "B07");
    await page.getByRole("button", { name: /^Contacto por la tarde:/ }).click(); await wait(page, "B01");
    await advance(page, "B", 1, 6); await close(page);
    page = await open("jose", "18", true); await wait(page, "B06");
    assert.equal(await page.getByRole("button", { name: /^Contacto por la tarde:/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: /^Contacto por la noche:/ }).click(); await wait(page, "B01");
    await advance(page, "B", 1, 3); await close(page);
    page = await open("jose", "18", true); await wait(page, "B03");
    assert.equal(await page.getByRole("button", { name: /^Contacto por la noche:/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: /^Contacto por la mañana:/ }).click(); await wait(page, "B07"); await close(page);

    for (const [name, actor] of Object.entries(actors)) {
      page = await open(name, "19"); await wait(page, actor.group + String(actor.position).padStart(2,"0"));
      assert.equal(await page.locator(".ar-ledger-pagination-status strong").innerText(), `Unidad ${actor.position} de 9`);
      assert.equal(await page.getByRole("button", { name: /^Contacto por la mañana:/ }).getAttribute("aria-pressed"), "true");
      await close(page);
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log(`PASS ${width}px: browser closed/reopened; three collectors isolated; morning/afternoon/night positions; session upgrade; calendar changes preserve each position; no remote writes.`);
  } finally {
    await context?.close();
    assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(profile).startsWith("rentautos-cxc-reopen-"));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
