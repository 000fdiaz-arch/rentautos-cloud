import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',yomira='22222222-2222-4222-8222-222222222222',jose='33333333-3333-4333-8333-333333333333',ambar='44444444-4444-4444-8444-444444444444';
const phone='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create type public.app_role as enum('admin','operador','buscador');
 create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${yomira}'),('${jose}'),('${ambar}');
 create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function public.has_role(role public.app_role)returns boolean language sql stable as $$select current_setting('test.role',true)=role::text$$;
 create function public.current_user_role()returns public.app_role language sql stable as $$select current_setting('test.role')::public.app_role$$;
 create function public.can_view_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}' and s='receivables' and auth.uid() in ('${owner}','${yomira}','${jose}','${ambar}')$$;
 create function public.can_edit_owner_screen(o uuid,s text)returns boolean language sql stable as $$select public.can_view_owner_screen(o,s) and current_setting('test.edit',true)='true'$$;
 create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb,revision integer);
 create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
 create table public.fleet_units_cloud(user_id uuid,unit_id text,retired_at timestamptz);
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb);
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.daily_contact_attempts_cloud(user_id uuid,client_id text,contact_date date,shift text,result text,updated_at timestamptz default now(),primary key(user_id,client_id,contact_date,shift));
 grant select,insert,update,delete on public.street_management_items_cloud,public.daily_contact_attempts_cloud to authenticated;
 create publication supabase_realtime;set test.actor='${yomira}';set test.role='operador';set test.edit='true';`);
 const config={collectors:[{id:'yomira',name:'Yomira',userId:yomira,groups:['C','E']},{id:'jose',name:'José',userId:jose,groups:['B','D']},{id:'ambar',name:'Ambar',userId:ambar,groups:['A','T']}]};
 await db.query('insert into public.receivables_portfolios_cloud values($1,$2,1)',[owner,config]);
 const apply=file=>db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
 for(const file of['20261209000300_cxc_v21_atomic_clear.sql','20261210000400_cxc_v21_clear_own_portfolio.sql','20261218000100_cxc_navigation_cloud.sql','20261218000300_cxc_navigation_completion_and_manual_reset.sql','20261218000400_cxc_management_activity_guard.sql'])await apply(file);
 await apply('20261230000400_business_conflicts_no_server_retry.sql');
 const guardBefore=(await db.query("select prosrc from pg_proc where oid='public._cxc_management_assert_session(uuid,text,uuid,jsonb)'::regprocedure")).rows[0].prosrc;
 const migration='20261230000600_cxc_daily_management_start.sql';await apply(migration);await apply(migration);
 const guardAfter=(await db.query("select prosrc from pg_proc where oid='public._cxc_management_assert_session(uuid,text,uuid,jsonb)'::regprocedure")).rows[0].prosrc;
 assert(guardBefore.includes('rentautos-business-conflict-http-v1'));
 assert.equal(guardAfter.replace('\n perform public._cxc_assert_daily_start(p_owner);',''),guardBefore,'Daily checks must preserve the installed conflict handler and all session checks byte for byte');
 const day=(await db.query('select public._cxc_business_day()::text as date_key')).rows[0].date_key;
 const yesterday=(await db.query('select (public._cxc_business_day()-1)::text as date_key')).rows[0].date_key;
 for(const id of['A01','T01','B01','D01','C01','E02','E03']){
  await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,id,{unitId:id,status:'activo'}]);
  await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,id,{status:'contacted',comment:'Anterior',updatedAt:day+'T12:00:00Z',supportNote:'Nota '+id,operationalReviewChecks:{unitId:id,status:'activo',whatsAppBalancesReviewed:true,updatedAt:day+'T12:00:00Z'}}]);
  await db.query('insert into public.daily_contact_attempts_cloud values($1,$2,$3,$4,$5,now()),($1,$2,$6,$4,$5,now())',[owner,id,day,'morning','contacted',yesterday]);
 }
 await db.query('insert into public.active_route_items_cloud values($1,$2,$3),($1,$4,$5)',[owner,'E03',{unitId:'E03',releaseAmount:70,publishedAt:day+'T12:00:00Z'},'E02',{unitId:'E02',removedAt:day+'T13:00:00Z'}]);
 const actor=async(id,role='operador',edit=true)=>{await db.exec('reset role');await db.query("select set_config('test.actor',$1,false),set_config('test.role',$2,false),set_config('test.edit',$3,false)",[id,role,String(edit)]);await db.exec('set role authenticated');};
 const status=()=>db.query('select public.read_cxc_v21_daily_start($1) result',[owner]).then(r=>r.rows[0].result);
 const start=(scope='yomira',session=phone,date=day,revision=1,confirmation='LIMPIAR GESTION')=>db.query('select public.start_cxc_v21_collection_day($1,$2,$3,$4,$5,$6) result',[owner,date,scope,revision,session,confirmation]).then(r=>r.rows[0].result);
 const activity=async(active,session=phone,scope='yomira')=>{const current=(await db.query('select public.cxc_v21_management_activity($1,$2,$3,null,null) result',[owner,session,scope])).rows[0].result;
  return(await db.query('select public.cxc_v21_management_activity($1,$2,$3,$4,$5) result',[owner,session,scope,active,current.generation])).rows[0].result;};
 const snapshot=async()=>{await db.exec('reset role');return{records:(await db.query('select * from public.street_management_items_cloud order by client_id')).rows,contacts:(await db.query('select * from public.daily_contact_attempts_cloud order by client_id,contact_date')).rows,routes:(await db.query('select * from public.active_route_items_cloud order by client_id')).rows,clears:(await db.query('select * from public.cxc_v21_daily_management_clears order by portfolio_id')).rows,generations:(await db.query('select * from public.cxc_v21_management_generations order by portfolio_id')).rows};};
 await actor(yomira);assert.equal((await status()).required,false,'Installing the policy must not demand a cleanup today');
 const untouched=await snapshot();await actor(yomira);await start();assert.deepEqual(await snapshot(),untouched,'Starting before activation must not clear today');
 await db.query('update public.cxc_v21_daily_start_policy set starts_on=$1',[day]);
 await actor(yomira);let current=await status();assert.equal(current.required,true);assert.equal(current.portfolioId,'yomira');assert.equal(current.exempt,false);
 await assert.rejects(start('yomira',phone,day,1,''),/Escribe LIMPIAR/);
 await assert.rejects(start('all'),/cartera asignada/);await assert.rejects(start('jose'),/cartera asignada/);
 await assert.rejects(start('yomira',phone,'2000-01-01'),/fecha cambió/);await assert.rejects(start('yomira',phone,day,0),/distribución cambió/);
 const save=async(value,session=phone)=>{const lease=await activity(true,session);return db.query('select public.save_cxc_v21_management_protected($1,$2,$3,$4,$5)',[owner,'yomira',session,lease.generation,[{id:'E02',expected:value,data:value}]]);};
 await assert.rejects(save(untouched.records.find(r=>r.client_id==='E02').data),/Antes de comenzar/,'Protected writes before the first daily clear must be blocked');
 await activity(true,other);const beforeBlocked=await snapshot();await actor(yomira);await assert.rejects(start(),/gestión en curso en otro equipo/);assert.deepEqual(await snapshot(),beforeBlocked,'Blocked start must not clear or record success');
 await actor(yomira);await activity(false,other);
 const before=await snapshot();await actor(yomira);current=await start();assert.equal(current.required,false);assert.equal(current.clearedDate,day);
 const after=await snapshot();
 const others=rows=>rows.filter(r=>!['C','E'].includes(r.client_id[0]));
 assert.deepEqual(others(after.records),others(before.records));assert.deepEqual(after.routes,before.routes);
 const e02=after.records.find(r=>r.client_id==='E02').data;assert.equal(e02.status,'unassigned');assert.equal(e02.supportNote,'Nota E02');assert.equal(e02.operationalReviewChecks,undefined);
 assert.equal(after.records.find(r=>r.client_id==='E03').data.isRouteTagged,true);
 assert.equal(after.contacts.filter(r=>['C','E'].includes(r.client_id[0])&&String(r.contact_date).startsWith(day)).length,0);
 assert.equal(after.contacts.length,before.contacts.length-3);assert.equal(after.clears.length,1);assert.equal(after.generations[0].generation,1);
 // Save new work before a second device retries yesterday's acknowledgement.
 await actor(yomira);const lease=await activity(true);const next={...e02,status:'contacted',supportNote:'Trabajo de hoy',updatedAt:day+'T18:00:00Z'};
 await db.query('select public.save_cxc_v21_management_protected($1,$2,$3,$4,$5)',[owner,'yomira',phone,lease.generation,[{id:'E02',expected:e02,data:next}]]);
 const beforeRetry=await snapshot();await actor(yomira);await Promise.all([start(),start('yomira',other)]);assert.deepEqual(await snapshot(),beforeRetry,'Duplicate devices and lost-response retries must never clean twice');
 await actor(ambar);assert.equal((await status()).required,true,'Another collector still owes their own start');
 await actor(owner,'admin');assert.equal((await status()).required,false);assert.equal((await status()).exempt,true);await assert.rejects(start(),/corresponde a los cobradores/);
 await actor(yomira,'operador',false);assert.equal((await status()).exempt,true);await assert.rejects(start(),/corresponde a los cobradores/);
 await actor(yomira);await assert.rejects(db.query("update public.cxc_v21_daily_management_clears set cleared_date=current_date"),/permission denied/);
 await db.exec('set role anon');await assert.rejects(status(),/permission denied/);
 // An ordinary manual clear also satisfies that portfolio's daily obligation.
 await actor(jose);const records=Object.fromEntries(beforeRetry.records.map(r=>[r.client_id,r.data]));
 await db.query('select public.clear_cxc_v21_portfolio_management_protected($1,$2,$3,1,$4,$5)',[owner,day,'jose',records,other]);assert.equal((await status()).required,false);
 // Model the next business day by aging the saved mark; no wall-clock spoofing.
 await db.exec('reset role');await db.query("update public.cxc_v21_daily_management_clears set cleared_date=$1 where portfolio_id='yomira'",[yesterday]);
 await actor(yomira);assert.equal((await status()).required,true);await assert.rejects(save(next),/Antes de comenzar/,'Protected writes on a later day must be blocked again');
 await activity(false,other);await start();assert.equal((await status()).required,false);
 // A failure inside the existing reset rolls back both records and the marker.
 await db.exec('reset role');await db.query("update public.cxc_v21_daily_management_clears set cleared_date=$1 where portfolio_id='yomira'",[yesterday]);
 await db.query("insert into public.daily_contact_attempts_cloud values($1,'E02',$2,'morning','contacted',now())",[owner,day]);
 await db.exec("create function fail_daily_clear()returns trigger language plpgsql as $$begin raise exception 'forced clear failure';end$$;create trigger fail_daily_clear before delete on public.daily_contact_attempts_cloud for each row execute function fail_daily_clear()");
 const failedBefore=await snapshot();await actor(yomira);await assert.rejects(start(),/forced clear failure/);assert.deepEqual(await snapshot(),failedBefore);await actor(yomira);assert.equal((await status()).required,true);
 await db.exec('reset role;drop trigger fail_daily_clear on public.daily_contact_attempts_cloud');
 // Advance the isolated server clock between the first and final validation.
 // A midnight crossing must roll back the entire clear, not approve tomorrow.
 await db.exec(`create sequence public.daily_start_clock_calls;
 create or replace function public._cxc_business_day()returns date language sql volatile security definer set search_path='' as $$
 select '${day}'::date+case when nextval('public.daily_start_clock_calls')>1 then 1 else 0 end;$$;`);
 const midnightBefore=await snapshot();await actor(yomira);await assert.rejects(start(),/fecha cambió durante la limpieza/);assert.deepEqual(await snapshot(),midnightBefore);
 console.log('PASS daily start SQL: next-day activation; explicit confirmation; Yomira C/E scope; ADMIN/read-only exemptions; first successful clear only; new work survives duplicate devices/retries; manual clears count; next day blocks again; protected writes reject bypass; locks and failures roll back atomically. Local SQL only.');
}catch(error){console.error(error.message);if(error.actual)console.error(error.actual.message??error.actual);if(error.query)console.error(error.query);process.exitCode=1;}finally{await db.close();}
