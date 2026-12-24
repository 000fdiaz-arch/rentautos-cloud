import assert from 'node:assert/strict';
import fs from 'node:fs';

const origin=process.env.HISTORY_PRODUCTION_URL??'https://rentautos-cloud.vercel.app';
const htmlResponse=await fetch(origin,{cache:'no-store'});
assert.equal(htmlResponse.status,200);
const html=await htmlResponse.text();
const entry=html.match(/src="([^"]+\.js)"/)?.[1];assert.ok(entry,'Published app entry must exist');
const entryResponse=await fetch(new URL(entry,origin));assert.equal(entryResponse.status,200);
const code=await entryResponse.text();
const paymentsAsset=code.match(/PaymentsPage-[\w-]+\.js/)?.[0];assert.ok(paymentsAsset);
assert.ok(code.includes('jysswspexennlyvqenvn.supabase.co'),'Published app must use the verified database');
const paymentResponse=await fetch(new URL('/assets/'+paymentsAsset,origin));assert.equal(paymentResponse.status,200);
const paymentCode=await paymentResponse.text();
for(const marker of ['read_payment_history_page','read_payment_history_summary','Cargando historial de pagos...','Cargar historial para los totales']){
  assert.ok(paymentCode.includes(marker),`Published history feature missing: ${marker}`);
}
const routes=[];
for(const route of ['/pagos','/cuentas-por-cobrar-2']){
  const response=await fetch(new URL(route,origin),{cache:'no-store'});
  assert.equal(response.status,200);assert.ok((await response.text()).includes(entry));routes.push({route,status:response.status});
}
const result={passed:true,origin,publicAccess:true,entry,paymentsAsset,newHistoryPublished:true,routes};
fs.mkdirSync('tmp/payment-history-release',{recursive:true});fs.writeFileSync('tmp/payment-history-release/deployment-verification.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
