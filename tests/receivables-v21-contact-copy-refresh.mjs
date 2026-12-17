import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const seed = `window.cloudWrites=[];window.sourceChecks=[];window.sourceRecords=[];window.contactReads=0;`;
const contents = fs.readFileSync("tests/receivables-v21-daily-contact.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("window.contactRows=[];window.contactRequests=[];", seed)
  .replace('["E01","E02"]', '["T06","T11","T14"]')
  .replace("balance:i?100:0", "balance:100");
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual", format: "iife", jsx: "automatic",
  define: { "import.meta.env": '{"DEV":true}' }, loader: { ".png": "dataurl", ".svg": "dataurl" }, plugins: [{ name: "read-only-source", setup(b) {
    b.onResolve({ filter: /cloudClient$/ }, () => ({ path: "cloud", namespace: "fixture" }));
    b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: process.cwd(), contents: `
      export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
      export function getCloudClient(){return{
        rpc(name){if(name==="read_control_units_snapshot")return Promise.resolve({data:{version:1,owner:"fixture-owner",rows:[]},error:null});throw Error("Unexpected RPC "+name)},
        from(table){let filters=[];const q=new Proxy({}, {get(t,key){
          if(["insert","update","upsert","delete"].includes(key))return()=>{window.cloudWrites.push({table,key});throw Error("Source writes forbidden")};
          if(key==="eq")return(...p)=>{filters.push(p);return q};
          if(key==="maybeSingle")return()=>Promise.resolve({data:null,error:null});
          if(key==="then")return resolve=>{
            if(table==="daily_contact_attempts_cloud")window.contactReads++;
            if(window.failContactReads&&table==="daily_contact_attempts_cloud")return resolve({data:null,error:{code:"42501",message:"Read unavailable"}});
            const data=table==="daily_contact_attempts_cloud"?window.sourceChecks.filter(r=>filters.every(([k,v])=>r[k]===v)):table==="street_management_items_cloud"?window.sourceRecords:[];
            resolve({data,error:null});};return()=>q;
        }});return q}
      }};` }));
  } }] });
const js = built.outputFiles.find(f => f.path.endsWith(".js")).text, css = built.outputFiles.find(f => f.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: "America/Panama" }); page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-09T18:40:00Z") });
  const errors = [], external = []; page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/contact-refresh") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const counts = () => page.locator(".ar-contact-counter > strong").allTextContents();
  const expectMorning = n => page.waitForFunction(n => document.querySelector(".ar-contact-counter > strong")?.textContent === String(n), n);
  const check = unit => page.getByRole("checkbox", { name: "Mañana: contactado con " + unit, exact: true });
  const all = () => page.getByRole("button", { name: "Ver todas", exact: true }).first().click();
  const sourceMark = (unit, result = "contacted") => page.evaluate(({ unit, result }) => {
    window.sourceChecks = window.sourceChecks.filter(r => !(r.client_id === "client-" + unit && r.shift === "morning"));
    window.sourceChecks.push({ user_id: "fixture-owner", client_id: "client-" + unit, contact_date: "2026-12-09", shift: "morning", result, updated_at: "2026-12-09T18:28:40.908168+00:00" });
  }, { unit, result });
  await page.goto("http://127.0.0.1:5174/contact-refresh"); await expectMorning(3);
  await sourceMark("T06"); await sourceMark("T11");
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await expectMorning(1);
  assert.deepEqual((await counts()).slice(0, 3), ["1", "3", "3"]);
  await page.getByRole("button", { name: "Contacto por la mañana: 1 pendientes", exact: true }).click();
  assert.equal(await page.locator(".ar-essential-unit").innerText(), "T06", "Morning starts at the first unit, including saved checks");
  await all(); assert.equal(await check("T06").isChecked(), true);
  // A deliberate local uncheck is retained while untouched original marks refresh.
  await check("T06").click(); await expectMorning(2);
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await expectMorning(2);
  assert.equal(await check("T06").isChecked(), false);
  await page.evaluate(() => window.fixture.remount()); await expectMorning(2);
  assert.equal(await check("T06").isChecked(), false);
  await sourceMark("T11", "pending");
  await page.evaluate(() => window.dispatchEvent(new Event("online"))); await expectMorning(3);
  await sourceMark("T11"); await page.clock.runFor(60_001); await expectMorning(2);
  // An older saved copy also refreshes at entry, not only on a later event.
  await page.evaluate(() => {
    localStorage.setItem("rentautos.cxc-v21.contact-copy.v1:fixture-owner:2026-12-09", JSON.stringify({ version: 1, owner: "fixture-owner", date: "2026-12-09", copiedAt: "2026-12-09T17:00:00Z", revision: 1, attempts: [] }));
    window.fixture.remount();
  });
  await expectMorning(1); assert.equal(await check("T06").isChecked(), true);
  // An actual source deletion removes an untouched check from the copy.
  await page.evaluate(() => { window.sourceChecks = window.sourceChecks.filter(r => r.client_id !== "client-T11"); window.dispatchEvent(new Event("focus")); });
  await expectMorning(2);
  const reads = await page.evaluate(() => window.contactReads);
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => window.contactReads), reads, "No event/read loop");
  assert.deepEqual(await page.evaluate(() => window.cloudWrites), []); assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS T06/T11: 3 pendientes de mañana pasan a 1 con checks originales; se actualizan al entrar, volver/reconectar y por intervalo, respetan desmarcados/eliminaciones y conservan pruebas locales; sin escribir en el origen.");
} finally { await browser.close(); }
