import assert from 'node:assert/strict';import fs from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',people=['33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555'];
const sessions=['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc'];
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),${people.map(id=>`('${id}')`).join(',')};
 create function auth.jwt()returns jsonb language sql stable as $$select '{"email":"editor@example.test"}'::jsonb$$;
 create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;grant usage on schema auth to authenticated;
 create type public.app_role as enum('admin','operador','buscador');create function public.current_user_role()returns public.app_role language sql stable as $$select current_setting('test.role')::public.app_role$$;
 create function public.has_role(r public.app_role)returns boolean language sql stable as $$select r::text=current_setting('test.role')$$;
 create function public.can_edit_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and s='receivables' and auth.uid()is not null and current_setting('test.edit')='true'$$;
 create function public.can_view_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and s='receivables' and auth.uid()is not null$$;
 create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb,revision int);
 create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
 create table public.fleet_units_cloud(user_id uuid,unit_id text,retired_at timestamptz);
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb);
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.daily_contact_attempts_cloud(user_id uuid,client_id text,contact_date date,shift text,result text,updated_at timestamptz default now(),primary key(user_id,client_id,contact_date,shift));
 grant select,insert,update,delete on public.street_management_items_cloud,public.daily_contact_attempts_cloud to authenticated;
 create publication supabase_realtime;set test.actor='${people[0]}';set test.role='operador';set test.edit='true';set test.clock='2026-12-20T15:00:00Z';
 create function public.test_clock()returns timestamptz language sql volatile as $$select current_setting('test.clock')::timestamptz$$;`);
 await db.query('insert into public.receivables_portfolios_cloud values($1,$2,1)',[owner,{version:1,collectors:people.map((id,i)=>({id:['jose','ambar','yomira'][i],name:['José','Ambar','Yomira'][i],userId:id,groups:[['B','D'],['A','T'],['C','E']][i]}))}]);
 for(const unit of ['A01','B01','C01','D01','E01','T01'])await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,unit,{unitId:unit}]);
 await db.query("insert into public.clients_cloud values($1,'alias','{\"unitId\":\"A-01\"}'),($1,'provisional','{\"unitId\":\"ZZ99\",\"activeProvisionalRental\":{\"unitId\":\"A01\"}}')",[owner]);
 await db.query("insert into public.fleet_units_cloud values($1,'A01',null)",[owner]);
 for(const file of ['20261209000300_cxc_v21_atomic_clear.sql','20261210000400_cxc_v21_clear_own_portfolio.sql','20261218000100_cxc_navigation_cloud.sql','20261218000300_cxc_navigation_completion_and_manual_reset.sql','20261218000400_cxc_management_activity_guard.sql','20261219000100_cxc_sunday_access.sql','20261219000200_cxc_sunday_unit_reservations.sql','20261219000300_cxc_sunday_available_advance.sql','20261225000100_cxc_full_portfolio_access.sql']){
  let source=fs.readFileSync('supabase/migrations/'+file,'utf8');if(file.startsWith('20261219')||file.startsWith('20261225'))source=source.replaceAll('clock_timestamp()','public.test_clock()');await db.exec(source);
 }
 await db.exec(fs.readFileSync('supabase/migrations/20261225000100_cxc_full_portfolio_access.sql','utf8').replaceAll('clock_timestamp()','public.test_clock()'));
 const actor=async(index,edit=true,role='operador')=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false),set_config('test.edit',$2,false),set_config('test.role',$3,false)",[people[index],String(edit),role]);await db.exec('set role authenticated');};
 const clock=stamp=>db.query("select set_config('test.clock',$1,false)",[stamp]);
 const reserve=(index,client,action='claim',token=null,session=sessions[index])=>db.query('select public.update_cxc_sunday_unit_reservation($1,$2,$3,$4,$5,$6) result',[owner,session,'all',client,action,token]).then(r=>r.rows[0].result);
 const read=()=>db.query('select public.read_cxc_sunday_unit_reservations($1) result',[owner]).then(r=>r.rows[0].result.reservations);
 const activity=async i=>{const gen=(await db.query("select public.cxc_v21_management_activity($1,$2,'all',false,null) result",[owner,sessions[i]])).rows[0].result.generation;await db.query("select public.cxc_v21_management_activity($1,$2,'all',true,$3)",[owner,sessions[i],gen]);return gen;};
 const write=(index,gen,client,token,expected=null,data={status:'contacted'})=>db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,$4)",[owner,sessions[index],gen,[{id:client,reservationId:token,expected,data}]]);
 await actor(0);const first=await reserve(0,'A01');assert.equal(first.granted,true);assert.equal(first.reservation.collector_name,'José');
 const generation=await activity(0);await write(0,generation,'A01',first.reservation.lease_id);
 await assert.rejects(write(0,generation,'B01',first.reservation.lease_id),/Reserva el auto/);
 await assert.rejects(write(0,generation,'A01',null,{status:'contacted'}),/Reserva el auto/);
 for(const i of [1,2]){
  await actor(i);const blocked=await reserve(i,'A01');assert.equal(blocked.granted,false);assert.equal(blocked.reservation.collector_name,'José');
  for(const alias of ['alias','provisional','fleet-a01'])assert.equal((await reserve(i,alias)).granted,false,'Physical unit aliases cannot obtain a second lease');
  const gen=await activity(i);await assert.rejects(write(i,gen,'A01',first.reservation.lease_id,{status:'contacted'}),/Reserva el auto/);
  const different=await reserve(i,i===1?'B01':'C01');assert.equal(different.granted,true,'Other collectors can work different vehicles at the same time');
  await reserve(i,i===1?'B01':'C01','release',different.reservation.lease_id);
  await reserve(i,'A01','release',first.reservation.lease_id);assert.equal((await read())[0].lease_id,first.reservation.lease_id,'Other collectors cannot release it');
 }
 await actor(0);assert.equal((await reserve(0,'A01','renew',first.reservation.lease_id)).granted,true);
 assert.equal((await reserve(0,'A01','claim',null,'dddddddd-dddd-4ddd-8ddd-dddddddddddd')).granted,false,'Another device of the same collector is exclusive too');
 await db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,'A01','2026-12-20','morning','contacted',$4)",[owner,sessions[0],generation,first.reservation.lease_id]);
 await assert.rejects(db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,'A01','2026-12-20','afternoon','contacted')",[owner,sessions[0],generation]),/Reserva el auto/,'Old clients cannot bypass a Sunday reservation');
 await reserve(0,'A01','release',first.reservation.lease_id);assert.equal((await reserve(0,'A01','renew',first.reservation.lease_id)).granted,false,'A delayed heartbeat cannot recreate a released lease');
 await actor(1);const second=await reserve(1,'A01');assert.equal(second.granted,true);assert.notEqual(second.reservation.lease_id,first.reservation.lease_id);
 await actor(0);await assert.rejects(write(0,generation,'A01',first.reservation.lease_id,{status:'contacted'}),/Reserva el auto/);
 await clock('2026-12-20T15:05:01Z');await actor(2);const third=await reserve(2,'A01');assert.equal(third.granted,true,'An expired disconnected holder can be replaced');
 await actor(1);assert.equal((await reserve(1,'A01','renew',second.reservation.lease_id)).granted,false);
 await actor(2);await reserve(2,'A01','release',third.reservation.lease_id);
 for(let i=0;i<3;i++){
  await actor(i);const gen=await activity(i);
  for(const client of ['A01','B01','C01','D01','E01','T01']){
   const lease=await reserve(i,client);assert.equal(lease.granted,true);
   const previous=(await db.query('select data from public.street_management_items_cloud where user_id=$1 and client_id=$2',[owner,client])).rows[0]?.data??null;
   await write(i,gen,client,lease.reservation.lease_id,previous,{status:'contacted',supportNote:'Collector '+i});
   await reserve(i,client,'release',lease.reservation.lease_id);
  }
 }
 const advance=(index,client,token,candidates)=>db.query('select public.advance_cxc_sunday_unit_reservation($1,$2,$3,$4,$5,$6) result',[owner,sessions[index],'all',client,token,candidates]).then(r=>r.rows[0].result);
 const initial=[];
 for(let i=0;i<3;i++){await actor(i);initial[i]=(await reserve(i,['A01','B01','C01'][i])).reservation;}
 await actor(0);const moved=await advance(0,'A01',initial[0].lease_id,['B01','C01','D01','E01','T01']);
 assert.equal(moved.status,'moved');assert.equal(moved.reservation.client_id,'D01','Skip both occupied successors');
 assert.equal((await read()).some(row=>row.unit_key==='A01'),false,'Completed vehicle is released');
 const retry=await advance(0,'A01',initial[0].lease_id,['B01','C01','D01','E01','T01']);assert.equal(retry.reservation.lease_id,moved.reservation.lease_id,'A lost response retry returns the same reserved successor');
 await assert.rejects(advance(0,'A01',initial[0].lease_id,['B01','E01']),/ya está trabajando otro/);
 await assert.rejects(advance(0,'D01',moved.reservation.lease_id,['missing']),/No se pudo identificar/);
 assert.equal((await read()).find(row=>row.actor_id===people[0]).lease_id,moved.reservation.lease_id,'Any failed handoff rolls back the previous release');
 await actor(1);const next1=await advance(1,'B01',initial[1].lease_id,['C01','D01','E01']);assert.equal(next1.reservation.client_id,'E01');
 await actor(2);const next2=await advance(2,'C01',initial[2].lease_id,['D01','E01','T01']);assert.equal(next2.reservation.client_id,'T01');
 assert.equal(new Set((await read()).map(row=>row.unit_key)).size,3,'All three collectors advance to distinct vehicles');
 await actor(0);const none=await advance(0,'D01',moved.reservation.lease_id,['E01','T01']);assert.equal(none.status,'none');assert.equal(none.reservation,null);assert.equal((await read()).length,2);
 assert.equal((await advance(0,'D01',moved.reservation.lease_id,['E01','T01'])).status,'none','Exhausted retry cannot seize occupied vehicles');
 await actor(1);await reserve(1,'E01','release',next1.reservation.lease_id);
 await actor(0);assert.equal((await advance(0,'D01',moved.reservation.lease_id,['E01','T01'])).reservation.client_id,'E01','Explicit retry takes a newly available successor');
 await actor(2);assert.equal((await advance(2,'T01',next2.reservation.lease_id,[])).status,'none','Last unit releases without wrapping to the first');

 // Every weekday, including Panama's Sunday/Monday boundary, permits an unassigned editor.
 await db.exec('reset role');
 await db.query("delete from public.receivables_portfolios_cloud where user_id=$1",[owner]);
 await db.query('delete from public.cxc_sunday_unit_reservations');
 for(const stamp of ['2026-12-20T04:59:59Z','2026-12-21T04:59:59Z','2026-12-21T05:00:00Z','2026-12-22T15:00:00Z','2026-12-23T15:00:00Z','2026-12-24T15:00:00Z','2026-12-25T15:00:00Z','2026-12-26T15:00:00Z']){
  await clock(stamp);await actor(0);
  const lease=await reserve(0,'A01');assert.equal(lease.granted,true);assert.equal(lease.reservation.collector_name,'editor@example.test');
  assert.equal((await db.query('select public.can_review_cxc_v21_route($1,$2) allowed',[owner,'A01'])).rows[0].allowed,true);
  const gen=await activity(0);
  const previous=(await db.query('select data from public.street_management_items_cloud where user_id=$1 and client_id=$2',[owner,'A01'])).rows[0].data;
  await write(0,gen,'A01',lease.reservation.lease_id,previous,{status:'contacted',supportNote:stamp});
  await db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,'A01','2026-12-25','morning','contacted',$4)",[owner,sessions[0],gen,lease.reservation.lease_id]);
  await actor(1);assert.equal((await reserve(1,'A01')).granted,false,'Assigned/other views cannot bypass an active lease');
  await actor(0);const next=await advance(0,'A01',lease.reservation.lease_id,['B01']);assert.equal(next.status,'moved');
  await reserve(0,'B01','release',next.reservation.lease_id);
 }
 await actor(0,false);await assert.rejects(reserve(0,'A01'),/No tienes permiso/);await assert.rejects(activity(0),/No puedes gestionar/);
 assert.equal((await db.query('select public.can_review_cxc_v21_route($1,$2) allowed',[owner,'A01'])).rows[0].allowed,false);
 await actor(0,true,'buscador');const byPermission=await reserve(0,'A01');assert.equal(byPermission.granted,true,'Explicit edit permission controls access regardless of role');await reserve(0,'A01','release',byPermission.reservation.lease_id);
 await actor(0);await assert.rejects(db.query("select public.update_cxc_sunday_unit_reservation($1,$2,'all','A01','claim',null)",['99999999-9999-4999-8999-999999999999',sessions[0]]),/No tienes permiso/);
 await actor(0);await assert.rejects(db.query('delete from public.cxc_sunday_unit_reservations'),/permission denied/);
 await db.exec('set role anon');await assert.rejects(read(),/permission denied/);
 await assert.rejects(advance(2,'T01',next2.reservation.lease_id,[]),/permission denied/);
 console.log('PASS full portfolio SQL: all days, unassigned editors, edit permission independent of role, readonly and foreign-owner denial, reservations, protected contacts and management, exclusive units, atomic advance, expiry and migration reapplication.');
}catch(error){console.error({message:error.message,code:error.code,where:error.where});process.exitCode=1;}finally{await db.close();}
