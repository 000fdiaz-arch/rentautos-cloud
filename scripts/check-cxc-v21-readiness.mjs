// Read-only preflight. Never invokes a write RPC or applies a migration.
import fs from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { loadDotEnv } from "./migration-common.mjs";
const values={...loadDotEnv('.env'),...loadDotEnv('.env.local'),...process.env};
const arg=name=>{const index=process.argv.indexOf(name);return index<0?undefined:process.argv[index+1]};
const owner=arg('--owner');
if(!owner||!/^[0-9a-f-]{36}$/i.test(owner))throw new Error('Indica --owner con el propietario que se va a comprobar.');
const key=values.SUPABASE_SERVICE_ROLE_KEY;
if(!key||!values.VITE_SUPABASE_URL)throw new Error('Falta la conexión de lectura para la comprobación. No se imprimen credenciales.');
const client=createClient(values.VITE_SUPABASE_URL,key,{auth:{persistSession:false,autoRefreshToken:false}});
const checks=[];
for(const table of ['receivables_portfolios_cloud','daily_contact_attempts_cloud','street_management_items_cloud','other_charges_retention_cloud','cxc_v21_route_payment_decisions']){
 // HEAD responses can hide a missing relation's error body in PostgREST clients.
 // Read at most one identifier and validate the HTTP status as well.
 const {error,status}=await client.from(table).select('user_id').eq('user_id',owner).limit(1);
 checks.push({check:table,ready:!error&&status>=200&&status<300,code:error?.code});
}
// Inspect RPC existence without calling the status/clear functions.
try{
 const response=await fetch(values.VITE_SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/',{headers:{apikey:key,Authorization:'Bearer '+key,Accept:'application/openapi+json'},signal:AbortSignal.timeout(20_000)});
 if(!response.ok)throw new Error('Schema unavailable');
 const schema=await response.json();
 for(const rpc of ['read_payment_history_page','set_fleet_unit_status','clear_cxc_v21_management','read_cxc_v21_route_payment_reviews','resolve_cxc_v21_route_payment_review'])checks.push({check:rpc,ready:!!schema.paths?.['/rpc/'+rpc]});
}catch{checks.push({check:'comprobación de funciones sin ejecutarlas',ready:false});}
const tableReady=checks.find(c=>c.check==='receivables_portfolios_cloud')?.ready;
if(tableReady){
 const {data,error}=await client.from('receivables_portfolios_cloud').select('data,revision').eq('user_id',owner).maybeSingle();
 checks.push({check:'distribución compartida guardada',ready:!error&&!!data&&data.revision>0});
 if(data?.data?.collectors){
  const {data:profiles,error:profileError}=await client.from('user_profiles').select('id,data_owner_user_id,is_active,role,permissions').eq('data_owner_user_id',owner);
  for(const collector of data.data.collectors.filter(c=>c.groups?.length)){
   const profile=profiles?.find(p=>p.id===collector.userId);
   const view=profile?.permissions?.receivables?.view??profile?.role==='operador';
   const edit=profile?.permissions?.receivables?.edit??profile?.role==='operador';
   checks.push({check:'cuenta vinculada de '+collector.name,ready:!profileError&&!!profile?.is_active&&profile.role!=='admin'&&view&&edit});
  }
 }
}
await fs.mkdir('artifacts',{recursive:true});
const report={checkedAt:new Date().toISOString(),readOnly:true,ready:checks.every(c=>c.ready),checks};
await fs.writeFile('artifacts/cxc-v21-cloud-readiness.json',JSON.stringify(report,null,2));
for(const check of checks)console.log(`${check.ready?'OK':'PENDIENTE'} ${check.check}${check.code?' ('+check.code+')':''}`);
console.log('Solo lectura. Informe: artifacts/cxc-v21-cloud-readiness.json');
if(!report.ready)process.exitCode=2;
