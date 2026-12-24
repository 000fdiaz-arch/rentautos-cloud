import assert from "node:assert/strict";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = `
import React, { useState } from 'react'; import { createRoot } from 'react-dom/client';
import Page from './src/pages/ReceivablesV21Page';
window.portfolioReads=[]; window.reviewReads=[]; window.writes=[]; window.sourceChanges={};
function App(){
 const [owner,setOwner]=useState('owner-a');
 const [actor,setActor]=useState({isAdmin:false,currentUserId:'c7aa8241-3de1-44e0-a2f7-533e672d3f19'});
 window.controls={setOwner,setActor};
 return <div className="cxc-v21-production"><Page clients={[]} payments={[]} dataOwnerUserId={owner} routePermissions={actor}
  lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}} /></div>;
} createRoot(document.getElementById('root')).render(<App/>);`;
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
  outdir: "virtual-startup", format: "esm", splitting: true, jsx: "automatic", loader: { ".png": "dataurl", ".svg": "dataurl" },
  define: { "import.meta.env": '{"PROD":true,"DEV":false}' }, plugins: [{ name: "isolated-startup", setup(builder) {
    builder.onResolve({ filter: /navigationCloudData$/ }, () => ({ path: "navigation", namespace: "fixture" }));
    builder.onResolve({ filter: /routePaymentReviewData$/ }, () => ({ path: "reviews", namespace: "fixture" }));
    builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: "supabase", namespace: "fixture" }));
    builder.onResolve({ filter: /cloud\/cloudClient$/ }, () => ({ path: "client", namespace: "fixture" }));
    builder.onResolve({ filter: /cloudData$/ }, () => ({ path: "data", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: file }) => ({ resolveDir: process.cwd(), contents: file === "navigation" ? `
      export async function readNavigation(){return []}
      export async function saveNavigation(context,key,value,revision){return {saved:true,row:{key,value,revision:revision+1}}}
      export async function completeNavigation(){throw Error('Unexpected local completion')}
    ` : file === "reviews" ? `
      export function readRoutePaymentReviews(owner,signal){return new Promise((resolve,reject)=>window.reviewReads.push({owner,signal,resolve,reject}))}
      export async function saveRoutePaymentDecision(){window.writes.push('decision');throw Error('Unexpected write')}
    ` : file === "supabase" ? `
      export const supabaseUrl='https://startup.test',supabaseAnonKey='fixture';
      export function createEphemeralSupabaseClient(){throw Error('Unexpected secondary client')}
      export const supabase={channel(){const c={on(event,filter,callback){(window.sourceChanges[filter.table]??=[]).push(callback);return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};
    ` : file === "client" ? `
      export { PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged } from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
      export function getCloudClient(){return {
        from(table){if(table!=='receivables_portfolios_cloud')throw Error('Unexpected table '+table);
          const q={select(){return q},eq(field,value){q.owner=value;return q},maybeSingle(){return new Promise(resolve=>window.portfolioReads.push({owner:q.owner,resolve}))}};return q;},
        rpc(name){if(name==='read_cxc_v21_management_drafts')return{abortSignal(){return Promise.resolve({data:[],error:null})}};if(name==='save_cxc_v21_management_draft'){window.writes.push('draft');throw Error('Unexpected initial draft')};if(name==='cxc_v21_management_activity')return{abortSignal(){return Promise.resolve({data:{blocked:false,generation:{all:0,scope:0},expiresAt:null},error:null})}};if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:null,error:{code:'PGRST202',message:'Snapshot RPC not installed in legacy fixture'},status:404})}};if(name!=='read_payment_history_page')throw Error('Unexpected RPC '+name);return {abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}}}
      };}
    ` : `
      export * from ${JSON.stringify(path.resolve("src/cloudData.ts"))};
      export async function loadControlUnits(){return []}
      export async function loadCloudStreetManagement(){return {}}
      export async function loadCloudActiveRouteItems(){return []}
      export async function loadCloudDailyContactAttempts(){return []}
      export async function loadCloudCollectionClosures(){return {}}
      export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
      export async function syncCloudStreetManagementDelta(){window.writes.push('management');throw Error('Unexpected write')}
    ` }));
  } }] });
