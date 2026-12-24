import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React,{useEffect,useState} from 'react';import{createRoot}from'react-dom/client';
import{RoutePaymentReviewGate}from'./src/pages/receivablesV21/RoutePaymentReviewGate';
const config={version:1,collectors:[{id:'ambar',name:'Ambar',userId:'ambar',groups:['A','C'],emails:[]},{id:'jose',name:'José',userId:'jose',groups:['B','D'],emails:[]}]};
function Workspace(){useEffect(()=>{window.mounts=(window.mounts||0)+1},[]);return <input aria-label="Gestión en curso" defaultValue=""/>}
function App(){const[owner,setOwner]=useState('owner'),[identity,setIdentity]=useState('ambar'),[mounted,setMounted]=useState(true);
 window.controls={setOwner,setIdentity,setMounted};return mounted?<RoutePaymentReviewGate owner={owner} identity={identity} scope="ambar" config={config} admin={false}><Workspace/></RoutePaymentReviewGate>:null}
createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual-resume", format: "iife", jsx: "automatic", define: { "import.meta.env": '{"PROD":true,"DEV":false}' },
  plugins: [{ name: "isolated-payment-resume", setup(builder) {
    builder.onResolve({ filter: /routePaymentReviewData$/ }, () => ({ path: "data", namespace: "fixture" }));
    builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: "client", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: path === "data" ? `
      window.reads=[];window.saves=[];
      export function readRoutePaymentReviews(owner,signal){return new Promise((resolve,reject)=>{
        const aborted=()=>reject(signal.reason);signal.addEventListener('abort',aborted,{once:true});
        const finish=fn=>value=>{signal.removeEventListener('abort',aborted);fn(value)};
        window.reads.push({owner,signal,resolve:finish(resolve),reject:finish(reject)});
      })}
      export async function saveRoutePaymentDecision(...args){window.saves.push(args)}
    ` : `export const supabase={channel(){const c={on(type,filter,fn){window.sourceChanged=fn;return c},subscribe(){return c}};return c},removeChannel(){window.removed=(window.removed||0)+1;return Promise.resolve()}};` }));
  } }] });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-19T17:00:00Z") });
  const external = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (route.request().url() === "http://resume.test/") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const dialog = page.getByRole("dialog", { name: "Revisar pagos confirmados de tu cartera", exact: true });
  const workspace = page.getByLabel("Gestión en curso", { exact: true });
  const submit = dialog.getByRole("button", { name: "Guardar decisión y continuar", exact: true });
  const count = () => page.evaluate(() => window.reads.length);
  const waitRead = n => page.waitForFunction(n => window.reads.length === n, n);
  const respond = (i, rows = []) => page.evaluate(({ i, rows }) => window.reads[i].resolve(rows), { i, rows });
  const fail = (i, error = { name: "TypeError", message: "Failed to fetch" }) => page.evaluate(({ i, error }) => window.reads[i].reject(error), { i, error });
  const tick = ms => page.clock.runFor(ms);
  const wake = async () => { await page.evaluate(() => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("pageshow")); document.dispatchEvent(new Event("visibilitychange")); }); await tick(250); };
  const changed = async () => { await page.evaluate(() => window.sourceChanged()); await tick(250); };
  const row = unit => ({ clientId: unit, unitId: unit, name: "Cliente", publishedAt: "2026-12-19T10:00:00Z", routeVersion: "v1", sourceKey: "p1", confirmedAmount: 30, rentPaidToday: 28, releaseAmount: 100, remainingAmount: 72, instructions: "Cobrar", hasUnconfirmedPart: false });

  await page.goto("http://resume.test/"); await waitRead(1);
  await fail(0); await dialog.getByRole("button", { name: "Reintentar consulta", exact: true }).waitFor();
  assert.equal(await workspace.count(), 0, "An initial failure must not invent a verified empty queue");
  await tick(2300); await waitRead(2); await respond(1); await dialog.waitFor({ state: "detached" });
  await workspace.fill("Llamar a la clienta a las 3");
  const mounts = await page.evaluate(() => window.mounts);

  // Mobile wake events coalesce. Polling/focus during a slow read cannot discard
  // its response or queue a perpetual catch-up (poll=20s, read timeout=25s).
  await wake(); await waitRead(3);
  await page.clock.fastForward(21000); await wake();
  assert.equal(await count(), 3);
  await respond(2); await tick(250); assert.equal(await count(), 3);
  assert.equal(await dialog.count(), 0);
  console.log("PASS regreso y consulta lenta: foco, visibilidad y sondeo no invalidan una consulta en curso.");

  await wake(); await waitRead(4); await fail(3, { name: "TimeoutError", message: "signal timed out" });
  await page.getByRole("status").filter({ hasText: "Puedes continuar" }).waitFor();
  assert.equal(await dialog.count(), 0); assert.equal(await workspace.inputValue(), "Llamar a la clienta a las 3");
  assert.equal(await page.evaluate(() => window.mounts), mounts, "A temporary failure must preserve the mounted workspace");
  await tick(2300); await waitRead(5); await fail(4);
  await tick(4300); await waitRead(6); await respond(5, [row("B03")]);
  await page.getByRole("status").waitFor({ state: "detached" }); assert.equal(await dialog.count(), 0);
  console.log("PASS timeout y red al volver: gestión y texto conservados; reintentos automáticos, sin modal por pagos de otra cartera.");

  await changed(); await waitRead(7); await respond(6, [row("A03")]);
  await dialog.getByRole("heading", { name: "A03 Cliente", exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Debe pagar más", exact: true }).click();
  await dialog.getByLabel("Instrucciones o acuerdo de la revisión", { exact: true }).fill("Esperar confirmación del faltante");
  await wake(); await waitRead(8); await fail(7);
  await dialog.getByRole("button", { name: "Reintentar actualización", exact: true }).waitFor();
  assert(await submit.isDisabled()); assert.equal(await workspace.count(), 0);
  await page.keyboard.press("Escape"); assert(await dialog.isVisible());
  await tick(2300); await waitRead(9); await respond(8, [row("A03")]);
  await dialog.getByRole("button", { name: "Reintentar actualización", exact: true }).waitFor({ state: "detached" });
  assert.equal(await dialog.getByLabel("Instrucciones o acuerdo de la revisión", { exact: true }).inputValue(), "Esperar confirmación del faltante");
  await submit.click(); await waitRead(10); assert(await dialog.isVisible());
  await respond(9); await dialog.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.saves.length), 1);
  console.log("PASS pago pendiente: revisión obligatoria, borrador conservado y sin desbloquear hasta guardar y comprobar la cola.");

  // A database change during a read still invalidates an old empty response.
  await wake(); await waitRead(11);
  await page.evaluate(() => window.sourceChanged()); await respond(10); await waitRead(12);
  await respond(11, [row("A04")]); await dialog.getByRole("heading", { name: "A04 Cliente", exact: true }).waitFor();
  await changed(); await waitRead(13); await respond(12); await dialog.waitFor({ state: "detached" });

  // Offline/hidden polling does no work. Coming back immediately revalidates.
  await page.evaluate(() => { window.visible = false; window.connected = true;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.visible ? "visible" : "hidden" });
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => window.connected });
    document.dispatchEvent(new Event("visibilitychange")); });
  await page.clock.fastForward(45000); await tick(250); assert.equal(await count(), 13);
  await page.evaluate(() => { window.visible = true; window.connected = false; });
  await wake(); assert.equal(await count(), 13);
  await page.evaluate(() => { window.connected = true; window.dispatchEvent(new Event("online")); });
  await tick(250); await waitRead(14); await respond(13);

  // Session/permission/invalid-data errors cannot use stale permission to unlock.
  for (const error of [{ code: "42501", message: "permission denied" }, { code: "PGRST301", message: "JWT expired" }, { code: "INVALID_REVIEWS", message: "Malformed response" }]) {
    let n = await count(); await wake(); await waitRead(n + 1); await fail(n, error);
    await dialog.getByRole("button", { name: "Reintentar consulta", exact: true }).waitFor(); assert.equal(await workspace.count(), 0);
    await dialog.getByRole("button", { name: "Reintentar consulta", exact: true }).click(); await waitRead(n + 2); await respond(n + 1); await dialog.waitFor({ state: "detached" });
  }
  console.log("PASS reconexión y cambios simultáneos; errores de sesión, permisos y datos siguen exigiendo comprobación válida.");

  for (const [setter, value] of [["setOwner", "owner-b"], ["setIdentity", "jose"]]) {
    const n = await count(); await page.evaluate(({ setter, value }) => window.controls[setter](value), { setter, value }); await waitRead(n + 1);
    await fail(n); await dialog.getByRole("button", { name: "Reintentar consulta", exact: true }).waitFor();
    assert.equal(await workspace.count(), 0, "Never reuse a successful snapshot across owners or identities");
    await tick(2300); await waitRead(n + 2); await respond(n + 1); await dialog.waitFor({ state: "detached" });
  }
  // A pending payment observed in a superseded response must not be lost when
  // the required catch-up fails, even if there were no reviews before the read.
  let n = await count(); await wake(); await waitRead(n + 1);
  await page.evaluate(() => window.sourceChanged()); await respond(n, [row("A05")]); await waitRead(n + 2);
  await dialog.getByRole("heading", { name: "A05 Cliente", exact: true }).waitFor();
  await fail(n + 1); await dialog.getByRole("button", { name: "Reintentar actualización", exact: true }).waitFor();
  assert.equal(await workspace.count(), 0); assert(await dialog.isVisible());
  await tick(2300); await waitRead(n + 3); await respond(n + 2); await dialog.waitFor({ state: "detached" });
  console.log("PASS pago detectado durante cambios simultáneos: se conserva la obligación si falla la comprobación posterior.");

  n = await count(); await wake(); await waitRead(n + 1); await fail(n);
  await page.getByRole("status").filter({ hasText: "Puedes continuar" }).waitFor();
  await page.evaluate(() => window.controls.setMounted(false));
  await page.clock.fastForward(60000); await tick(250); await wake(); assert.equal(await count(), n + 1);
  await page.evaluate(() => window.controls.setMounted(true)); await waitRead(n + 2);
  await page.evaluate(() => window.controls.setMounted(false));
  assert(await page.evaluate(i => window.reads[i].signal.aborted, n + 1));
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS aislamiento de cuenta, limpieza de reintentos y cancelación al salir; cero llamadas reales.");
} finally { await browser.close(); }
