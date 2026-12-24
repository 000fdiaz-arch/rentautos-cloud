import assert from "node:assert/strict";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

// Real page and real save/read adapters against an isolated in-memory backend.
const contents = `
import React,{useState} from "react";import{createRoot}from"react-dom/client";
import ReceivablesV21Page from "./src/pages/ReceivablesV21Page";import "./src/styles.css";
window.contactRows=[];window.contactRequests=[];
const clients=["E01","E02"].map((unitId,i)=>({id:"client-"+unitId,unitId,name:"Cliente "+unitId,status:"activo",
 rentAmount:364,frequency:"biweekly",installmentsAgreed:60,installmentsPaid:10,installmentsRemaining:50,
 balance:i?100:0,advanceBalance:0,savings:0,otherCharges:[],createdAt:"2026-09-01T12:00:00Z"}));
function App(){const[version,setVersion]=useState(0),[readOnly,setReadOnly]=useState(false),[isAdmin,setIsAdmin]=useState(true),[clientRows,setClientRows]=useState(clients);
 window.fixture={remount:()=>setVersion(v=>v+1),setReadOnly,setIsAdmin,setClientRows};
 return <div className="cxc-v21-production"><ReceivablesV21Page key={version} clients={clientRows} payments={[]}
 dataOwnerUserId="fixture-owner" readOnly={readOnly} routePermissions={{isAdmin,currentUserId:isAdmin?"admin":"c7aa8241-3de1-44e0-a2f7-533e672d3f19"}}
 lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:"Mora",selectedUnits:[]}} /></div>}
createRoot(document.getElementById("root")).render(<App/>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",
 define:{"import.meta.env":"{}"},loader:{".png":"dataurl",".svg":"dataurl"},plugins:[{name:"memory-backend",setup(b){
 b.onResolve({filter:/cloudClient$/},()=>({path:"cloud",namespace:"fixture"}));
 b.onLoad({filter:/.*/,namespace:"fixture"},()=>({resolveDir:process.cwd(),contents:`
 export {PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged} from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts"))};
 export function getCloudClient(){return {
  rpc(name){if(name==="read_control_units_snapshot")return Promise.resolve({data:{version:1,owner:"fixture-owner",rows:[]},error:null});throw Error("Unexpected RPC: "+name)},
  from(table){let payload,filters=[];const q=new Proxy({}, {get(t,key){
   if(key==="upsert")return data=>{if(table!=="daily_contact_attempts_cloud")throw Error("Unexpected write: "+table);payload=data;return q};
   if(key==="eq")return (...pair)=>{filters.push(pair);return q};
   if(key==="single")return ()=>new Promise(resolve=>window.contactRequests.push({table,payload,resolve}));
   if(key==="maybeSingle")return ()=>Promise.resolve({data:null,error:null});
   if(key==="then")return resolve=>resolve({data:table==="daily_contact_attempts_cloud"?window.contactRows.filter(row=>filters.every(([key,value])=>row[key]===value)):[],error:null});
   return ()=>q;
  }});return q}
 }};` }));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text,css=built.outputFiles.find(f=>f.path.endsWith(".css")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},timezoneId:"America/Panama"});page.setDefaultTimeout(8000);
 await page.clock.install({time:new Date("2026-12-07T20:51:00Z")});
 const errors=[],external=[];page.on("pageerror",error=>errors.push(error.message));
 await page.route("**/*",route=>{if(new URL(route.request().url()).pathname==="/daily-contact")return route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll("</script","<\\/script")+'</script>'});external.push(route.request().url());return route.abort()});
 const check=(shift,unitId="E01")=>page.getByRole("checkbox",{name:shift+": contactado con "+unitId,exact:true});
 const unit=()=>page.locator(".ar-essential-unit").innerText();
 const count=index=>page.locator(".ar-contact-counter > strong").nth(index).innerText();
 const request=n=>page.waitForFunction(n=>window.contactRequests.length===n,n);
 const respond=(index,fail=false)=>page.evaluate(({index,fail})=>{const r=window.contactRequests[index];
  if(fail){r.resolve({data:null,error:{code:"42501",message:"Sin permiso"}});return}
  const row={...r.payload,updated_at:new Date().toISOString()};
  window.contactRows=[...window.contactRows.filter(old=>!(old.user_id===row.user_id&&old.client_id===row.client_id&&old.contact_date===row.contact_date&&old.shift===row.shift)),row];
  r.resolve({data:row,error:null});},{index,fail});
 await page.goto("http://127.0.0.1:5174/daily-contact");
 await page.getByText("Registrar contacto opcional",{exact:true}).click();await check("Mañana").waitFor();
 await page.getByText("Sin cobro pendiente",{exact:true}).waitFor();assert.equal(await unit(),"E01");
 assert.equal(await count(0),"1");assert.equal(await count(1),"1");
 assert.equal(await check("Noche").isDisabled(),true);
 await check("Mañana").click();await request(1);
 assert.equal(await check("Mañana").isDisabled(),true);assert.equal(await check("Mañana").isChecked(),false);
 await page.locator(".ar-daily-contact-save-state.is-saving").waitFor();assert.equal(await count(0),"1");
 assert.deepEqual(await page.evaluate(()=>window.contactRequests[0].payload),{user_id:"fixture-owner",client_id:"client-E01",contact_date:"2026-12-07",shift:"morning",result:"contacted"});
 await respond(0);
 await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==="E02");
 await page.getByRole("button",{name:"Anterior",exact:true}).click();
 await page.getByText("Registrar contacto opcional",{exact:true}).click();
 assert.equal(await check("Mañana").isChecked(),true);assert.equal(await count(0),"1");assert.equal(await unit(),"E01");
 await check("Mañana").click();await request(2);await respond(1,true);await page.locator(".ar-daily-contact-save-state.is-error").waitFor();
 assert.equal(await check("Mañana").isChecked(),true);assert.equal(await count(0),"1");
 await check("Mañana").click();await request(3);await respond(2);
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="0/3");assert.equal(await count(0),"1");
 await check("Tarde").click();await request(4);await respond(3);
 await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==="E02");
 await page.getByRole("button",{name:"Anterior",exact:true}).click();
 await page.getByText("Registrar contacto opcional",{exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");assert.equal(await count(1),"1");
 await page.evaluate(()=>window.fixture.remount());await page.getByText("Registrar contacto opcional",{exact:true}).click();await check("Tarde").waitFor();
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==="1/3");
 assert.equal(await check("Tarde").isChecked(),true);assert.equal(await check("Mañana").isChecked(),false);
 // Confirmed completion leaves the current group through its normal cursor logic.
 await page.getByRole("button",{name:"Contacto por la mañana: 1 pendientes",exact:true}).click();
 assert.equal(await unit(),"E01");
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();
 assert.equal(await unit(),"E02");
 await page.getByRole("checkbox",{name:"Mañana: contactado con E02",exact:true}).click();await request(5);await respond(4);
 await page.waitForFunction(()=>document.querySelectorAll('.ar-contact-counter > strong')[0]?.textContent==="0");
 assert.equal(await unit(),"E02","Completing a turn preserves the final unit in the complete traversal");
 await page.getByRole("button",{name:"Ver todas",exact:true}).click();
 await page.evaluate(()=>window.fixture.setReadOnly(true));
 await page.getByText("Registrar contacto opcional",{exact:true}).click();
 assert.equal(await check("Mañana").isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.contactRequests.length),5);
 // A collector can advance with today's confirmed morning check and a Pending result.
 await page.goto("http://127.0.0.1:5174/daily-contact");
 await page.getByText("Sin cobro pendiente",{exact:true}).waitFor();
 await page.evaluate(()=>{
  window.fixture.setClientRows(rows=>rows.map(row=>({...row,unitId:row.unitId.replace("E","A"),balance:100})));
  window.fixture.setIsAdmin(false);
 });
 const next=page.getByRole("button",{name:"Siguiente",exact:true});
 const result=()=>page.getByRole("combobox",{name:"Gestión de A01",exact:true});
 const morningCheck=check("Mañana","A01");
 await page.waitForFunction(()=>document.querySelector('.ar-ledger-unit-navigation button:last-child')?.disabled);
 assert.equal(await result().inputValue(),"pending");
 await morningCheck.click();await request(1);
 assert.equal(await next.isDisabled(),true,"An unconfirmed check must keep navigation blocked");
 await respond(0,true);await page.locator(".ar-daily-contact-save-state.is-error").waitFor();
 assert.equal(await next.isDisabled(),true);assert.equal(await morningCheck.isChecked(),false);
 await morningCheck.click();await request(2);await respond(1);
 await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==="A02");
 await page.evaluate(()=>window.fixture.remount());await morningCheck.waitFor();
 assert.equal(await result().inputValue(),"pending","Checking Morning must not close the management result");
 assert.equal(await page.getByRole("textbox",{name:"Notas de A01",exact:true}).inputValue(),"");
 await page.evaluate(()=>window.fixture.remount());
 await morningCheck.waitFor();
 await page.waitForFunction(()=>!document.querySelector('.ar-ledger-unit-navigation button:last-child').disabled);
 assert.equal(await morningCheck.isChecked(),true,"A saved check still unlocks after reloading the page component");
 assert.equal(await result().inputValue(),"pending");
 await morningCheck.click();await request(3);
 assert.equal(await next.isDisabled(),true,"Removing a check also waits for confirmation");
 await respond(2);
 await page.waitForFunction(()=>!document.querySelector('.ar-daily-contact-check input')?.checked);
 assert.equal(await next.isDisabled(),true,"An unchecked morning must block again");
 await morningCheck.click();await request(4);await respond(3);
 await page.waitForFunction(()=>document.querySelector('.ar-essential-unit')?.textContent==="A02");
 await page.evaluate(()=>window.fixture.remount());await morningCheck.waitFor();
 await page.clock.setSystemTime(new Date("2026-12-08T20:51:00Z"));await page.clock.runFor(60_000);
 await page.waitForFunction(()=>document.querySelector('.ar-ledger-unit-navigation button:last-child')?.disabled
  && !document.querySelector('.ar-daily-contact-check input')?.checked);
 assert.equal(await result().inputValue(),"pending");
 assert.equal(await page.evaluate(()=>window.contactRequests.length),4);
 // Afternoon in Ver todas must advance once after the save, independently of the result selector.
 await page.goto("http://127.0.0.1:5174/daily-contact");
 await page.getByText("Sin cobro pendiente",{exact:true}).waitFor();
 await page.evaluate(()=>{
  window.fixture.setClientRows(rows=>[...rows,{...rows[0],id:"client-E03",unitId:"E03"}].map(row=>({...row,unitId:row.unitId.replace("E","A"),balance:100})));
  window.fixture.setIsAdmin(false);
 });
 const waitUnit=id=>page.waitForFunction(id=>document.querySelector('.ar-essential-unit')?.textContent===id,id);
 const previous=page.getByRole('button',{name:'Anterior',exact:true});
 await waitUnit('A01');
 let write=0;
 for (const id of ['A01','A02','A03']) {
  await check('Mañana',id).click();await request(++write);await respond(write-1);
  await waitUnit(id==='A01'?'A02':'A03');
  await page.waitForFunction(()=>!document.querySelector('.ar-daily-contact-save-state.is-saving'));
 }
 await previous.click();await waitUnit('A02');await previous.click();await waitUnit('A01');
 await check('Tarde','A01').click();await request(++write);
 assert.equal(await unit(),'A01','Afternoon waits for confirmed persistence');
 await respond(write-1,true);await page.locator('.ar-daily-contact-save-state.is-error').waitFor();
 assert.equal(await unit(),'A01','A failed afternoon save cannot navigate');
 await check('Tarde','A01').click();await request(++write);await respond(write-1);await waitUnit('A02');
 await page.clock.runFor(3000);assert.equal(await unit(),'A02','Saving advances exactly one unit');
 assert.equal(await page.getByRole('combobox',{name:'Gestión de A02',exact:true}).inputValue(),'pending');
 await previous.click();await waitUnit('A01');
 assert.equal(await check('Tarde','A01').isChecked(),true);
 await check('Tarde','A01').click();await request(++write);await respond(write-1);
 await page.waitForFunction(()=>!document.querySelectorAll('.ar-daily-contact-check input')[1].checked);
 assert.equal(await unit(),'A01','Removing an afternoon check cannot navigate');
 // The pending-turn group keeps its existing cursor: no additional skip.
 await page.getByRole('button',{name:'Contacto por la tarde: 3 pendientes',exact:true}).click();await waitUnit('A01');
 await check('Tarde','A01').click();await request(++write);await respond(write-1);await waitUnit('A02');
 await page.clock.runFor(1000);assert.equal(await unit(),'A02');
 await page.getByRole('button',{name:'Ver todas',exact:true}).click();await waitUnit('A01');
 await next.click();await waitUnit('A02');await next.click();await waitUnit('A03');
 await check('Tarde','A03').click();await request(++write);await respond(write-1);
 await page.waitForFunction(()=>document.querySelector('.ar-daily-contact-header strong')?.textContent==='2/3');
 await page.clock.runFor(1000);assert.equal(await unit(),'A03','Last unit never wraps to the first');
 await page.evaluate(()=>window.fixture.remount());await waitUnit('A01');
 await page.clock.runFor(1000);assert.equal(await unit(),'A01','Loaded afternoon checks cannot request navigation');
 // ADMIN may navigate while saving. An old acknowledgement must not move them again,
 // even if they return to the source unit before the response arrives.
 await page.evaluate(()=>window.fixture.setIsAdmin(true));
 await next.click();await waitUnit('A02');
 await check('Tarde','A02').click();await request(++write);
 await previous.click();await waitUnit('A01');await next.click();await waitUnit('A02');
 await respond(write-1);await page.clock.runFor(1000);
 assert.equal(await unit(),'A02','Manual navigation cancels the pending automatic advance');
 // A normal ADMIN check still advances after confirmation.
 await check('Tarde','A02').click();await request(++write);await respond(write-1);
 await page.waitForFunction(()=>!document.querySelectorAll('.ar-daily-contact-check input')[1].checked);
 await check('Tarde','A02').click();await request(++write);await respond(write-1);await waitUnit('A03');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS Tarde en Ver todas: avance único tras confirmación para cobrador y ADMIN; error, desmarcar, recarga y navegación manual no saltan; última unidad no vuelve al inicio y grupo de Tarde no duplica el avance.');
 console.log("PASS E01 al día: contacto opcional con guardado/recarga sin exigir gestión ni aumentar pendientes; el grupo solo contiene E02 con deuda, errores/futuro/solo lectura conservan sus reglas; sin escrituras reales.");
 console.log("PASS cobradora con deuda: Mañana confirmada avanza con resultado Pendiente y sin nota; falla/guardado bloquean, recarga conserva, desmarcar y cambiar de día vuelven a bloquear; sin escrituras reales.");
}finally{await browser.close()}
