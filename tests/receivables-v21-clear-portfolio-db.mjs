import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',foreign='99999999-9999-4999-8999-999999999999';
const people=[['ambar','22222222-2222-4222-8222-222222222222',['A','C']],['jose','33333333-3333-4333-8333-333333333333',['B','D']],['yomira','44444444-4444-4444-8444-444444444444',['E','T']]];
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create type public.app_role as enum('admin','operador','buscador');
 create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function public.current_user_role()returns public.app_role language sql stable as $$select coalesce(nullif(current_setting('test.kind',true),''),'operador')::public.app_role$$;
 create function public.has_role(role public.app_role)returns boolean language sql stable as $$select public.current_user_role()=role$$;
 create function public.can_edit_owner_screen(p_owner uuid,screen text)returns boolean language sql stable as $$select p_owner='${owner}'::uuid and auth.uid()is not null and current_setting('test.edit',true)is distinct from 'false' and screen='receivables'$$;
 create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb,revision integer);
 create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
 create table public.fleet_units_cloud(user_id uuid,unit_id text,retired_at timestamptz);
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.daily_contact_attempts_cloud(user_id uuid,client_id text,contact_date date,shift text,result text,primary key(user_id,client_id,contact_date,shift));
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,primary key(user_id,client_id));
 grant select on public.street_management_items_cloud to authenticated;`);
 const config={version:1,collectors:people.map(([id,userId,groups])=>({id,userId,groups}))};await db.query('insert into public.receivables_portfolios_cloud values($1,$2,1)',[owner,config]);
 const date=(await db.query("select timezone('America/Panama',now())::date::text as date")).rows[0].date,old='2000-01-01',stamp=date+'T12:00:00Z';
 const seed=async()=>{
  await db.exec('reset role;truncate public.clients_cloud,public.fleet_units_cloud,public.street_management_items_cloud,public.daily_contact_attempts_cloud,public.active_route_items_cloud');
  for(const unit of ['A01','C01','B01','D01','E01','T01']){
   await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,unit,{unitId:unit}]);
   await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,unit,{status:'contacted',comment:'reset me',updatedAt:stamp,...unit.endsWith('01')&&unit!=='C01'?{supportNote:'Nota '+unit,supportNoteUpdatedAt:old,priorityDebtCap:200,dailyContactAttemptsByDate:{[date]:{morning:{result:'contacted'}},[old]:{morning:{result:'contacted'}}}}:{}}]);
   await db.query('insert into public.daily_contact_attempts_cloud values($1,$2,$3,$4,$5)',[owner,unit,date,'morning','contacted']);
  }
  await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,'provisional',{unitId:'A02',activeProvisionalRental:{unitId:'D02'}}]);
  await db.query('insert into public.fleet_units_cloud values($1,$2,null),($1,$3,null)',[owner,'A90','B90']);
  for(const id of ['provisional','fleet-a90','fleet-b90']){await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,id,{status:'contacted',updatedAt:stamp}]);await db.query('insert into public.daily_contact_attempts_cloud values($1,$2,$3,$4,$5)',[owner,id,date,'morning','contacted']);}
  await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[foreign,'A01',{status:'contacted',updatedAt:stamp}]);
  await db.query('insert into public.daily_contact_attempts_cloud values($1,$2,$3,$4,$5),($6,$2,$7,$4,$5)',[foreign,'A01',date,'morning','contacted',owner,old]);
  await db.query('insert into public.active_route_items_cloud values($1,$2,$3)',[owner,'B01',{unitId:'B01',publishedAt:stamp,releaseAmount:100,comment:'Ruta intacta'}]);
 };
 const expected=async()=>Object.fromEntries((await db.query('select client_id,data from public.street_management_items_cloud where user_id=$1',[owner])).rows.map(r=>[r.client_id,r.data]));
 const snapshot=async()=>({management:(await db.query('select * from public.street_management_items_cloud order by user_id,client_id')).rows,checks:(await db.query('select user_id,client_id,contact_date::text,shift,result from public.daily_contact_attempts_cloud order by user_id,client_id,contact_date')).rows,routes:(await db.query('select * from public.active_route_items_cloud order by user_id,client_id')).rows,clients:(await db.query('select * from public.clients_cloud order by user_id,id')).rows});
 const actor=async(user,kind='operador',edit=true)=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false),set_config('test.kind',$2,false),set_config('test.edit',$3,false)",[user,kind,String(edit)]);await db.exec('set role authenticated');};
 const clear=(scope,exp,revision=1,dateArg=date,ownerArg=owner)=>db.query('select public.clear_cxc_v21_portfolio_management($1,$2,$3,$4,$5)as result',[ownerArg,dateArg,scope,revision,exp]);
 const migration=fs.readFileSync('supabase/migrations/20261210000400_cxc_v21_clear_own_portfolio.sql','utf8');await db.exec(migration);await db.exec(migration);
 for(const [id,userId,groups]of people){
  await seed();const exp=await expected(),before=await snapshot();await actor(userId);
  for(const other of people.filter(p=>p[0]!==id))await assert.rejects(clear(other[0],exp),/cartera asignada/);
  await assert.rejects(clear('all',exp),/cartera asignada/);await assert.rejects(clear(id,exp,0),/distribución cambió/);await assert.rejects(clear(id,exp,1,old),/fecha cambió/);await assert.rejects(clear(id,exp,1,date,foreign),/permiso/);
  await assert.rejects(db.query('select * from public.cxc_v21_portfolio_client_ids($1,$2)',[owner,id]),/permission denied/);
  const primary=groups[0]+'01';await assert.rejects(clear(id,{...exp,[primary]:{...exp[primary],updatedAt:'stale'}}),/cambió en otra sesión/);
  await db.exec('reset role');assert.deepEqual(await snapshot(),before);
  const ownIds=(await db.query('select * from public.cxc_v21_portfolio_client_ids($1,$2)',[owner,id])).rows.map(r=>Object.values(r)[0]);
  assert.equal(ownIds.includes('provisional'),id==='jose');assert.equal(ownIds.includes('fleet-a90'),id==='ambar');
  await actor(userId);const result=(await clear(id,exp)).rows[0].result;assert.equal(result.scope,id);assert.equal(result.revision,1);
  await db.exec('reset role');const after=await snapshot();
  assert.deepEqual(after.routes,before.routes);assert.deepEqual(after.clients,before.clients);
  assert.deepEqual(after.management.filter(r=>r.user_id!==owner||!ownIds.includes(r.client_id)),before.management.filter(r=>r.user_id!==owner||!ownIds.includes(r.client_id)),'Other portfolios must be byte-for-byte unchanged');
  assert.deepEqual(after.checks.filter(r=>r.user_id!==owner||!ownIds.includes(r.client_id)||r.contact_date!==date),before.checks.filter(r=>r.user_id!==owner||!ownIds.includes(r.client_id)||r.contact_date!==date));
  assert.equal(after.checks.filter(r=>r.user_id===owner&&ownIds.includes(r.client_id)&&r.contact_date===date).length,0);
  const row=after.management.find(r=>r.user_id===owner&&r.client_id===primary).data;assert.equal(row.supportNote,'Nota '+primary);assert.equal(row.priorityDebtCap,200);assert(row.dailyContactAttemptsByDate[old]);assert.equal(row.dailyContactAttemptsByDate[date],undefined);assert.equal(row.status,id==='jose'?'pending':'unassigned');
 }
 await seed();let exp=await expected();await actor(people[0][1],'operador',false);await assert.rejects(clear('ambar',exp),/permiso/);
 await actor(people[0][1],'buscador');await assert.rejects(clear('ambar',exp),/permiso/);
 await actor('55555555-5555-4555-8555-555555555555');await assert.rejects(clear('ambar',exp),/cartera asignada/);
 await db.exec('reset role');const before=await snapshot();
 await db.exec("create function fail_clear()returns trigger language plpgsql as $$begin raise exception 'forced failure';end$$;create trigger clear_failure before delete on public.daily_contact_attempts_cloud for each row execute function fail_clear()");
 await actor(people[0][1]);await assert.rejects(clear('ambar',exp),/forced failure/);await db.exec('reset role');assert.deepEqual(await snapshot(),before,'Both state and checks roll back together');await db.exec('drop trigger clear_failure on public.daily_contact_attempts_cloud');
 await db.query("update public.street_management_items_cloud set data=jsonb_set(data,'{updatedAt}','\"another collector\"')where client_id='B01'and user_id=$1",[owner]);
 await actor(people[0][1]);await clear('ambar',exp);await actor(owner,'admin');exp=await expected();await clear('jose',exp);
 await db.exec('reset role');await db.query('update public.receivables_portfolios_cloud set revision=2 where user_id=$1',[owner]);await actor(people[2][1]);await assert.rejects(clear('yomira',await expected()),/distribución cambió/);
 await db.exec('set role anon');await assert.rejects(clear('ambar',{}),/permission denied/);
 console.log('PASS portfolio SQL: Ambar A/C, José B/D, Yomira E/T; other portfolios and owner untouched; canonical/provisional/fleet identities; notes, routes and history preserved; stale data/distribution, forged scope, read-only, unassigned and anonymous denied; atomic rollback.');
}finally{await db.close();}
