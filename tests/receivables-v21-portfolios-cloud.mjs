import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

// Real coordinator and persistence hook, all backend operations are in-memory promises.
const contents = `
import React,{useState} from "react";import{createRoot}from"react-dom/client";
import{useCollectorPortfolios}from"./src/pages/receivablesV21/useCollectorPortfolios";
import{DEFAULT_COLLECTOR_PORTFOLIOS as defaults}from"./src/pages/receivablesV21/collectorPortfolio";
import{CollectorPortfolioManager}from"./src/pages/receivablesV21/CollectorPortfolioManager";
window.requests=[];window.defaults=defaults;
function App(){const[owner,setOwner]=useState("owner-a"),[admin,setAdmin]=useState(true),[open,setOpen]=useState(false);
 const state=useCollectorPortfolios(owner,admin?"admin":"operator",admin);
 window.controls={setOwner,setAdmin,save:state.save,retry:state.retry};
 return <div className="cxc-v21-production"><pre>{JSON.stringify(state)}</pre>
 {admin&&state.status==="ready"?<button onClick={()=>setOpen(true)}>Organizar</button>:null}
 {open&&admin?<CollectorPortfolioManager config={state.data} revision={state.revision} mode={state.mode} owner={owner} groups={["A","B","C","D","E","T"]} inventoryStatus="ready" onRetryInventory={()=>{}}
 onSave={state.save} onClose={()=>setOpen(false)}/>:null}</div>}
createRoot(document.getElementById("root")).render(<App/>);`;
const profiles = [
  { id:"33333333-3333-4333-8333-333333333333", email:"ana@example.test", role:"operator", is_active:true, data_owner_user_id:"owner-a", permissions:{receivables:{view:true,edit:true}} },
  { id:"c7aa8241-3de1-44e0-a2f7-533e672d3f19", email:"ambar@example.test", role:"operator", is_active:true, data_owner_user_id:"owner-a", permissions:{receivables:{view:true,edit:true}} },
  { id:"200b40bb-c823-4267-b9f0-9f603b27539e", email:"jose@example.test", role:"operator", is_active:true, data_owner_user_id:"owner-a", permissions:{receivables:{view:true,edit:true}} },
  ...[{role:"admin"},{is_active:false},{data_owner_user_id:"other"},{permissions:{receivables:{view:false,edit:false}}},{permissions:{receivables:{view:true,edit:false}}}].map((patch,i)=>({id:`excluded-${i}`,email:`excluded-${i}@example.test`,role:"operator",is_active:true,data_owner_user_id:"owner-a",permissions:{receivables:{view:true,edit:true}},...patch}))
];
const buildOptions={stdin:{contents,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"virtual",format:"iife",jsx:"automatic",define:{"import.meta.env":"{}"},
 plugins:[{name:"fake-cloud",setup(b){
  b.onResolve({filter:/cloud\/cloudClient$/},()=>({path:"cloud",namespace:"fake"}));
  b.onResolve({filter:/lib\/supabase$/},()=>({path:"supabase",namespace:"fake"}));
  b.onResolve({filter:/cloud\/userProfileCloudData$/},()=>({path:"profiles",namespace:"fake"}));
  b.onLoad({filter:/.*/,namespace:"fake"},({path})=>({contents:path==="cloud"?`export function getCloudClient(){return{from(table){let op="read",payload,filters=[];const q={select(){return q},eq(...pair){filters.push(pair);return q},insert(data){op="insert";payload=data;return q},update(data){op="update";payload=data;return q},maybeSingle(){return new Promise(resolve=>window.requests.push({table,op,payload,filters,resolve}))}};return q}}}`
  :path==="profiles"?`export async function loadUserProfiles(){return ${JSON.stringify(profiles)}}`
  :'export const supabase={channel(){const c={on(event,filter,callback){window.realtime=callback;return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};'}));
 }}]};
const built=await build(buildOptions), production=await build({...buildOptions,define:{"import.meta.env":'{"PROD":true,"DEV":false}'}});
const development=await build({...buildOptions,define:{"import.meta.env":'{"PROD":false,"DEV":true}'}});
const js=built.outputFiles.find(f=>f.path.endsWith(".js")).text;
const prodJs=production.outputFiles.find(f=>f.path.endsWith(".js")).text;
const devJs=development.outputFiles.find(f=>f.path.endsWith(".js")).text;
const browser=await chromium.launch();
try{
 const page=await browser.newPage();page.setDefaultTimeout(8000);const errors=[],external=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>{const path=new URL(route.request().url()).pathname;if(["/cloud-portfolios","/production-portfolios","/development-portfolios"].includes(path))return route.fulfill({contentType:"text/html",body:'<div id="root"></div><script>'+(path==="/production-portfolios"?prodJs:path==="/development-portfolios"?devJs:js).replaceAll("</script","<\\/script")+'</script>'});external.push(route.request().url());return route.abort()});
 const wait=n=>page.waitForFunction(n=>window.requests.length>=n,n);
 const response=(index,data,error=null)=>page.evaluate(({index,data,error})=>window.requests[index].resolve({data,error}),{index,data,error});
 const state=()=>page.locator("pre").innerText().then(JSON.parse);
 const ready=()=>page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="ready");
 const manager=page.getByRole("region",{name:"Organizar carteras",exact:true});
 const open=()=>page.getByRole("button",{name:"Organizar",exact:true}).click();
 const save=()=>manager.getByRole("button",{name:"Guardar distribución",exact:true}).click();
 const defaults=async()=>page.evaluate(()=>window.defaults);
 await page.goto("http://127.0.0.1:5174/cloud-portfolios");await wait(1);
 await response(0,{data:await defaults(),revision:3});await ready();await open();
 const downloading=page.waitForEvent("download");await manager.getByRole("button",{name:"Descargar distribución",exact:true}).click();
 const download=await downloading, exported=await fs.readFile(await download.path(),"utf8");
 const file=raw=>({name:"carteras.json",mimeType:"application/json",buffer:Buffer.from(raw)});
 await manager.getByLabel("Nombre del cobrador 3").fill("Borrador temporal");
 await manager.getByLabel("Archivo de distribución de carteras").setInputFiles(file(exported));
 await manager.getByText("Borrador cargado. Revisa las letras y usuarios y pulsa Guardar distribución para aplicarlo.",{exact:true}).waitFor();
 assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(),"Nuevo cobrador");
 assert.equal(await page.evaluate(()=>window.requests.length),1,"Importing a draft never writes cloud");
 await manager.getByLabel("Archivo de distribución de carteras").setInputFiles(file(JSON.stringify({...JSON.parse(exported),owner:"other-owner"})));
 await manager.getByText("La distribución pertenece a otra cuenta. Se conservó el borrador actual.",{exact:true}).waitFor();
 assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(),"Nuevo cobrador");
 const user=manager.getByLabel("Usuario del cobrador 3");
 assert.equal(await user.locator('option[value^="excluded"]').count(),0);
 assert.equal(await user.locator('option[value="c7aa8241-3de1-44e0-a2f7-533e672d3f19"]').evaluate(el=>el.disabled),true,await user.innerHTML());
 await user.selectOption("33333333-3333-4333-8333-333333333333");
 await manager.getByLabel("Nombre del cobrador 3").fill("Ana");
 await manager.getByLabel("Cobrador de la letra C",{exact:true}).selectOption("collector-et");
 await save();await wait(2);
 const write=await page.evaluate(()=>{const{resolve,...r}=window.requests[1];return r});
 assert.equal(write.op,"update");assert.deepEqual(write.filters,[["user_id","owner-a"],["revision",3]]);
 assert.equal(write.payload.revision,4);assert.deepEqual(write.payload.data.collectors[2].groups,["C","E","T"]);
 assert.equal(write.payload.data.collectors[2].userId,"33333333-3333-4333-8333-333333333333");
 await response(1,null,{code:"network"});await manager.getByRole("alert").waitFor();
 assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(),"Ana");
 await save();await wait(3);await response(2,{data:write.payload.data,revision:4});await manager.waitFor({state:"detached"});
 assert.equal((await state()).revision,4);
 // Keep unsaved edits during a background refresh; reject outdated revision.
 await open();await manager.getByLabel("Nombre del cobrador 3").fill("Borrador");
 await page.evaluate(()=>window.realtime());await wait(4);await response(3,{data:write.payload.data,revision:5});
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).revision===5);
 assert.equal(await manager.getByLabel("Nombre del cobrador 3").inputValue(),"Borrador");
 await save();await manager.getByRole("alert").getByText("La distribución cambió. Cierra el panel y vuelve a abrirlo antes de guardar.",{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.requests.length),4);
 await manager.getByRole("button",{name:"Cancelar",exact:true}).click();
 // Non-admin cannot invoke save, even through the hook directly.
 await page.evaluate(()=>window.controls.setAdmin(false));await wait(5);await response(4,{data:write.payload.data,revision:5});await ready();
 assert.equal(await page.getByRole("button",{name:"Organizar",exact:true}).count(),0);
 assert.match(await page.evaluate(async()=>{try{await window.controls.save(window.defaults,5)}catch(e){return e.message}}),/Solo ADMIN/);
 // A remote migration is absent: local fallback only on localhost.
 await page.reload();await wait(1);await response(0,null,{code:"PGRST205"});await ready();assert.equal((await state()).mode,"local");
 await open();await save();await manager.waitFor({state:"detached"});assert.equal(await page.evaluate(()=>window.requests.length),1);
 // Network/auth errors do not open default portfolios or silently use a local copy.
 await page.reload();await wait(1);await response(0,null,{code:"42501"});
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="error");
 assert.equal(await page.getByRole("button",{name:"Organizar",exact:true}).count(),0);
 await page.goto("http://review.example.test/cloud-portfolios");await wait(1);await response(0,null,{code:"PGRST205"});
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="error");
 // Late reads from a previous owner are ignored.
 await page.goto("http://127.0.0.1:5174/cloud-portfolios");await wait(1);
 await page.evaluate(()=>window.controls.setOwner("owner-b"));await wait(2);
 await response(1,{data:await defaults(),revision:7});await ready();
 await response(0,{data:write.payload.data,revision:99});
 assert.equal((await state()).revision,7);assert.equal((await state()).owner,"owner-b:admin");
 // DEV edits are local even after the remote table has become available.
 await page.goto("http://127.0.0.1:5174/development-portfolios");await ready();
 assert.equal((await state()).mode,"local");await open();await save();await manager.waitFor({state:"detached"});
 assert.equal(await page.evaluate(()=>window.requests.length),0);
 // The production build must fail closed, including when previewed on localhost.
 await page.goto("http://127.0.0.1:5174/production-portfolios");await wait(1);await response(0,null,{code:"PGRST205"});
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="error");
 assert.equal(await page.getByRole("button",{name:"Organizar",exact:true}).count(),0);
 await page.reload();await wait(1);await page.evaluate(()=>window.controls.setAdmin(false));await wait(2);await response(1,null);
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="error");
 assert.match((await state()).error,/administrador debe guardar/);
 await page.evaluate(()=>window.controls.setAdmin(true));await wait(3);await response(2,null);await ready();
 assert.equal((await state()).mode,"cloud");assert.equal((await state()).revision,0);
 await page.evaluate(()=>window.controls.setOwner(null));
 await page.waitForFunction(()=>JSON.parse(document.querySelector("pre").textContent).status==="error");
 assert.match((await state()).error,/identificar la cuenta/);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log("PASS coordinador/nube aislados: usuarios elegibles, cuenta única, guardado confirmado, fallo conserva borrador, conflictos, ADMIN, propietario y respaldo solo local.");
}finally{await browser.close()}
