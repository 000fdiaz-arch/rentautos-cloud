import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = fs.readFileSync("tests/receivables-v21-daily-contact.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace('["E01","E02"]', '["B01","B02","B03","D01","A01"]')
  .replace('balance:i?100:0', 'balance:100')
  .replace('useState(true),[clientRows', 'useState(false),[clientRows')
  .replace('"c7aa8241-3de1-44e0-a2f7-533e672d3f19"', '"200b40bb-c823-4267-b9f0-9f603b27539e"');
assert.ok(contents.includes('"200b40bb-c823-4267-b9f0-9f603b27539e"'));
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual", format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [{ name: "isolated-contact-backend", setup(b) {
    b.onResolve({ filter: /cloudClient$/ }, () => ({ path: "cloud", namespace: "fixture" }));
    b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: process.cwd(), contents: `
      export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged} from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
      export function getCloudClient(){return {
        rpc(name){if(name==="read_control_units_snapshot")return Promise.resolve({data:{version:1,owner:"fixture-owner",rows:[]},error:null});throw Error("Unexpected RPC: "+name)},
        from(table){let payload,filters=[];const q=new Proxy({}, {get(t,key){
          if(key==="upsert")return data=>{if(table!=="daily_contact_attempts_cloud")throw Error("Unexpected write: "+table);payload=data;return q};
          if(key==="eq")return (...pair)=>{filters.push(pair);return q};
          if(key==="single")return ()=>new Promise(resolve=>window.contactRequests.push({payload,resolve}));
          if(key==="maybeSingle")return ()=>Promise.resolve({data:null,error:null});
          if(key==="then")return resolve=>resolve({data:table==="daily_contact_attempts_cloud"?window.contactRows.filter(row=>filters.every(([key,value])=>row[key]===value)):[],error:null});
          return ()=>q;
        }});return q}
      }};` }));
  } }]
});
const js = built.outputFiles.find(f => f.path.endsWith(".js")).text, css = built.outputFiles.find(f => f.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: "America/Panama" });
  page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-14T14:00:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/morning-advance") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const check = id => page.getByRole("checkbox", { name: "Mañana: contactado con " + id, exact: true });
  const waitUnit = id => page.waitForFunction(id => document.querySelector(".ar-essential-unit")?.textContent === id, id);
  const unit = () => page.locator(".ar-essential-unit").innerText();
  const next = page.getByRole("button", { name: "Siguiente", exact: true });
  const previous = page.getByRole("button", { name: "Anterior", exact: true });
  let writes = 0;
  const save = async id => { await check(id).click(); await page.waitForFunction(n => window.contactRequests.length === n, ++writes); return writes - 1; };
  const respond = (index, fail = false) => page.evaluate(({ index, fail }) => {
    const r = window.contactRequests[index];
    if (fail) { r.resolve({ data: null, error: { code: "42501", message: "Fixture denied" } }); return; }
    const row = { ...r.payload, updated_at: new Date().toISOString() };
    window.contactRows = [...window.contactRows.filter(old => !(old.client_id === row.client_id && old.shift === row.shift && old.contact_date === row.contact_date)), row];
    r.resolve({ data: row, error: null });
  }, { index, fail });
  await page.goto("http://127.0.0.1:5174/morning-advance"); await waitUnit("B01");
  assert.match(await page.locator(".ar-collector-portfolio > strong").innerText(), /José/);
  let index = await save("B01");
  assert.equal(await unit(), "B01"); assert.equal(await next.isDisabled(), true);
  await respond(index, true); await page.locator(".ar-daily-contact-save-state.is-error").waitFor();
  assert.equal(await unit(), "B01", "Failed morning saves stay on the source unit");
  index = await save("B01"); await respond(index); await waitUnit("B02");
  await page.clock.runFor(3000); assert.equal(await unit(), "B02", "A confirmed morning check advances exactly once");
  assert.equal(await page.getByRole("combobox", { name: "Gestión de B02", exact: true }).inputValue(), "pending");
  assert.equal(await page.getByRole("textbox", { name: "Notas de B02", exact: true }).inputValue(), "");
  await page.evaluate(() => window.fixture.remount()); await waitUnit("B01");
  index = await save("B01"); await respond(index);
  await page.waitForFunction(() => !document.querySelector('input[aria-label="Mañana: contactado con B01"]').checked);
  assert.equal(await unit(), "B01", "Unchecking cannot navigate");
  await page.evaluate(() => {
    window.contactRows.find(row => row.client_id === "client-B01").result = "contacted";
    window.fixture.remount();
  });
  await waitUnit("B01"); await page.waitForFunction(() => !document.querySelector('.ar-ledger-unit-navigation button:last-child').disabled);
  await page.getByRole("button", { name: "Contacto por la mañana: 3 pendientes", exact: true }).click(); await waitUnit("B01");
  await next.click(); await waitUnit("B02");
  index = await save("B02"); await respond(index); await waitUnit("B03");
  await page.clock.runFor(1000); assert.equal(await unit(), "B03", "The pending filter must not skip a second unit");
  // A blocked collector must finish this unit before changing the list.
  index = await save("B03"); await respond(index); await waitUnit("D01");
  index = await save("D01"); await respond(index);
  await page.waitForFunction(() => document.querySelectorAll('.ar-contact-counter > strong')[0]?.textContent === '0');
  assert.equal(await unit(), "D01", "The complete traversal retains its final unit when the pending count reaches zero");
  await page.locator('.ar-contact-show-all').click(); await waitUnit("B01");
  await next.click(); await waitUnit("B02"); await next.click(); await waitUnit("B03");
  index = await save("B03"); await respond(index);
  await page.waitForFunction(() => !document.querySelector('input[aria-label="Mañana: contactado con B03"]').checked);
  index = await save("B03"); await respond(index); await waitUnit("D01");
  index = await save("D01"); await respond(index);
  await page.waitForFunction(() => !document.querySelector('input[aria-label="Mañana: contactado con D01"]').checked);
  index = await save("D01"); await respond(index); await page.clock.runFor(3000);
  assert.equal(await unit(), "D01", "The last unit never wraps, and José cannot advance to Ambar's A01");
  await page.evaluate(() => window.fixture.remount()); await waitUnit("B01");
  await page.clock.runFor(1000); assert.equal(await unit(), "B01", "Loading saved morning checks cannot navigate");
  await page.evaluate(() => window.fixture.setIsAdmin(true)); await waitUnit("A01");
  index = await save("A01"); await next.click(); await waitUnit("B01"); await previous.click(); await waitUnit("A01");
  await respond(index); await page.clock.runFor(1000);
  assert.equal(await unit(), "A01", "Manual navigation cancels even if ADMIN returns before confirmation");
  index = await save("A01"); await respond(index);
  await page.waitForFunction(() => !document.querySelector('input[aria-label="Mañana: contactado con A01"]').checked);
  index = await save("A01");
  await page.clock.setSystemTime(new Date("2026-12-15T14:00:00Z")); await page.clock.runFor(60_000);
  await respond(index); await page.clock.runFor(1000);
  assert.equal(await unit(), "A01", "Yesterday's acknowledgement cannot navigate today's list");
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS José B01→B02→B03→D01: morning advances once after confirmation; errors, unchecking, reload, manual navigation, midnight and portfolio isolation preserved; pending filter never double-skips. No remote requests.");
} finally { await browser.close(); }
