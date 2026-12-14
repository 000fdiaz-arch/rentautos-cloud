const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5282';

(async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const results=[];
    for(const [name,base] of [['optimized',url],...(process.env.FLEET_BASELINE_URL ? [['baseline',process.env.FLEET_BASELINE_URL]] : [])]) {
      const page=await browser.newPage(),errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/rest/v1/**',route=>route.fulfill({json:[]}));
      await page.goto(base+'/tests/fixtures/fleet-workspace.html');
      const runs=await page.evaluate(async()=>{
        const {analyzeFleetVehicleDocuments}=await import('/src/pages/controlUnits/fleetVehicleDocumentOcr.ts');
        const canvas=document.createElement('canvas');canvas.width=2200;canvas.height=3000;
        const context=canvas.getContext('2d');context.fillStyle='white';context.fillRect(0,0,2200,3000);
        context.fillStyle='black';context.font='44px Arial';
        ['REGISTRO UNICO DE PROPIEDAD VEHICULAR','MARCA: TOYOTA','MODELO: RUSH','ANO: 2023','PLACA: AB1234','NUMERO DE MOTOR: ENGINE12345','NUMERO DE CHASIS: ABC0DE29FG0123456','COLOR: GRIS','TRANSMISION: AUTOMATICA']
          .forEach((line,index)=>context.fillText(line,180,230+index*135));
        const file=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'registro.png',{type:'image/png'});
        const results=[];
        for(let run=0;run<4;run++) {
          const start=performance.now();let report;
          const data=await analyzeFleetVehicleDocuments([file],undefined,undefined,{vision:false,onReport:value=>report=value});
          results.push({milliseconds:Math.round(performance.now()-start),data,issues:report?.issues.map(issue=>issue.field)});
        }
        return results;
      });
      assert.deepEqual(errors,[]);
      for(const run of runs) {
        assert.equal(run.data.plate,'AB1234');assert.equal(run.data.engine_serial,'ENGINE12345');
        assert.equal(run.data.chassis_serial,'ABC0DE29FG0123456');assert.equal(run.data.transmission,'Automático');
        assert.deepEqual(run.data,runs[0].data);
      }
      const median=[...runs.slice(1).map(run=>run.milliseconds)].sort((a,b)=>a-b)[1];
      results.push({name,warmMedianMs:median,runs});
      await page.close();
    }
    if(results.length===2) assert.deepEqual(results[0].runs[0].data,results[1].runs[0].data,'Optimization must keep every extracted field.');
    fs.mkdirSync('artifacts',{recursive:true});
    fs.writeFileSync(`artifacts/fleet-reading-image-${results.length===2?'benchmark':'smoke'}.json`,JSON.stringify(results,null,2));
    console.log('PASS real image OCR: original 2200×3000 resolution, stable plate/engine/chassis/transmission and identical repeated readings. '+results.map(result=>result.name+' warm median '+result.warmMedianMs+' ms').join('; '));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
