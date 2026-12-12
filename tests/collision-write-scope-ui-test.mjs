import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const url=process.env.RENTAUTOS_TEST_URL||'http://127.0.0.1:5279';
const stamp='2026-12-01T12:00:00Z';
let trial={id:'case',clientId:'client',clientName:'Cliente de prueba',unit:'T22',driver:'Cliente de prueba',plate:'AB1234',incidentDate:'2026-12-01',trialDate:'2026-12-30',vehicleDamage:'Puerta',ticketStub:'COL-22',ticketStubPhoto:{path:'stub',name:'stub.png',mimeType:'image/png',createdAt:stamp},placeTime:'09:00',court:'Juzgado de tránsito',vehicleInspectedAt:stamp,status:'PENDIENTE',expenseInvoice:null,judicialOutcomeEvidence:null,insuranceClaim:null,trialDateHistory:[],judicialFollowUps:[],createdAt:stamp,updatedAt:stamp};
const writes=[],errors=[];let rejectSave=false;
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1100}});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/rest/v1/**',async route=>{
  const req=route.request(),p=new URL(req.url()).pathname;
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push(p);
  if(p.endsWith('/rpc/save_collision_case_client_effect')){
   const args=req.postDataJSON();assert.equal(args.p_action,'set_balance');assert.equal(args.p_client_id,'client');assert.equal(args.p_expected_updated_at,trial.updatedAt);
   if(rejectSave)return route.fulfill({status:400,json:{code:'40001',message:'Cliente desactualizado'}});
   trial={...args.p_next_case,updatedAt:new Date().toISOString()};
   const client={...args.p_expected_client,otherCharges:[args.p_expected_client.otherCharges[0],{id:'collision-expense-case',label:'SALDO DE COLISIÓN - T22',amount:trial.expenseInvoice.amount,createdAt:trial.expenseInvoice.createdAt}]};
   return route.fulfill({json:{client,case:trial}});
  }
  if(p.endsWith('/collision_cases_cloud'))return route.fulfill({json:[{id:trial.id,data:trial}]});
  return route.fulfill({json:[]});
 });
 await page.goto(url+'/tests/fixtures/collision-write-scope.html');
 await page.getByLabel('Monto obligatorio',{exact:false}).fill('100');
 await page.getByLabel('Descripción del daño o reparación (obligatoria)',{exact:true}).fill('Reparación autorizada');
 await page.getByRole('button',{name:'Registrar saldo de colisión',exact:true}).click();
 await page.getByRole('button',{name:'Editar saldo y factura',exact:true}).waitFor();
 assert.equal(await page.getByLabel('Cargo sincronizado').innerText(),'130');
 await page.getByRole('button',{name:'Editar saldo y factura',exact:true}).click();
 await page.getByLabel('Monto total',{exact:true}).fill('120');
 await page.getByLabel('Motivo de la corrección',{exact:false}).fill('Monto corregido');
 rejectSave=true;await page.getByRole('button',{name:'Guardar corrección',exact:true}).click();
 await page.getByRole('button',{name:'Guardar corrección',exact:true}).waitFor({state:'visible'});
 assert.equal(await page.getByLabel('Cargo sincronizado').innerText(),'130');
 rejectSave=false;await page.getByRole('button',{name:'Guardar corrección',exact:true}).click();
 await page.getByRole('button',{name:'Editar saldo y factura',exact:true}).waitFor();
 assert.equal(await page.getByLabel('Cargo sincronizado').innerText(),'150');
 assert.equal(writes.length,3);assert.ok(writes.every(p=>p.endsWith('/rpc/save_collision_case_client_effect')));assert.deepEqual(errors,[]);
 console.log('OK UI: crear y corregir saldo mediante RPC de Incidentes; respuesta del servidor sincronizada; fallo sin guardar ni revertir por separado.');
}finally{await browser.close();}
