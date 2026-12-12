import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111',nayla='22222222-2222-4222-8222-222222222222',viewer='33333333-3333-4333-8333-333333333333',foreign='44444444-4444-4444-8444-444444444444',inactive='55555555-5555-4555-8555-555555555555',payEditor='66666666-6666-4666-8666-666666666666';
const original={id:'client',name:'Cliente',unitId:'T22',rentAmount:25,balance:50,advanceBalance:0,installmentsPaid:2,installmentsRemaining:98,otherCharges:[{id:'unrelated',label:'Mantenimiento',amount:30}],savings:7};
const originalCase={id:'case',unit:'T22',driver:'Cliente',clientId:'client',status:'PENDIENTE',vehicleInspectedAt:'2026-12-11',expenseInvoice:null,updatedAt:'v1'};
let checks=0;
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.user_profiles(id uuid primary key,owner uuid,active boolean,clients boolean,payments boolean,incidents boolean);
 insert into public.user_profiles values
 ('${owner}','${owner}',true,true,true,true),('${nayla}','${owner}',true,false,false,true),('${viewer}','${owner}',true,false,false,false),
 ('${foreign}','${foreign}',true,true,true,true),('${inactive}','${owner}',false,true,true,true),('${payEditor}','${owner}',true,false,true,false);
 create function public.can_access_owner_data(o uuid) returns boolean language sql security definer as $$select exists(select 1 from user_profiles where id=auth.uid() and owner=o and active)$$;
 create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql security definer as $$select coalesce((select active and owner=o and case s when 'clients' then clients when 'payments' then payments when 'incidents' then incidents when 'collisions' then incidents else false end from user_profiles where id=auth.uid()),false)$$;
 create table public.clients_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
 create table public.collision_cases_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
 create table public.payments_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
 alter table public.clients_cloud enable row level security;alter table public.collision_cases_cloud enable row level security;
 create policy client_read on clients_cloud for select to authenticated using(public.can_access_owner_data(user_id));
 create policy client_update on clients_cloud for update to authenticated using(public.can_edit_owner_screen(user_id,'clients') or public.can_edit_owner_screen(user_id,'payments'));
 create policy client_insert on clients_cloud for insert to authenticated with check(public.can_edit_owner_screen(user_id,'clients') or public.can_edit_owner_screen(user_id,'payments'));
 create policy client_delete on clients_cloud for delete to authenticated using(public.can_edit_owner_screen(user_id,'clients'));
 create policy clients_cloud_collisions_update on clients_cloud for update to authenticated using(public.can_edit_owner_screen(user_id,'incidents'));
 create policy incident_all on collision_cases_cloud for all to authenticated using(public.can_edit_owner_screen(user_id,'incidents'));
 grant usage on schema public,auth to authenticated,anon;grant select,insert,update,delete on clients_cloud,collision_cases_cloud to authenticated;`);
 await db.query('insert into clients_cloud(user_id,id,data) values($1,$2,$3)',[owner,'client',original]);
 await db.query('insert into collision_cases_cloud(user_id,id,data) values($1,$2,$3)',[owner,'case',originalCase]);
 const migration=fs.readFileSync('supabase/migrations/20261211000200_client_write_scope_and_incident_effects.sql','utf8');
 assert.equal(migration,fs.readFileSync('supabase/150-client-write-scope-and-incident-effects.sql','utf8'));
 await db.exec(migration);await db.exec(migration);
 const actor=(id,role='authenticated')=>db.exec(`reset role;set request.jwt.claim.sub='${id}';set role ${role};`);
 const readClient=async()=>{await db.exec('reset role');return(await db.query('select data from clients_cloud where id=$1',['client'])).rows[0].data;};
 const readCase=async()=>{await db.exec('reset role');return(await db.query('select data from collision_cases_cloud where id=$1',['case'])).rows[0].data;};
 const rpc=(previous,next,client,action='set_balance',target=owner)=>db.query('select public.save_collision_case_client_effect($1,$2,$3,$4,$5,$6,$7) result',[target,'case',previous.updatedAt,next,client.id,client,action]);
 const denied=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
 const sync=(prev,next)=>db.query('select public.sync_client_deltas_guarded($1,$2)',[owner,[{clientId:'client',previousClient:prev,nextClient:next}]]);
 for(const id of[nayla,viewer,inactive,foreign,'']){
  await actor(id);await denied(()=>sync(original,{...original,name:'Hack'}),/permiso para editar Clientes/);
  assert.equal((await db.query('update clients_cloud set data=data||\'{"name":"Hack"}\' where id=\'client\' returning id')).rows.length,0);checks++;
 }
 await actor(nayla);assert.equal((await db.query('select * from clients_cloud')).rows.length,1);checks++;
 await denied(()=>db.query('insert into clients_cloud(user_id,id,data) values($1,$2,$3)',[owner,'new',{}]),/row-level security/);
 assert.equal((await db.query('delete from clients_cloud returning id')).rows.length,0);checks++;
 await db.query('update collision_cases_cloud set data=data||$1 where id=$2',[{vehicleDamage:'Descripción actualizada'},'case']);checks++;
 let prev=await readCase();let current=await readClient();
 const invoice={chargeId:'unrelated',label:'Hack',amount:100,description:'Reparación',evaluatedAt:'2026-12-11',createdAt:'2026-12-11T20:00:00Z',creditedToRentAmount:999,creditedToRentAt:'fake'};
 for(const id of[viewer,inactive,foreign,'']){await actor(id);await denied(()=>rpc(prev,{...prev,expenseInvoice:invoice},current),/permiso para editar Incidentes/);}
 await actor('', 'anon');await denied(()=>rpc(prev,{...prev,expenseInvoice:invoice},current),/permission denied/);
 await actor(nayla);await denied(()=>rpc({...prev,updatedAt:'stale'},{...prev,expenseInvoice:invoice},current),/desactualizado/);
 await denied(()=>rpc(prev,{...prev,expenseInvoice:invoice},{...current,balance:999}),/desactualizado/);
 await denied(()=>rpc(prev,{...prev,expenseInvoice:invoice},current,null),/inválida/);
 const created=(await rpc(prev,{...prev,name:'Ignored identity injection',expenseInvoice:invoice},current)).rows[0].result;checks++;
 assert.equal(created.client.name,original.name);assert.equal(created.client.balance,original.balance);assert.equal(created.client.savings,7);
 assert.deepEqual(created.client.otherCharges[0],original.otherCharges[0]);assert.equal(created.client.otherCharges[1].id,'collision-expense-case');assert.equal(created.client.otherCharges[1].amount,100);assert.equal(created.case.expenseInvoice.creditedToRentAt,null);checks++;
 await db.exec('reset role');
 await db.query('insert into payments_cloud(user_id,id,data) values($1,$2,$3)',[owner,'paid',{clientId:'client',otherChargesApplied:[{id:'collision-expense-case',amount:40}]}]);
 prev=await readCase();current=await readClient();await actor(nayla);
 await denied(()=>rpc(prev,{...prev,expenseInvoice:{...prev.expenseInvoice,amount:20}},current),/Revisa el monto/);
 const edited=(await rpc(prev,{...prev,expenseInvoice:{...prev.expenseInvoice,amount:120}},current)).rows[0].result;checks++;
 assert.equal(edited.client.otherCharges[1].amount,80);assert.deepEqual(edited.client.otherCharges[0],original.otherCharges[0]);checks++;
 prev=await readCase();current=await readClient();await actor(nayla);
 await denied(()=>rpc(prev,{...prev,status:'ABSUELTO',judicialResolutionEvidence:{path:'resolution'}},current,'release_balance'),/absuelto/);
 await db.query('update collision_cases_cloud set data=data||$1 where id=$2',[{status:'ABSUELTO'},'case']);
 prev=await readCase();current=await readClient();await actor(nayla);
 await db.exec(`reset role;create function fail_client_effect_test() returns trigger language plpgsql as $$begin raise exception 'Simulated client write failure';end$$;create trigger fail_client_effect_test before update on clients_cloud for each row execute function fail_client_effect_test();`);
 await actor(nayla);await denied(()=>rpc(prev,{...prev,judicialResolutionEvidence:{path:'resolution'}},current,'release_balance'),/Simulated client write failure/);
 assert.equal((await readCase()).expenseInvoice.creditedToRentAt,null);
 assert.equal((await db.query('select count(*) n from collision_client_credit_releases')).rows[0].n,0);checks++;
 await db.exec('drop trigger fail_client_effect_test on clients_cloud;');await actor(nayla);
 const released=(await rpc(prev,{...prev,expenseInvoice:{...prev.expenseInvoice,amount:999,creditedToRentAmount:999},judicialResolutionEvidence:{path:'resolution'}},current,'release_balance')).rows[0].result;checks++;
 assert.equal(released.case.expenseInvoice.creditedToRentAmount,40);assert.equal(released.client.balance,10);assert.equal(released.client.installmentsPaid,3);assert.equal(released.client.installmentsRemaining,97);assert.equal(released.client.advanceBalance,0);assert.deepEqual(released.client.otherCharges,original.otherCharges);checks++;
 prev=await readCase();current=await readClient();await actor(nayla);await denied(()=>rpc(prev,prev,current,'release_balance'),/ya fue liberado/);
 // Directly changing an incident cannot replay its financial credit.
 await db.query('update collision_cases_cloud set data=jsonb_set(data,\'{expenseInvoice,creditedToRentAt}\',\'null\') where id=$1',['case']);
 prev=await readCase();current=await readClient();await actor(nayla);await denied(()=>rpc(prev,prev,current,'release_balance'),/ya fue liberado/);
 await denied(()=>db.query('delete from collision_client_credit_releases'),/permission denied/);
 await actor(owner);await sync(current,{...current,name:'Editor autorizado'});checks++;
 current=await readClient();await actor(payEditor);await sync(current,{...current,balance:9});checks++;
 assert.equal((await readClient()).name,'Editor autorizado');
 console.log(JSON.stringify({passed:true,checks,readersCannotWriteClients:true,incidentsEditable:true,invoiceCreateEditRelease:true,realPaymentsUsed:true,replayBlocked:true,existingClientAndPaymentEditorsPreserved:true}));
}finally{await db.close();}