const files = new Map(built.outputFiles.map(file => [path.basename(file.path), file]));
const routeFiles = [...files.keys()].filter(name => /^RouteSearchLegacyPage-.*\.js$/.test(name));
assert.equal(routeFiles.length, 1, "Street route should have its own downloadable module");
const css = built.outputFiles.filter(file => file.path.endsWith(".css")).map(file => file.text).join("\n");
const browser = await chromium.launch();
try {
  const page = await browser.newPage(); page.setDefaultTimeout(8000);
  await page.clock.install({ time: new Date("2026-12-10T18:00:00Z") });
  const errors = [], external = [], downloaded = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "startup.test" && url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<style>${css}</style><div id="root"></div><script type="module" src="/stdin.js"></script>` });
    const file = files.get(path.basename(url.pathname));
    if (url.hostname === "startup.test" && file) { downloaded.push(path.basename(file.path)); return route.fulfill({ contentType: file.path.endsWith(".css") ? "text/css" : "text/javascript", body: file.text }); }
    external.push(url.href); return route.abort();
  });
  const waitReads = (portfolios, reviews) => page.waitForFunction(({ portfolios,reviews }) => window.portfolioReads.length === portfolios && window.reviewReads.length === reviews, { portfolios,reviews });
  const portfolio = index => page.evaluate(index => window.portfolioReads[index].resolve({data:{revision:1,data:{version:1,collectors:[
    {id:"ambar",name:"Ambar",groups:["A","C"],userId:"c7aa8241-3de1-44e0-a2f7-533e672d3f19",emails:[]},
    {id:"jose",name:"José",groups:["B","D"],userId:"200b40bb-c823-4267-b9f0-9f603b27539e",emails:[]},
    {id:"other",name:"Otro",groups:["E","T"],userId:null,emails:[]}
  ]}},error:null}), index);
  const review = (index, rows = []) => page.evaluate(({index,rows}) => window.reviewReads[index].resolve(rows), {index,rows});
  const row = unitId => ({clientId:unitId,unitId,name:unitId,publishedAt:"2026-12-09T10:00:00Z",routeVersion:"v1",sourceKey:"s1",confirmedAmount:10,lastConfirmedAt:"2026-12-10T12:00:00Z",rentPaidToday:10,releaseAmount:30,remainingAmount:20,instructions:"Cobrar",hasUnconfirmedPart:false});
  const dialog = page.getByRole("dialog", { name: "Revisar pagos confirmados de tu cartera", exact: true });

  await page.goto("http://startup.test/");
  await waitReads(1,1); // Neither request has completed: they actually overlap.
  await page.getByText("Cargando carteras…", {exact:true}).waitFor();
  assert.equal(await page.locator(".cxc-route-review-entry").count(), 0);
  await review(0, [row("A03"),row("B03")]);
  await page.getByText("Cargando carteras…", {exact:true}).waitFor();
  assert.equal(await dialog.count(),0,"A review cannot reveal units before portfolio authorization is ready");
  await portfolio(0);
  await dialog.getByRole("heading", {name:"A03 A03",exact:true}).waitFor();
  assert.equal(await dialog.getByText("1 unidad por revisar", {exact:true}).count(),1);
  assert.equal(await dialog.getByText("B03 B03", {exact:true}).count(),0);
  assert.equal(await page.evaluate(() => window.reviewReads.length),1,"Mounting the gate must reuse the initial live read");
  console.log("PASS inicio: cartera y revisión en paralelo; sin consulta duplicada, ni datos visibles antes de comprobar la cartera.");

  // An account change aborts the old scope and cannot expose its result.
  await page.evaluate(() => window.controls.setOwner("owner-b"));
  await waitReads(2,2); await portfolio(1);
  await dialog.getByRole("heading", {name:"Comprobando pagos confirmados…",exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.reviewReads[0].signal.aborted),true);
  await page.evaluate(() => window.sourceChanges.payments_cloud.at(-1)());
  // Even a response arriving inside the debounce window must not unlock.
  await review(1, []);
  await waitReads(2,3);
  await dialog.getByRole("heading", {name:"Comprobando pagos confirmados…",exact:true}).waitFor();
  assert.equal(await page.locator(".cxc-route-review-entry").count(),0,"An old empty response cannot unlock after a payment change");
  await review(2, [row("A04")]);
  await dialog.getByRole("heading", {name:"A04 A04",exact:true}).waitFor();
  console.log("PASS cambios de cuenta y pagos simultáneos: cancela lecturas anteriores y espera la verificación más reciente.");

  await page.evaluate(() => window.sourceChanges.payments_cloud.at(-1)());
  await page.clock.fastForward(250); await waitReads(2,4); await review(3, []);
  await dialog.waitFor({state:"detached"});
  try{await page.locator(".cxc-route-review-entry").waitFor()}catch(e){console.log({errors,external,body:(await page.locator('body').innerText()).slice(-6000),reads:await page.evaluate(()=>window.reviewReads.length)});throw e}
  assert.equal(await page.evaluate(() => window.reviewReads.length),4);
  assert(routeFiles.every(file => !downloaded.includes(file)), "The management workspace must not download the street route module");
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log("PASS gestión disponible sin descargar Ruta en calle; no escrituras reales ni errores del navegador.");
} finally { await browser.close(); }
