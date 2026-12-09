import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const seed = `
window.cloudWrites=[];
window.sourceChecks=[
 {user_id:"fixture-owner",client_id:"client-E01",contact_date:"2026-12-07",shift:"morning",result:"contacted",updated_at:"2026-12-07T14:00:00Z"},
 {user_id:"fixture-owner",client_id:"client-E01",contact_date:"2026-12-07",shift:"afternoon",result:"pending",updated_at:"2026-12-07T19:00:00Z"},
 {user_id:"other-owner",client_id:"client-E01",contact_date:"2026-12-07",shift:"night",result:"contacted",updated_at:"2026-12-07T19:00:00Z"},
 {user_id:"fixture-owner",client_id:"client-E01",contact_date:"2026-12-06",shift:"night",result:"contacted",updated_at:"2026-12-06T19:00:00Z"}];
window.sourceRecords=[
 {client_id:"client-E01",data:{status:"pending",comment:"",updatedAt:"2026-12-07T19:00:00Z",supportNote:"Nota real",
 dailyContactAttemptsByDate:{"2026-12-07":{afternoon:{result:"contacted",updatedAt:"2026-12-07T18:00:00Z"}}}}},
 {client_id:"client-E02",data:{status:"pending",comment:"",updatedAt:"2026-12-07T19:00:00Z",
 dailyContactAttemptsByDate:{"2026-12-07":{afternoon:{result:"contacted",updatedAt:"2026-12-07T18:00:00Z"}}}}}];`;
const contents=fs.readFileSync("tests/receivables-v21-daily-contact.mjs","utf8").match(/const contents = `([\s\S]*?)`;/)[1]
 .replace("window.contactRows=[];window.contactRequests=[];",seed)
 .replace("balance:i?100:0","balance:100");
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",
 define:{"import.meta.env":'{"DEV":true}'},loader:{".png":"dataurl",".svg":"dataurl"},plugins:[{name:"read-only-source",setup(b){
 b.onResolve({filter:/cloudClient$/},()=>({path:"cloud",namespace:"fixture"}));
 b.onLoad({filter:/.*/,namespace:"fixture"},()=>({resolveDir:process.cwd(),contents:`
 export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
 export function getCloudClient(){return{
 rpc(name){if(name==="read_control_units_snapshot")return Promise.resolve({data:{version:1,owner:"fixture-owner",rows:[]},error:null});throw Error("Unexpected RPC "+name)},
 from(table){let filters=[];const q=new Proxy({}, {get(t,key){
 if(["insert","update","upsert","delete"].includes(key))return()=>{window.cloudWrites.push({table,key});throw Error("Source writes forbidden")};
 if(key==="eq")return(...p)=>{filters.push(p);return q};
 if(key==="maybeSingle")return()=>Promise.resolve({data:null,error:null});
 if(key==="then")return resolve=>{
 if(window.failContactReads&&table==="daily_contact_attempts_cloud")return resolve({data:null,error:{code:"42501",message:"Read unavailable"}});
 const data=table==="daily_contact_attempts_cloud"?window.sourceChecks.filter(r=>filters.every(([k,v])=>r[k]===v)):table==="street_management_items_cloud"?window.sourceRecords:[];
 resolve({data,error:null});};return()=>q;
 }});return q}
 }};` }));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text,css=built.outputFiles.find(f=>f.path.endsWith(".css")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:"America/Panama"});page.setDefaultTimeout(8000);
 await page.clock.install({time:new Date("2026-12-07T20:51:00Z")});
 const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{if(new URL(route.request().url()).pathname==="/contact-copy")return route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll("</script","<\\/script")+'</script>'});external.push(route.request().url());return route.abort()});
 const check=(shift,unit="E01")=>page.getByRole("checkbox",{name:shift+": contactado con "+unit,exact:true});
 const notice=page.getByRole("complementary",{name:"Copia local de checks",exact:true});
 const copied=()=>notice.getByRole("button",{name:"Actualizar copia",exact:true}).waitFor();
 const snapshot=()=>page.evaluate(()=>({checks:window.sourceChecks,records:window.sourceRecords}));
 const counts=()=>page.locator(".ar-contact-counter > strong").allTextContents();
 await page.goto("http://127.0.0.1:5174/contact-copy");await copied();
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");
 const original=await snapshot();
 assert.equal(await check("Mañana").isChecked(),true);assert.equal(await check("Tarde").isChecked(),false);assert.equal(await check("Noche").isChecked(),false);
 assert.deepEqual((await counts()).slice(0,3),["1","1","2"]);
 await check("Mañana").click();await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="0/3");
 await check("Tarde").click();await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");
 assert.deepEqual(await snapshot(),original);assert.deepEqual(await page.evaluate(()=>window.cloudWrites),[]);
 await page.reload();await copied();await check("Tarde").waitFor();
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");
 assert.equal(await check("Mañana").isChecked(),false);assert.equal(await check("Tarde").isChecked(),true);
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();
 assert.equal(await check("Tarde","E02").isChecked(),true); // Legacy marks are copied too.
 await page.getByRole("button",{name:"Anterior",exact:true}).click();
 await page.evaluate(()=>{window.sourceChecks[0].result="pending";window.sourceChecks.push({...window.sourceChecks[0],client_id:"client-E02",result:"contacted"});});
 page.once("dialog",dialog=>dialog.dismiss());await notice.getByRole("button",{name:"Actualizar copia",exact:true}).click();
 assert.equal(await check("Tarde").isChecked(),true); // Cancel preserves local work.
 page.once("dialog",dialog=>dialog.accept());await notice.getByRole("button",{name:"Actualizar copia",exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="0/3");
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();
 assert.equal(await check("Mañana","E02").isChecked(),true);assert.equal(await check("Tarde","E02").isChecked(),true);
 const afterSourceChange=await snapshot();
 await page.getByRole("button",{name:"Limpiar checks de prueba",exact:true}).click();
 const modal=page.getByRole("dialog",{name:"Limpiar checks de prueba",exact:true});
 await modal.getByRole("textbox").fill("LIMPIAR GESTION");await modal.getByRole("button",{name:"Limpiar checks de prueba",exact:true}).click();
 await modal.waitFor({state:"detached"});
 assert.equal(await check("Mañana","E02").isChecked(),false);assert.equal(await check("Tarde","E02").isChecked(),false);
 assert.deepEqual(await snapshot(),afterSourceChange);assert.deepEqual(await page.evaluate(()=>window.cloudWrites),[]);
 await page.evaluate(()=>{window.failContactReads=true;});
 page.once("dialog",dialog=>dialog.accept());await notice.getByRole("button",{name:"Actualizar copia",exact:true}).click();await notice.getByRole("alert").waitFor();
 assert.equal(await check("Tarde","E02").isChecked(),false); // Failure never replaces the saved copy.
 assert.deepEqual(await snapshot(),afterSourceChange);
 for(const [width,height] of [[1366,768],[1280,720],[820,1180],[390,844]]){
  await page.setViewportSize({width,height});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(await page.evaluate(()=>window.cloudWrites),[]);
 console.log("PASS copia local: origen moderno/antiguo, prioridad a desmarcados, separación por propietario/fecha, edición y recarga, reemplazo confirmado, limpieza y fallo conservan originales; cero escrituras remotas.");
}finally{await browser.close()}
