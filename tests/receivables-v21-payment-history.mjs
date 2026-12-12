import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("const clients = [];", "window.historyRequests = []; window.historyFleet = []; const clients = [];")
  .replace("routePermissions={actor}", "routePermissions={actor} dataOwnerUserId={actor.owner} readOnly={actor.readOnly ?? false}");
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual",
  format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" },
  plugins: [{ name: "history-cloud-fixture", setup(builder) {
    builder.onResolve({ filter: /cloudClient$/ }, () => ({ path: "cloud", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: process.cwd(), contents: `
      export { PAGE_SIZE, withCloudRetry, dedupeLoad, hasRowChanged } from ${JSON.stringify(path.resolve("src/cloud/cloudClient.ts").replaceAll("\\", "/"))};
      export function getCloudClient(){return {
        rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:null,error:{code:'PGRST202',message:'Snapshot RPC not installed in legacy fixture'},status:404})}};
          if(name==='read_control_units_snapshot')return Promise.resolve({data:{version:1,owner:args.p_user_id,rows:window.historyFleet},error:null});
          if(name==='read_payment_history_page')return {abortSignal(signal){
            if(!args.p_filters.clientId)return Promise.resolve({data:{payments:[],total:0},error:null});
            return new Promise(resolve=>window.historyRequests.push({name,args,signal,resolve}));
          }};
          throw new Error('Unexpected RPC '+name);
        },
        from(){const query=new Proxy({}, {get(target,key){if(key==='then')return resolve=>resolve({data:[],error:null});if(key==='maybeSingle'||key==='single')return ()=>Promise.resolve({data:null,error:null});return ()=>query;}});return query;}
      };}
    ` }));
  } }]
});
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text, css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage(); page.setDefaultTimeout(8_000);
  await page.clock.install({ time: new Date("2026-12-07T17:00:00Z") });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).pathname === "/history-review") return route.fulfill({ contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div><script>' + js.replaceAll("</script", "<\\/script") + '</script>' });
    external.push(route.request().url()); return route.abort();
  });
  const setup = (owner) => page.evaluate(owner => {
    const client = { id:"history-a",unitId:"A04",name:"Cliente de historial",frequency:"daily",rentAmount:35,installmentsAgreed:500,installmentsPaid:300,installmentsRemaining:200,balance:253,otherCharges:[],advanceBalance:0,savings:0,createdAt:"2025-01-01T12:00:00Z",status:"activo" };
    window.fixture.setClientRows([client,{...client,id:"history-b",unitId:"B01",name:"Otro cliente"}]);
    window.fixture.setPayments(Array.from({length:7},(_,index)=>({id:"hp"+index,receiptNumber:"R"+index,clientId:"history-a",clientUnit:index===6?"B06":"A04",clientName:client.name,dateApplied:"2026-12-0"+(7-index),createdAt:"2026-12-07T10:00:00Z",amountReceived:[60,100,50,10,-20,0,35][index],appliedToRent:index===2?undefined:[60,80,50,10,-20,0,35][index],paymentMethod:index===3?"Descuento":"Efectivo",otherChargesApplied:index===1?[{label:"Cargo",amount:20}]:[],otherChargesDueAfter:[],finesApplied:[],finesDueAfter:[],ticketsApplied:[],ticketsDueAfter:[],centavosAhorro:0,rentAmount:35,frequency:"daily",balanceBefore:198,balanceAfter:118,installmentsDeducted:2,installmentsPaidAfter:100,installmentsRemainingAfter:400,savingsAfter:0,reference:index===1?"TRX-20":"",...(index===6?{paymentContext:"provisional_rental",provisionalRentalId:"rental-test"}:{})})).concat([{id:"other-client",receiptNumber:"OTHER",clientId:"history-b",clientUnit:"B01",dateApplied:"2026-12-07",amountReceived:999,appliedToRent:999,paymentMethod:"Efectivo"}]));
    window.fixture.setManagement({"history-a":{status:"pending",comment:"",supportNote:"Conservar esta nota.",updatedAt:"2026-12-07T10:00:00Z"}});
    window.fixture.setActor({isAdmin:true,currentUserId:"admin-fixture",currentUserEmail:"admin@example.test",owner});
  }, owner);
  const history = page.getByRole("region",{name:"Historial de pagos de A04",exact:true});
  for (const [width,height] of [[1366,768],[1280,720],[820,1180],[390,844]]) {
    await page.setViewportSize({width,height}); await page.goto("http://127.0.0.1:5174/history-review");
    await page.locator(".ar-essential-unit").waitFor(); await setup();
    await page.getByRole("button",{name:"Historial de pagos",exact:true}).click();
    await history.waitFor();
    assert.deepEqual(await history.locator(".ar-history-record").getByRole("article").allTextContents(), []); // No nested duplicate receipt list.
    assert.equal(await history.locator(".ar-history-record").count(),3);
    assert.equal(await history.getByText("1–3 de 7 registros",{exact:true}).count(),1);
    assert(!(await history.innerText()).includes("999"));
    assert.equal(await page.locator(".ar-essential-financial").count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    fs.mkdirSync("artifacts",{recursive:true}); await page.screenshot({path:"artifacts/receivables-v21-history-"+width+".png"});
    if(width>1100){const bounds=await history.boundingBox();assert(bounds.y+bounds.height<=height+1,JSON.stringify({width,bounds}));}
    assert.equal(await history.getByRole("button",{name:/Ver desglose/}).count(),0);
    await history.getByRole("button",{name:"Ver factura R1",exact:true}).click();
    const invoice = history.getByRole("region",{name:"Factura R1",exact:true});
    await invoice.locator(".receipt-card--history").waitFor();
    const invoiceText = await invoice.innerText();
    assert.match(invoiceText,/R1/); assert.match(invoiceText,/Domingo 06 de diciembre/);
    assert.match(await history.locator(".ar-payment-history-heading").innerText(), /6 dic 2026/);
    assert.match(invoiceText,/\$100.00/); assert.match(invoiceText,/\$20.00/); assert.match(invoiceText,/\$118.00/);
    assert(!invoiceText.includes("$253.00") && !invoiceText.includes("NaN"));
    assert.equal(await history.locator(".ar-history-record").count(),0);
    assert.equal(await history.getByRole("button").count(),1);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:"artifacts/receivables-v21-invoice-"+width+".png",fullPage:true});
    await history.getByRole("button",{name:"Volver al historial",exact:true}).click();
    assert.equal(await history.getByText("1–3 de 7 registros",{exact:true}).count(),1);
    await history.getByRole("button",{name:"Ver factura R2",exact:true}).click();
    await history.getByRole("alert").getByText("Este recibo no tiene los datos históricos suficientes para mostrar la factura.",{exact:true}).waitFor();
    assert(!(await history.innerText()).includes("NaN"));
    await history.getByRole("button",{name:"Volver al historial",exact:true}).click();
    await history.getByRole("button",{name:"Más antiguos",exact:true}).click();
    assert.equal(await history.locator(".ar-history-record").count(),3);
    await history.getByText("Reverso / devolución",{exact:true}).waitFor();
    await history.getByText("Ajuste por descuento",{exact:true}).waitFor();
    await history.getByRole("button",{name:"Más antiguos",exact:true}).click();
    assert.equal(await history.locator(".ar-history-record").count(),1);
    await history.getByText("Alquiler provisional",{exact:true}).waitFor();
    assert.match(await history.innerText(),/B06/);
    await history.getByRole("button",{name:"Ver factura R6",exact:true}).click();
    await history.getByText("AUTO PROVISIONAL/ALQUILER DE AUTO",{exact:true}).waitFor();
    assert.match(await history.innerText(),/B06/);
    await history.getByRole("button",{name:"Volver al historial",exact:true}).click();
    assert.equal(await history.getByText("7–7 de 7 registros",{exact:true}).count(),1);
    await history.getByLabel("Desde",{exact:true}).fill("2026-12-06");
    await history.getByText("1–2 de 2 registros",{exact:true}).waitFor();
    await history.getByLabel("Hasta",{exact:true}).fill("2026-12-05");
    await history.getByRole("alert").waitFor();
    await history.getByRole("button",{name:"Volver a gestión",exact:true}).click();
    assert.equal(await page.getByRole("textbox",{name:"Notas de A04",exact:true}).inputValue(),"Conservar esta nota.");
    console.log("PASS "+width+"px: Ver factura muestra el recibo histórico, su fecha e importes guardados; volver conserva página, datos incompletos no inventan factura y alquiler usa su comprobante.");
  }

  await page.goto("http://127.0.0.1:5174/history-review"); await page.locator(".ar-essential-unit").waitFor(); await setup();
  const clear = page.getByRole("button",{name:"Limpiar gestión",exact:true}); await clear.click();
  const confirmation = page.getByRole("dialog",{name:"Limpiar gestión",exact:true}); await confirmation.waitFor();
  assert(await confirmation.getByRole("button",{name:"Limpiar gestion",exact:true}).isDisabled());
  await confirmation.getByRole("textbox").fill("LIMPIAR GESTION");
  assert(await confirmation.getByRole("button",{name:"Limpiar gestion",exact:true}).isEnabled());
  await confirmation.getByRole("button",{name:"Cancelar",exact:true}).click();
  assert.equal(await page.getByRole("textbox",{name:"Notas de A04",exact:true}).inputValue(),"Conservar esta nota.");
  await page.getByRole("button",{name:"Ambar · A, C",exact:true}).click(); await page.waitForFunction(()=>!document.querySelector('.ar-clear-management')?.disabled); assert(await clear.isEnabled());
  await page.evaluate(()=>window.fixture.setActor({isAdmin:false,currentUserId:"c7aa8241-3de1-44e0-a2f7-533e672d3f19",currentUserEmail:"ambary@auth.rentautos.local"}));
  await page.getByText("Ambar · A, C",{exact:true}).waitFor();assert.equal(await clear.count(),1);
  await clear.click();assert((await confirmation.innerText()).includes('Ambar · A, C'));assert((await confirmation.innerText()).includes('Las demás carteras no se modificarán.'));await confirmation.getByRole('button',{name:'Cancelar',exact:true}).click();
  console.log("PASS Limpiar gestión por cartera para ADMIN y cobrador: confirmación específica, cancelar conserva datos y no permite limpieza general al cobrador.");

  await setup("owner-a"); await page.getByRole("button",{name:"Todos",exact:true}).click(); await page.getByRole("button",{name:"Historial de pagos",exact:true}).click();
  await page.waitForFunction(()=>window.historyRequests.length===1);
  const request=await page.evaluate(()=>({name:window.historyRequests[0].name,args:window.historyRequests[0].args}));
  assert.deepEqual(request,{name:"read_payment_history_page",args:{p_user_id:"owner-a",p_today:"2026-12-07",p_filters:{clientId:"history-a",dateFrom:"",dateTo:"",sort:"date",direction:"desc"},p_offset:0,p_limit:3}});
  await page.evaluate(()=>window.historyRequests[0].resolve({data:null,error:{message:"Timeout"}}));
  await history.getByRole("alert").waitFor(); assert.equal(await history.getByText("0 registros",{exact:true}).count(),0);
  await history.getByRole("button",{name:"Reintentar",exact:true}).click(); await page.waitForFunction(()=>window.historyRequests.length===2);
  await page.evaluate(()=>window.historyRequests[1].resolve({data:{payments:[{id:"cloud-old",receiptNumber:"OLD",clientId:"history-a",clientUnit:"A04",dateApplied:"2023-01-01",amountReceived:33,appliedToRent:33,paymentMethod:"Efectivo"}],total:1},error:null}));
  await history.getByRole("article",{name:"Recibo OLD",exact:true}).waitFor();
  assert(!(await history.innerText()).includes("R0"));
  await history.getByRole("button",{name:"Actualizar",exact:true}).click(); await page.waitForFunction(()=>window.historyRequests.length===3);
  await page.getByRole("navigation",{name:"Navegación de unidades",exact:true}).getByRole("button",{name:"Siguiente",exact:true}).click();
  assert.equal(await page.locator(".ar-essential-unit").innerText(),"B01");
  assert(await page.evaluate(()=>window.historyRequests[2].signal.aborted));
  await page.evaluate(()=>window.historyRequests[2].resolve({data:{payments:[{id:"stale",clientId:"history-a",amountReceived:9999}],total:1},error:null}));
  assert.equal(await page.getByRole("region",{name:"Historial de pagos de A04",exact:true}).count(),0);
  assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
  console.log("PASS consulta completa independiente de la caché reciente, error visible sin falso vacío, reintento y cancelación al cambiar de unidad; sin peticiones externas.");
} finally { await browser.close(); }
