import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

// Actual page, parsing and save queue; all changes stay in fixture memory.
const contents = fs.readFileSync("tests/receivables-v21-contact-filters.mjs", "utf8").match(/const contents = `([\s\S]*?)`;/)[1]
  .replace("routePermissions={actor}", "routePermissions={actor} readOnly={actor.readOnly ?? false}")
  .replace("window.fixture = {", "const [version, setVersion] = useState(0); window.fixture = { remount: () => setVersion(value => value + 1),")
  .replace("ReceivablesV21Page clients=", "ReceivablesV21Page key={version} clients=");
const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "virtual",
  format: "iife", jsx: "automatic", define: { "import.meta.env": "{}" }, loader: { ".png": "dataurl", ".svg": "dataurl" } });
const js = built.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({timezoneId:'America/Panama'});
  page.setDefaultTimeout(8000);
  await page.clock.install({time:new Date('2026-12-02T23:30:00Z')});
  const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).pathname==='/operational-review-test')return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>'});
    external.push(route.request().url());return route.abort();
  });
  const configure=async(status,record={},unitId='A01')=>{
    await page.evaluate(({status,record,unitId})=>{
      window.fixture.setClientRows([{id:'review-client',unitId,name:'Cliente de revisión',rentAmount:100,frequency:'monthly',installmentsAgreed:20,installmentsPaid:10,installmentsRemaining:10,otherCharges:[],balance:0,advanceBalance:0,savings:0,createdAt:'2025-01-01T12:00:00Z',status}]);
      window.fixture.setPayments([]);window.fixture.setManagement({'review-client':{status:'pending',comment:'',updatedAt:'2026-12-02T15:00:00Z',...record}});window.fixture.remount();
    },{status,record,unitId});
    await page.getByRole('button',{name:'Ver todas',exact:true}).click();
  };
  const review=page.getByRole('group',{name:'Revisión de A01',exact:true});
  const gps=page.getByRole('checkbox',{name:'GPS revisado de A01',exact:true});
  const workshop=page.getByRole('checkbox',{name:'Confirmo que el auto A01 está en el taller',exact:true});
  const billing=page.getByRole('checkbox',{name:'Sin grupo de facturación de A01',exact:true});
  const whatsApp=page.getByRole('checkbox',{name:'Saldos revisados en el grupo de WhatsApp de A01',exact:true});
  const progress=(count,total)=>review.getByText(count+'/'+total+' '+(total===1?'verificación':'verificaciones'),{exact:true}).waitFor();
  const saved=patch=>page.waitForFunction(patch=>Object.entries(patch).every(([k,v])=>window.persisted?.['review-client']?.operationalReviewChecks?.[k]===v),patch);
  for(const [width,height]of[[1366,768],[390,844]]){
    await page.setViewportSize({width,height});await page.goto('http://127.0.0.1:5174/operational-review-test');
    for(const status of ['taller','chapisteria','custodia','libre']){
      const total=status==='libre'?3:2;
      await configure(status,{operationalReviewChecks:{unitId:'A01',status,gpsReviewed:true,billingGroupAbsent:status==='libre',updatedAt:'2026-12-02T15:00:00Z'}});
      await progress(total-1,total);
      assert.equal(await workshop.isChecked(),false,'Legacy GPS/billing cannot confirm physical presence: '+status);
      assert.equal(await whatsApp.count(),0);
      assert.equal(await review.getByRole('checkbox').count(),total);
      await page.getByRole('button',{name:'Confirmar auto en el taller',exact:true}).click();assert(await workshop.evaluate(e=>e===document.activeElement));
      await workshop.check();await progress(total,total);await saved({workshopConfirmed:true,status});
      await page.getByRole('region',{name:'Situación de cobro de A01'}).getByText('Revisión completa',{exact:true}).waitFor();
      const snapshot=await page.evaluate(()=>window.persisted['review-client']);
      await configure(status,snapshot);await progress(total,total);assert(await workshop.isChecked());
      await gps.uncheck();await progress(total-1,total);await saved({gpsReviewed:false,workshopConfirmed:true});
      await gps.check();await progress(total,total);await saved({gpsReviewed:true,workshopConfirmed:true});
      await workshop.uncheck();await progress(total-1,total);await saved({workshopConfirmed:false});
      assert.equal(await page.evaluate(()=>window.persisted['review-client'].operationalReviewStatus),undefined);
      if(status==='libre'){
        await billing.uncheck();await progress(1,total);await saved({billingGroupAbsent:false});
        assert(await gps.isChecked());
      }
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await configure('activo',{operationalReviewChecks:{unitId:'A01',status:'activo',gpsReviewed:true,updatedAt:'2026-12-02T15:00:00Z'}});
    await progress(0,1);assert.equal(await gps.count(),0);assert.equal(await workshop.count(),0);assert(await whatsApp.isVisible());
    await whatsApp.check();await progress(1,1);await saved({whatsAppBalancesReviewed:true});
    fs.mkdirSync('artifacts',{recursive:true});await page.screenshot({path:'artifacts/receivables-v21-whatsapp-review-'+width+'.png',fullPage:true});
  }
  await configure('custodia',{operationalReviewChecks:{unitId:'A01',status:'taller',gpsReviewed:true,workshopConfirmed:true,updatedAt:'2026-12-02T15:00:00Z'}});
  await progress(0,2);
  await page.evaluate(()=>window.fixture.setActor(actor=>({...actor,readOnly:true})));
  await page.waitForFunction(()=>document.querySelector('.ar-unit-review input')?.disabled);assert(await gps.isDisabled()&&await workshop.isDisabled());
  await page.evaluate(()=>window.fixture.setActor(actor=>({...actor,readOnly:false})));
  await configure('archivado');
  assert.equal(await page.locator('.ar-essential-unit').count(),0,'Archived vehicles must not enter the receivables review queue');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS WhatsApp replaces active GPS; Taller, Chapistería, Custodia and Libre require GPS and physical workshop confirmation; Libre retains billing check; reload, uncheck, legacy checks, state changes, mobile, read-only and archived exclusion.');
}finally{await browser.close()}
