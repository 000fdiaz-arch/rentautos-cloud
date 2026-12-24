import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
const contents=`import * as api from './src/pages/receivablesV21/dailyContactCopy';window.api=api;window.sourceWrites=[];
window.sourceChecks=[{userId:'owner',clientId:'T06',contactDate:'2026-12-09',shift:'morning',result:'contacted',updatedAt:'2026-12-09T17:00:00Z'}];`;
const built=await build({stdin:{contents,resolveDir:process.cwd()},bundle:true,write:false,format:'iife',define:{'import.meta.env':'{"DEV":false,"PROD":true}'},plugins:[{name:'source-fixture',setup(b){
 b.onResolve({filter:/cloudData$/},()=>({path:'source',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
 export async function loadCloudDailyContactAttempts(owner,date){return window.sourceChecks.filter(r=>r.userId===owner&&r.contactDate===date)}
 export async function loadCloudStreetManagement(){throw Error('Production must not import a test copy')}
 export async function saveCloudDailyContactAttempt(owner,clientId,date,shift,result){if(window.failSave)throw Error('Save failed');const row={userId:owner,clientId,contactDate:date,shift,result,updatedAt:'2026-12-09T18:00:00Z'};window.sourceWrites.push(row);window.sourceChecks=[...window.sourceChecks.filter(r=>r.clientId!==clientId||r.shift!==shift),row];return row}
 export async function clearCloudDailyContactAttempts(){throw Error('Global clear must use the page atomic RPC')}
 export function cloudDailyContactAttemptFromRow(){throw Error('Production must not parse a test copy')}
 `}));
}}]});
const browser=await chromium.launch();
try{
 const page=await browser.newPage();const external=[];await page.route('**/*',r=>{if(new URL(r.request().url()).pathname==='/production-contacts')return r.fulfill({contentType:'text/html',body:'<script>'+built.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>'});external.push(r.request().url());return r.abort()});
 await page.goto('http://127.0.0.1:5174/production-contacts');
 const key='rentautos.cxc-v21.contact-copy.v1:owner:2026-12-09';
 await page.evaluate(key=>localStorage.setItem(key,'deliberately-invalid-test-copy'),key);
 assert.equal(await page.evaluate(()=>window.api.isLocalContactCopy()),false);
 let rows=await page.evaluate(()=>window.api.loadDailyContactAttempts('owner','2026-12-09',true));
 assert.deepEqual(rows.map(r=>r.clientId),['T06']);
 await page.evaluate(()=>window.api.saveDailyContactAttempt('owner','T11','2026-12-09','morning','contacted'));
 rows=await page.evaluate(()=>window.api.loadDailyContactAttempts('owner','2026-12-09'));
 assert.deepEqual(rows.map(r=>r.clientId),['T06','T11']);assert.equal(await page.evaluate(()=>window.sourceWrites.length),1);
 await page.evaluate(()=>{window.failSave=true});
 assert.match(await page.evaluate(async()=>{try{await window.api.saveDailyContactAttempt('owner','T11','2026-12-09','afternoon','contacted')}catch(e){return e.message}}),/Save failed/);
 assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),'deliberately-invalid-test-copy');assert.equal(await page.evaluate(()=>window.sourceWrites.length),1);
 assert.deepEqual(external,[]);
 console.log('PASS bundle producción en localhost: ignora la copia de prueba incluso inválida, consulta y guarda únicamente el origen, fallos no se guardan localmente ni se disfrazan de éxito; backend aislado.');
}finally{await browser.close()}
