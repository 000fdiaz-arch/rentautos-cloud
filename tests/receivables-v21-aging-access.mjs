import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents=fs.readFileSync("tests/receivables-v21-unit-status.mjs","utf8").match(/const contents = `([\s\S]*?)`;/)[1]
 .replace('window.statusRequests = [];','window.latestRequests=[];window.writes=[];window.statusRequests = [];')
 .replace('name: "Cliente B" }','name: "Cliente B", installmentsPaid: 0, installmentsRemaining: 20 }')
 .replace('savings: 0, otherCharges: []','savings: 0, otherCharges: [{label:"Cargo",amount:50}]');
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",
 define:{"import.meta.env":"{}"},loader:{".png":"dataurl",".svg":"dataurl"},plugins:[{name:"read-only-aging",setup(b){
 b.onResolve({filter:/cloudData$/},()=>({path:"cloud",namespace:"fixture"}));
 b.onLoad({filter:/.*/,namespace:"fixture"},()=>({resolveDir:process.cwd(),contents:`
 export * from ${JSON.stringify(path.resolve("src/cloudData.ts"))};
 export async function loadControlUnits(){return window.db.fleet_units_cloud}
 export async function loadCloudStreetManagement(){return {}}
 export async function loadCloudActiveRouteItems(){if(window.holdRouteReads)return new Promise(resolve=>(window.routeResolvers??=[]).push(resolve));return []}
 export async function loadCloudDailyContactAttempts(){return []}
 export function loadCloudLatestPaymentsForReceivableTargets(owner,targets){return new Promise(resolve=>window.latestRequests.push({owner,targets,resolve}))}
 export async function syncCloudStreetManagementDelta(){window.writes.push("management");throw Error("Writes forbidden")}
 `}));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text,css=built.outputFiles.find(f=>f.path.endsWith(".css")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:"America/Panama"});page.setDefaultTimeout(8000);
 await page.clock.install({time:new Date("2026-12-08T20:00:00Z")});
 const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{if(new URL(route.request().url()).pathname==="/aging-access")return route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll("</script","<\\/script")+'</script>'});external.push(route.request().url());return route.abort()});
 const open=()=>page.getByRole("button",{name:"Antigüedad y saldos",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Antigüedad y saldos",exact:true});
 const report=dialog.getByRole("region",{name:"Antigüedad y saldos",exact:true});
 const close=()=>dialog.getByRole("button",{name:"Cerrar antigüedad y saldos",exact:true}).click();
 const respond=index=>page.evaluate(index=>{const r=window.latestRequests[index];r.resolve(r.targets.map(t=>({id:"last-"+t.clientId,clientId:t.clientId,clientUnit:t.unitId,dateApplied:"2026-12-07",amountReceived:10,appliedToRent:10,paymentMethod:"Efectivo"})));},index);
 await page.goto("http://127.0.0.1:5174/aging-access");await page.waitForFunction(()=>window.latestRequests.length===1);
 await open();assert.equal(await report.getByLabel("Días sin abonar",{exact:true}).isDisabled(),true);
 assert.match(await report.innerText(),/Consultando pagos/);
 await respond(0);await page.waitForFunction(()=>!document.querySelector('.cxc-aging-report select[aria-label="Días sin abonar"]').disabled);
 const headers=await report.locator("thead th").allTextContents();assert.match(headers.join("|"),/Saldo de renta/);assert.equal(headers.some(x=>/Otros cargos/.test(x)),false);
 assert.equal(await report.locator("tbody tr").count(),1);assert.match(await report.locator("tbody").innerText(),/A01/);assert.doesNotMatch(await report.locator("tbody").innerText(),/B01/);
 assert.match(await report.locator("tbody").innerText(),/07\/12\/2026/);assert.match(await report.locator("tbody").innerText(),/1 día/);
 assert.equal(await report.locator("tbody .cxc-aging-money-cell").innerText(),"$10.00");
 const selectAll=()=>report.getByRole("checkbox",{name:/^Seleccionar todos/});
 await selectAll().check();
 assert.equal(await report.getByRole("checkbox",{name:"Marcar unidad A01",exact:true}).isChecked(),true);
 const firstRowBeforeRefresh=await report.locator('tbody tr').first().elementHandle();
 const summaryBeforeRefresh=await report.locator('.cxc-aging-summary').innerText();
 await page.evaluate(()=>{window.holdRouteReads=true;window.routeResolvers=[];});
 await report.getByRole('button',{name:'Actualizar ruta',exact:true}).click();
 await page.waitForFunction(()=>window.routeResolvers.length>0);
 assert.equal(await report.getByRole('button',{name:'Actualizar ruta',exact:true}).isDisabled(),true);
 assert.equal(await report.locator('tbody tr').count(),1,'The real route loader preserves the visible account while refreshing');
 assert.equal(await report.locator('.cxc-aging-summary').innerText(),summaryBeforeRefresh,'The route refresh does not flash zero totals');
 assert.equal(await report.locator('tbody tr').first().evaluate((element,original)=>element===original,firstRowBeforeRefresh),true,'Refreshing must not remount rows');
 assert.equal(await report.getByRole('checkbox',{name:'Marcar unidad A01',exact:true}).isChecked(),true);
 await page.evaluate(()=>{window.holdRouteReads=false;for(const resolve of window.routeResolvers)resolve([]);});
 await page.waitForFunction(()=>!document.querySelector('.cxc-aging-report button[aria-busy="true"]'));
 await firstRowBeforeRefresh.dispose();
 await close();assert.equal(await page.locator(".ar-essential-unit").innerText(),"A01");
 assert.equal(await page.getByRole("button",{name:/^Contacto por la tarde:/}).isDisabled(),true);
 assert.equal(await page.getByRole("checkbox",{name:"Mañana: contactado con A01",exact:true}).isChecked(),false);
 await open();assert.equal(await report.getByRole("checkbox",{name:"Marcar unidad A01",exact:true}).isChecked(),true);await close();
 await page.evaluate(()=>window.fixture.setActor({isAdmin:true,currentUserId:"admin",canEdit:true}));
 await page.waitForFunction(()=>window.latestRequests.length===2);await respond(1);await open();
 assert.equal(await report.locator("tbody tr").count(),2);
 await report.getByLabel("Agrupar clientes",{exact:true}).selectOption("tenure");
 assert.equal(await report.locator('.cxc-aging-group').count(),2);
 assert.equal(await selectAll().count(),2);
 const groupA=report.locator('.cxc-aging-group').filter({has:page.getByRole('checkbox',{name:'Marcar unidad A01',exact:true})});
 const groupB=report.locator('.cxc-aging-group').filter({has:page.getByRole('checkbox',{name:'Marcar unidad B01',exact:true})});
 const allA=groupA.getByRole('checkbox',{name:/^Seleccionar todos/});
 const allB=groupB.getByRole('checkbox',{name:/^Seleccionar todos/});
 await allA.check();
 assert.equal(await report.getByRole('checkbox',{name:'Marcar unidad A01',exact:true}).isChecked(),true);
 assert.equal(await report.getByRole('checkbox',{name:'Marcar unidad B01',exact:true}).isChecked(),false,'Selecting a group must not select another group');
 assert.equal(await allB.isChecked(),false);
 await allB.check();
 assert.equal(await report.locator('tbody input:checked').count(),2);
 await allA.uncheck();
 assert.equal(await report.getByRole('checkbox',{name:'Marcar unidad B01',exact:true}).isChecked(),true,'Clearing a group preserves the other group');
 assert.equal(await allB.isChecked(),true);
 await allA.check();
 await report.getByLabel("Agrupar clientes",{exact:true}).selectOption("all");
 await report.locator('.cxc-aging-group-filters summary').click();
 await report.getByLabel("Unidad o cliente",{exact:true}).fill("B01");assert.equal(await report.locator("tbody tr").count(),1);assert.match(await report.locator("tbody").innerText(),/B01/);
 await selectAll().uncheck();
 await report.getByLabel("Unidad o cliente",{exact:true}).fill("");
 assert.equal(await report.getByRole("checkbox",{name:"Marcar unidad A01",exact:true}).isChecked(),true);
 assert.equal(await report.getByRole("checkbox",{name:"Marcar unidad B01",exact:true}).isChecked(),false);
 assert.equal(await selectAll().evaluate(element=>element.indeterminate),true);
 await selectAll().check();assert.equal(await report.locator('tbody input:checked').count(),2);
 await selectAll().uncheck();assert.equal(await report.locator('tbody input:checked').count(),0);
 await report.getByLabel("Unidad o cliente",{exact:true}).fill("sin resultados");assert.equal(await selectAll().isDisabled(),true);
 await close();
 await page.getByRole("group",{name:"Seleccionar cartera",exact:true}).getByRole("button",{name:"José · B, D",exact:true}).click();
 await page.waitForFunction(()=>window.latestRequests.length===3);await respond(2);await open();
 assert.equal(await report.locator("tbody tr").count(),1);assert.match(await report.locator("tbody").innerText(),/B01/);assert.doesNotMatch(await report.innerText(),/Cliente A/);
 for(const[width,height]of[[1366,768],[1280,720],[820,1180],[390,844]]){
  await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert(await report.getByRole("button",{name:/Excel/i}).isVisible());
 }
 await page.keyboard.press("Escape");await dialog.waitFor({state:"detached"});
 assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("PASS acceso real 2.1: mismo reporte de 2.0, renta separada de cargos, últimos abonos confirmados, permisos/carteras, marcas independientes, cerrar/Escape y formatos; sin escrituras remotas.");
}finally{await browser.close()}
