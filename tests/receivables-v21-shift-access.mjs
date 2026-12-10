import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const ambar={isAdmin:false,currentUserId:"c7aa8241-3de1-44e0-a2f7-533e672d3f19"};
const contents=fs.readFileSync("tests/receivables-v21-daily-contact.mjs","utf8").match(/const contents = `([\s\S]*?)`;/)[1]
 .replace('window.contactRows=[];window.contactRequests=[];', 'window.contactRows=[];window.contactRequests=[];window.readRequests=[];window.holdReads=true;window.streetRows=["A01","C01"].map(unit=>({client_id:"client-"+unit,data:{status:"no_answer",comment:"",supportNote:"No contesta; continuar los intentos por turno.",updatedAt:"2026-12-08T20:00:00Z"}}));')
 .replace('["E01","E02"]','["A01","C01","B01"]')
 .replace('balance:i?100:0','balance:100')
 .replace('function App(){const[version',`function App(){const[actor,setActor]=useState(${JSON.stringify(ambar)});const[version`)
 .replace('window.fixture={remount:','window.fixture={setActor,remount:')
 .replace(/routePermissions=\{\{isAdmin,currentUserId:isAdmin\?"admin":"[^"]+"\}\}/,'routePermissions={actor}');
assert(contents.includes('routePermissions={actor}'), 'The shift fixture must run as the collector, not ADMIN');
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",
 define:{"import.meta.env":"{}"},loader:{".png":"dataurl",".svg":"dataurl"},plugins:[{name:"memory-contact-api",setup(b){
 b.onResolve({filter:/cloudClient$/},()=>({path:"cloud",namespace:"fixture"}));
 b.onLoad({filter:/.*/,namespace:"fixture"},()=>({resolveDir:process.cwd(),contents:`
 export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
 export function getCloudClient(){return{rpc(name){if(name==="read_control_units_snapshot")return Promise.resolve({data:{version:1,owner:"fixture-owner",rows:[]},error:null});throw Error("Unexpected RPC "+name)},
 from(table){let filters=[],payload;const q=new Proxy({}, {get(t,key){
 if(key==="upsert")return data=>{if(table!=="daily_contact_attempts_cloud")return q;payload=data;return q};
 if(key==="eq")return(...p)=>{filters.push(p);return q};
 if(key==="single")return()=>new Promise(resolve=>window.contactRequests.push({payload,resolve}));
 if(key==="maybeSingle")return()=>Promise.resolve({data:null,error:null});
 if(key==="then")return resolve=>{if(table==="daily_contact_attempts_cloud"&&window.holdReads){window.readRequests.push(resolve);return}
 resolve({data:table==="daily_contact_attempts_cloud"?window.contactRows.filter(r=>filters.every(([k,v])=>r[k]===v)):table==="street_management_items_cloud"?window.streetRows:[],error:null})};
 return()=>q;}});return q}};}` }));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text,css=built.outputFiles.find(f=>f.path.endsWith(".css")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:"America/Panama"});page.setDefaultTimeout(8000);
 await page.clock.install({time:new Date("2026-12-08T23:30:00Z")});
 const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{if(new URL(route.request().url()).pathname==="/shift-access")return route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll("</script","<\\/script")+'</script>'});external.push(route.request().url());return route.abort()});
 const check=(shift,unit)=>page.getByRole("checkbox",{name:shift+": contactado con "+unit,exact:true});
 const counter=shift=>page.getByRole("button",{name:new RegExp("^Contacto por la "+shift.toLowerCase()+":")});
 const request=n=>page.waitForFunction(n=>window.contactRequests.length===n,n);
 const respond=(index,fail=false)=>page.evaluate(({index,fail})=>{const r=window.contactRequests[index];if(fail){r.resolve({data:null,error:{code:"42501",message:"Sin permiso"}});return}
 const row={...r.payload,updated_at:new Date().toISOString()};window.contactRows=[...window.contactRows.filter(old=>!(old.client_id===row.client_id&&old.shift===row.shift)),row];r.resolve({data:row,error:null});},{index,fail});
 const finishRead=(fail=false)=>page.evaluate(fail=>{window.holdReads=false;for(const resolve of window.readRequests.splice(0))resolve({data:fail?null:window.contactRows,error:fail?{code:"42501",message:"No disponible"}:null});},fail);
 const unit=()=>page.locator(".ar-essential-unit").innerText();
 await page.goto("http://127.0.0.1:5174/shift-access");await counter("Tarde").waitFor();
 assert.equal(await counter("Tarde").isDisabled(),true);assert.equal(await counter("Noche").isDisabled(),true);
 assert.equal(await check("Tarde","A01").count(),0);assert.equal(await check("Mañana","A01").count(),0);
 await page.waitForFunction(()=>window.readRequests.length>0);await finishRead();await check("Mañana","A01").waitFor();
 assert.match(await counter("Mañana").getAttribute("aria-label"),/2 pendientes/); // B belongs to José.
 await check("Mañana","A01").click();await request(1);assert.equal(await counter("Tarde").isDisabled(),true);
 await respond(0);await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");
 assert.equal(await counter("Tarde").isDisabled(),true);await page.getByRole("button",{name:"Siguiente",exact:true}).click();assert.equal(await unit(),"C01");
 await check("Mañana","C01").click();await request(2);await respond(1,true);await page.locator('.ar-daily-contact-save-state.is-error').waitFor();assert.equal(await counter("Tarde").isDisabled(),true);
 await check("Mañana","C01").click();await request(3);await respond(2);await page.waitForFunction(()=>!document.querySelectorAll('.ar-contact-counter')[1].disabled);
 assert.equal(await check("Tarde","C01").count(),1);assert.equal(await check("Noche","C01").count(),0);
 await counter("Tarde").click();assert.equal(await unit(),"A01");
 await check("Tarde","A01").click();await request(4);await respond(3);await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==="C01");
 assert.equal(await counter("Noche").isDisabled(),true);await check("Tarde","C01").click();await request(5);await respond(4);
 await page.waitForFunction(()=>!document.querySelectorAll('.ar-contact-counter')[2].disabled);await counter("Noche").click();assert.equal(await unit(),"A01");assert.equal(await check("Noche","A01").count(),1);
 // Undoing an earlier saved check relocks the later list and hides its controls.
 await check("Mañana","A01").click();await request(6);assert.equal(await counter("Noche").isDisabled(),false);await respond(5);
 await page.waitForFunction(()=>document.querySelectorAll('.ar-contact-counter')[2].disabled);
 assert.equal(await counter("Mañana").getAttribute("aria-pressed"),"true");assert.equal(await check("Tarde","A01").count(),0);
 assert.equal(await page.evaluate(()=>window.contactRows.find(r=>r.client_id==="client-A01"&&r.shift==="afternoon").result),"contacted");
 // Already Contactado units must not be assigned again for a missing shift mark.
 await page.evaluate(()=>{window.streetRows=[{client_id:"client-A01",data:{status:"contacted",comment:"",updatedAt:new Date().toISOString()}}];window.fixture.remount();});
 await check("Mañana","A01").waitFor();await page.waitForFunction(()=>!document.querySelectorAll('.ar-contact-counter')[2].disabled);
 assert.match(await counter("Mañana").getAttribute("aria-label"),/0 pendientes/);
 await page.evaluate(()=>window.fixture.setActor({isAdmin:true,currentUserId:"admin"}));await check("Mañana","A01").waitFor();
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();await page.getByRole("button",{name:"Siguiente",exact:true}).click();
 await check("Mañana","C01").click();await request(7);await respond(6);
 await page.waitForFunction(()=>!document.querySelector('input[aria-label="Mañana: contactado con C01"]').checked);
 assert.equal(await counter("Tarde").isDisabled(),false);assert.equal(await counter("Noche").isDisabled(),false);await counter("Noche").click();assert.equal(await check("Noche","B01").count(),1);
 await page.evaluate(actor=>window.fixture.setActor(actor),ambar);
 await page.waitForFunction(()=>document.querySelector('.ar-collector-portfolio > strong')?.textContent.startsWith("Ambar"));
 await check("Mañana","A01").waitFor();assert.equal(await counter("Tarde").isDisabled(),true);
 // A later load error must not unlock an empty-looking portfolio.
 await page.evaluate(()=>{window.holdReads=true;window.fixture.remount();});await page.waitForFunction(()=>window.readRequests.length>0);await finishRead(true);
 await page.getByRole("button",{name:"Reintentar contactos",exact:true}).waitFor();assert.equal(await counter("Tarde").isDisabled(),true);
 await page.getByRole("button",{name:"Reintentar contactos",exact:true}).click();await check("Mañana","A01").waitFor();assert.equal(await counter("Tarde").isDisabled(),true);
 for(const[width,height]of[[1366,768],[820,1180],[390,844]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("PASS turnos por cartera: Mañana→Tarde→Noche tras guardar pendientes reales, Contactados no se reasignan, error no habilita, desmarcar un pendiente relockea sin borrar datos y ADMIN libre; sin escrituras reales.");
}finally{await browser.close()}
