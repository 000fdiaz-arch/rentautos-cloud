import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',version='2026-12-26T14:30:00Z';
try {
 await db.exec(`create role anon;create role authenticated;
 create function public.can_edit_owner_screen(uuid,text) returns boolean language sql as $$ select $1='${owner}'::uuid and current_setting('test.editor',true)='yes' $$;
 create table public.clients_cloud(user_id uuid,id text,data jsonb);
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,primary key(user_id,client_id));
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz,in_custody boolean default false,custody_since timestamptz,custody_changed_at timestamptz,primary key(user_id,client_id));
 -- Only the protected-save dependency is a fixture. Publication, row locking,
 -- canonical confirmation and both new RPCs run their actual migration SQL.
 create function public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb) returns void language plpgsql as $$
 declare c jsonb;existing jsonb;begin
 if not public.can_edit_owner_screen($1,'receivables') or $3<>'${session}'::uuid then raise exception 'Forbidden' using errcode='42501';end if;
 for c in select value from jsonb_array_elements($5) loop
 select data into existing from public.street_management_items_cloud where user_id=$1 and client_id=c->>'id' for update;
 if coalesce(existing,'null'::jsonb) is distinct from c->'expected' then raise exception 'CAS conflict' using errcode='40001';end if;
 insert into public.street_management_items_cloud values($1,c->>'id',c->'data') on conflict(user_id,client_id) do update set data=excluded.data;
 end loop;end $$;
 grant select on public.active_route_items_cloud to authenticated;
 set test.editor='yes';`);
 for(const migration of ['20260905000300_auto_publish_route.sql','20261211000100_route_publication_confirmation.sql','20261226000100_route_clock_atomic_batch.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261226000100_route_clock_atomic_batch.sql','utf8'));
 for(const id of ['T10','T11'])await db.query('insert into clients_cloud values($1,$2,$3)',[owner,id,{unitId:id,status:'activo'}]);
 const record=(id)=>({isRouteTagged:true,routeAssignment:'PTY',routeReleaseAmount:id==='T10'?67:66,updatedAt:version});
 const changes=['T10','T11'].map(id=>({id,expected:null,data:record(id)}));
 const routes=['T10','T11'].map(id=>({item:{clientId:id,unitId:id,clientName:'Synthetic '+id,releaseAmount:999,routeAssignment:'WC',publishedAt:'old',routeStartedAt:version},expectedUpdatedAt:version}));
 const save=(rows=changes,preparations=routes,actorSession=session)=>db.query('select public.save_cxc_v21_management_and_publish_routes($1,$2,$3,$4,$5,$6) result',[owner,'ambar',actorSession,{all:0,scope:0},rows,preparations]);
 await assert.rejects(()=>save(changes,[routes[0],{...routes[1],expectedUpdatedAt:'stale'}]),/preparación/);
 assert.equal((await db.query('select count(*)::int n from street_management_items_cloud')).rows[0].n,0,'The management save must roll back when any publication fails');
 assert.equal((await db.query('select count(*)::int n from active_route_items_cloud')).rows[0].n,0,'No partially published batch');
 const first=(await save()).rows[0].result;
 assert.equal(first.length,2);assert.equal(first[0].data.releaseAmount,67);assert.equal(first[1].data.releaseAmount,66);assert.equal(first[0].data.routeAssignment,'PTY');assert.equal(first[0].in_custody,false);
 const retryChanges=changes.map(c=>({...c,expected:c.data}));
 assert.deepEqual((await save(retryChanges)).rows[0].result,first,'A lost acknowledgement can be retried without restarting publication time');
 await assert.rejects(()=>save(retryChanges,[{...routes[0],item:{...routes[0].item,clientId:'foreign'}}]),/no pertenece/);
 await assert.rejects(()=>save(retryChanges,routes,owner),/Forbidden/);
 await db.exec("set test.editor='no'");await assert.rejects(()=>save(retryChanges),/Forbidden/);await db.exec("set test.editor='yes'");
 const t=(await db.query('select public.read_route_server_time() at')).rows[0].at;assert.ok(Math.abs(new Date(t).getTime()-Date.now())<5000);
 await db.exec('set role anon');await assert.rejects(()=>db.query('select public.read_route_server_time()'),/permission denied/);await db.exec('reset role;set role authenticated');
 assert.ok((await db.query('select public.read_route_server_time() at')).rows[0].at);await db.exec('reset role');
 const functions=(await db.query("select proname,prosecdef from pg_proc where proname in('read_route_server_time','save_cxc_v21_management_and_publish_routes')")).rows;
 assert.ok(functions.every(f=>!f.prosecdef));
 console.log('PASS PostgreSQL: all-or-nothing management/publication, lost-ACK idempotency, exact server time, authenticated-only access, unchanged publication guards and invoker security. Protected-session dependency uses an explicit fixture.');
}finally{await db.close()}
