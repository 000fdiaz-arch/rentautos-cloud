import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
const contents=`
import React from "react";import{createRoot}from"react-dom/client";import Page from "./src/pages/ReceivablesV21Page";import "./src/styles.css";
const base={name:"Cliente",rentAmount:180,frequency:"weekly",weeklyChargeDay:"monday",monthlyChargeDay:20,installmentsAgreed:100,installmentsPaid:30,installmentsRemaining:70,balance:0,advanceBalance:0,savings:0,status:"activo",createdAt:"2025-01-01",otherCharges:[]};
const clients=[
 {...base,id:"a40",unitId:"A40",otherCharges:[{label:"MULTA KM",amount:725,createdAt:"2026-09-15"}]},
 {...base,id:"c04",unitId:"C04",frequency:"daily",rentAmount:35,otherCharges:[{label:"Cargo",amount:98,createdAt:"2026-09-15"}]},
 {...base,id:"b10",unitId:"B10",frequency:"biweekly",otherCharges:[{label:"Cargo",amount:100,createdAt:"2026-09-15"}]},
 {...base,id:"d01",unitId:"D01",frequency:"monthly",otherCharges:[{label:"Cargo",amount:20,createdAt:"2026-09-15"}]},
 {...base,id:"e01",unitId:"E01",otherCharges:[{label:"Cargo",amount:190,createdAt:"2026-09-15"}]},
 {...base,id:"t01",unitId:"T01",balance:30,otherCharges:[{label:"Cargo",amount:200,createdAt:"2026-09-15"}]},
 {...base,id:"b55",unitId:"B55",balance:100}
];
const configs={a40:{amount:20,cycle:"weekly"},c04:{amount:2,cycle:"daily"},b10:{amount:30,cycle:"biweekly"},d01:{amount:10,cycle:"monthly"},e01:{amount:20,cycle:"weekly"},t01:{amount:20,cycle:"weekly"}};
window.sourcePayments=[
 {id:"a-mon",clientId:"a40",dateApplied:"2026-12-07",amountReceived:205.4,appliedToRent:185,otherChargesApplied:[{label:"MULTA KM",amount:20}]},
 {id:"c-day",clientId:"c04",dateApplied:"2026-12-09",amountReceived:37,appliedToRent:35,otherChargesApplied:[{label:"Cargo",amount:2}]},
 {id:"b-fortnight",clientId:"b10",dateApplied:"2026-12-01",amountReceived:230,appliedToRent:200,otherChargesApplied:[{label:"Cargo",amount:30}]},
 {id:"d-month",clientId:"d01",dateApplied:"2026-11-25",amountReceived:190,appliedToRent:180,otherChargesApplied:[{label:"Cargo",amount:10}]},
 {id:"e-partial",clientId:"e01",dateApplied:"2026-12-07",amountReceived:190,appliedToRent:180,otherChargesApplied:[{label:"Cargo",amount:10}]},
 {id:"t-extra",clientId:"t01",dateApplied:"2026-12-07",amountReceived:20,appliedToRent:0,otherChargesApplied:[{label:"Cargo",amount:20}]}
].map(p=>({...p,paymentMethod:"Efectivo"}));
window.historyRequests=[];window.financialWrites=[];window.held=[];window.hold=true;
createRoot(document.getElementById("root")).render(<div className="cxc-v21-production"><Page clients={clients} payments={[]} otherChargesRetentionByClient={configs}
 dataOwnerUserId="period-owner" routePermissions={{isAdmin:true,currentUserId:"admin"}} lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:"Mora",selectedUnits:[]}} /></div>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",define:{"import.meta.env":"{}"},loader:{".png":"dataurl",".svg":"dataurl"},plugins:[{name:"read-only-period-source",setup(b){
 b.onResolve({filter:/cloudData$/},()=>({path:"data",namespace:"fixture"}));
 b.onResolve({filter:/cloudClient$/},()=>({path:"client",namespace:"fixture"}));
 b.onLoad({filter:/.*/,namespace:"fixture"},({path:p})=>({resolveDir:process.cwd(),contents:p==="data"?`
 export * from ${JSON.stringify(path.resolve("src/cloudData.ts"))};
 export async function loadControlUnits(){return []} export async function loadCloudStreetManagement(){return {}}
 export async function loadCloudActiveRouteItems(){return []}export async function loadCloudDailyContactAttempts(){return []}
 export async function loadCloudCollectionClosures(){return {}}
 export async function loadCloudLatestPaymentsForReceivableTargets(){return []}
 export async function syncCloudStreetManagementDelta(){window.financialWrites.push("management");throw Error("Forbidden write")}
 `:`
 export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
 export function getCloudClient(){return{rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:null,error:{code:'PGRST202',message:'Snapshot RPC not installed in legacy fixture'},status:404})}};if(name!=="read_payment_history_page")throw Error("Unexpected RPC "+name);
 return{abortSignal(signal){window.historyRequests.push(args);return new Promise(resolve=>{
 const finish=()=>{if(window.failReads)return resolve({data:null,error:{code:"42501",message:"Read failed"},status:403});
 const f=args.p_filters;const data=window.sourcePayments.filter(p=>p.dateApplied>=f.dateFrom&&p.dateApplied<=f.dateTo&&(!f.clientId||p.clientId===f.clientId));
 resolve({data:{payments:data.slice(args.p_offset,args.p_offset+args.p_limit),total:data.length},error:null,status:200});};
 if(window.hold)window.held.push(finish);else finish();})}}},from(table){window.financialWrites.push(table);throw Error("Unexpected table write "+table)}};}
 `}));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text,css=built.outputFiles.find(f=>f.path.endsWith(".css")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:"America/Panama"});page.setDefaultTimeout(10000);
 await page.clock.install({time:new Date("2026-12-09T18:15:00Z")});const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",r=>{if(new URL(r.request().url()).pathname==="/period-management")return r.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll("</script","<\\/script")+'</script>'});external.push(r.request().url());return r.abort()});
 const counts=()=>page.locator(".ar-contact-counter > strong").allTextContents();
 const waitCount=n=>page.waitForFunction(n=>document.querySelectorAll('.ar-contact-counter > strong')[3]?.textContent===String(n),n);
 const portfolio=name=>page.getByRole("group",{name:"Seleccionar cartera",exact:true}).getByRole("button",{name,exact:true});
 await page.goto("http://127.0.0.1:5174/period-management");await page.getByRole('button',{name:'Ver todas',exact:true}).click();await page.getByText("Comprobando el compromiso del período",{exact:true}).waitFor();
 assert.equal(await page.getByText("Cobrar otros cargos",{exact:true}).count(),0);
 assert.equal(await page.getByRole("button",{name:"Sin marcar Contactado: comprobando compromisos",exact:true}).isDisabled(),true);
 await page.waitForFunction(()=>window.historyRequests.length>=3);
 await page.evaluate(()=>{window.hold=false;window.held.splice(0).forEach(f=>f());});await waitCount(3);
 assert.deepEqual((await counts()).slice(0,4),["7","3","3","3"],"The first round also includes current active units awaiting GPS");
 assert.equal(await page.locator('.ar-essential-unit').innerText(),"A40");
 await page.getByText("Renta y compromiso al día",{exact:true}).waitFor();
 assert.match(await page.locator('.ar-collector-debt-list').innerText(),/\$725.00/);
 assert.match(await page.locator('.ar-commitment-period').innerText(),/\$20.00 de \$20.00/);
 assert.equal(await page.locator('.ar-essential-management select').isVisible(),false);
 const reads=await page.evaluate(()=>window.historyRequests);
 assert(reads.some(r=>r.p_filters.clientId==="b10"&&r.p_filters.dateFrom==="2026-11-30"&&r.p_filters.dateTo==="2026-12-06"));
 assert(reads.some(r=>r.p_filters.clientId==="d01"&&r.p_filters.dateFrom==="2026-11-20"));
 assert.equal(reads.some(r=>!r.p_filters.clientId&&r.p_filters.dateFrom<"2026-12-07"),false);
 await page.getByRole("button",{name:"Sin marcar Contactado: 3",exact:true}).click();assert.equal(await page.locator('.ar-essential-unit').innerText(),"B55");
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();assert.equal(await page.locator('.ar-essential-unit').innerText(),"C04","The complete traversal includes units with a fulfilled commitment");
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();assert.equal(await page.locator('.ar-essential-unit').innerText(),"D01");
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();assert.equal(await page.locator('.ar-essential-unit').innerText(),"E01");
 assert.match(await page.locator('.ar-commitment-period').innerText(),/\$10.00/);
 await portfolio("Ambar · A, C").click();await waitCount(0);assert.equal(await page.getByText("Renta y compromiso al día",{exact:true}).count(),1);
 await portfolio("José · B, D").click();await waitCount(1);await page.getByRole("button",{name:"Contacto por la mañana: 3 pendientes",exact:true}).click();
 assert.equal(await page.locator('.ar-essential-unit').innerText(),"B55","Changing the counter preserves the current pending unit");
 await page.getByRole('button',{name:'Anterior',exact:true}).click();assert.equal(await page.locator('.ar-essential-unit').innerText(),"B10","A current unit awaiting GPS remains in the first round");
 await portfolio("Nuevo cobrador · E, T").click();await waitCount(2);
 await portfolio("Todos").click();await waitCount(3);
 for(const[width,height]of[[1366,768],[1280,720],[820,1180],[390,844]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
 // An annulment or changed allocation must be reflected without editing the debt.
 await page.evaluate(()=>{window.sourcePayments=window.sourcePayments.filter(p=>p.clientId!=="a40");window.dispatchEvent(new Event("focus"));});await waitCount(4);
 await page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill('A40');await page.getByRole('button',{name:'Buscar',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==='A40');
 assert.match(await page.locator('.ar-commitment-period').innerText(),/\$20.00/);
 await page.evaluate(()=>{window.failReads=true;window.dispatchEvent(new Event("focus"));});
 await page.getByRole("button",{name:"Sin marcar Contactado: comprobando compromisos",exact:true}).waitFor();
 assert.equal(await page.getByText("Renta y compromiso al día",{exact:true}).count(),0);
 assert.deepEqual(await page.evaluate(()=>window.financialWrites),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("PASS gestión por período: A40 conserva $725 y sale de pendientes al cubrir $20; diarios/quincenales/mensuales satisfechos fuera de la cola, parciales/renta pendientes dentro, todas las carteras, consulta paginada por cliente, anulación/error y formatos; sin escrituras reales.");
}finally{await browser.close()}
