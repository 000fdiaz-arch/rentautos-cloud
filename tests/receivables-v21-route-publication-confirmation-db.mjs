import assert from'node:assert/strict';import fs from'node:fs';import{PGlite}from'@electric-sql/pglite';
const db=new PGlite();
// Existing attribution and audit triggers, pinned here so this test needs no unrelated migration.
const attributionFixture=String.raw`
-- Capture the authenticated publisher on every route entry, including direct
-- upserts and both CxC publication RPCs. Existing entries remain unattributed.
create table if not exists public.route_publication_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  client_id text not null,
  unit_id text,
  route_assignment text,
  published_at text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  published_by uuid,
  publisher_name text,
  source_table text not null
);

create index if not exists route_publication_events_client_idx
  on public.route_publication_events(user_id, client_id, recorded_at desc);

alter table public.route_publication_events enable row level security;
revoke all on public.route_publication_events from public, anon, authenticated;
grant select on public.route_publication_events to authenticated;
drop policy if exists route_publication_events_admin_read on public.route_publication_events;
create policy route_publication_events_admin_read on public.route_publication_events
  for select to authenticated using (exists (
    select 1 from public.user_profiles p where p.id = auth.uid()
      and p.is_active and p.role::text = 'admin'
      and coalesce(p.data_owner_user_id, p.id) = user_id
  ));

create or replace function public.stamp_route_publication_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new_publication boolean;
  v_actor uuid := auth.uid();
  v_name text;
  v_field text;
begin
  v_new_publication := coalesce(new.data->>'removedAt', '') = ''
    and nullif(new.data->>'publishedAt', '') is not null;
  if tg_op = 'UPDATE' then
    v_new_publication := v_new_publication and (
      new.data->>'publishedAt' is distinct from old.data->>'publishedAt'
      or coalesce(old.data->>'removedAt', '') <> ''
    );
  end if;

  if v_new_publication then
    select nullif(btrim(p.email), '') into v_name
      from public.user_profiles p where p.id = v_actor;
    new.data := (new.data - 'publishedBy' - 'publishedByName' - 'publishedRecordedAt')
      || jsonb_build_object('publishedBy', v_actor, 'publishedByName', v_name,
        'publishedRecordedAt', clock_timestamp());
  elsif tg_op = 'UPDATE' then
    -- A stale browser, removal or edit cannot replace the original attribution.
    foreach v_field in array array['publishedBy', 'publishedByName', 'publishedRecordedAt'] loop
      new.data := new.data - v_field;
      if old.data ? v_field then
        new.data := jsonb_set(new.data, array[v_field], old.data->v_field, true);
      end if;
    end loop;
  else
    new.data := new.data - 'publishedBy' - 'publishedByName' - 'publishedRecordedAt';
  end if;
  return new;
end;
$$;

create or replace function public.audit_route_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.data->>'removedAt', '') <> ''
    or nullif(new.data->>'publishedRecordedAt', '') is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.data->>'publishedRecordedAt' is not distinct from old.data->>'publishedRecordedAt'
      then return new; end if;
  end if;
  -- AFTER avoids phantom events from the INSERT branch of ON CONFLICT UPDATE.
  insert into public.route_publication_events(user_id, client_id, unit_id,
    route_assignment, published_at, recorded_at, published_by, publisher_name, source_table)
  values (new.user_id, new.client_id, new.data->>'unitId', new.data->>'routeAssignment',
    new.data->>'publishedAt', (new.data->>'publishedRecordedAt')::timestamptz,
    (new.data->>'publishedBy')::uuid, new.data->>'publishedByName', tg_table_name);
  return new;
end;
$$;

revoke all on function public.stamp_route_publication_actor() from public, anon, authenticated;
revoke all on function public.audit_route_publication() from public, anon, authenticated;

do $$
declare v_table text;
begin
  foreach v_table in array array['active_route_items_cloud', 'cxc_v2_active_route_items_cloud'] loop
    if to_regclass('public.' || v_table) is null then continue; end if;
    execute format('drop trigger if exists zz_route_publication_actor on public.%I', v_table);
    execute format('create trigger zz_route_publication_actor before insert or update on public.%I
      for each row execute function public.stamp_route_publication_actor()', v_table);
    execute format('drop trigger if exists route_publication_audit on public.%I', v_table);
    execute format('create trigger route_publication_audit after insert or update on public.%I
      for each row execute function public.audit_route_publication()', v_table);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

`;

const owner='11111111-1111-4111-8111-111111111111',editor='22222222-2222-4222-8222-222222222222',viewer='33333333-3333-4333-8333-333333333333',foreign='44444444-4444-4444-8444-444444444444',noViewEditor='55555555-5555-4555-8555-555555555555';
const version='2026-12-11T15:00:00Z',checks=[];
const migration='supabase/migrations/20261211000100_route_publication_confirmation.sql';
try{
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to anon,authenticated;
 create table public.fixture_permissions(actor uuid,owner uuid,can_edit boolean,can_view boolean);
 insert into public.fixture_permissions values('${editor}','${owner}',true,true),('${viewer}','${owner}',false,true),('${foreign}','${foreign}',true,true),('${noViewEditor}','${owner}',true,false);
 create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql stable security definer as $$select coalesce((select can_edit from public.fixture_permissions where actor=auth.uid() and owner=o),false)$$;
 create function public.can_view_owner_screen(o uuid,s text) returns boolean language sql stable security definer as $$select coalesce((select can_view from public.fixture_permissions where actor=auth.uid() and owner=o),false)$$;
 create table public.user_profiles(id uuid,email text,is_active boolean,role text,data_owner_user_id uuid);
 insert into public.user_profiles values('${editor}','editor@example.test',true,'operador','${owner}');
 create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,primary key(user_id,client_id));
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz,in_custody boolean default false,custody_since timestamptz,custody_changed_at timestamptz,primary key(user_id,client_id));
 alter table public.active_route_items_cloud enable row level security;
 create policy active_route_items_route_search_read on public.active_route_items_cloud for select to authenticated using((select public.can_view_owner_screen(user_id,'route_search'))or(select public.can_view_owner_screen(user_id,'receivables')));
 grant select on public.active_route_items_cloud to authenticated;`);
 await db.exec(fs.readFileSync('supabase/migrations/20260905000300_auto_publish_route.sql','utf8'));
 await db.exec(`revoke all on function public.publish_prepared_route_item(uuid,jsonb,text) from public,anon;grant execute on function public.publish_prepared_route_item(uuid,jsonb,text) to authenticated;`);
 await db.exec(attributionFixture);
 const original=(await db.query("select md5(prosrc) as hash from pg_proc where proname='publish_prepared_route_item'")).rows[0].hash;
 await db.exec(fs.readFileSync(migration,'utf8'));await db.exec(fs.readFileSync(migration,'utf8'));
 assert.equal((await db.query("select md5(prosrc) as hash from pg_proc where proname='publish_prepared_route_item'")).rows[0].hash,original);
 assert.equal((await db.query("select prosecdef from pg_proc where proname='publish_prepared_route_item_with_confirmation'")).rows[0].prosecdef,false);
 const prepare=async(id,management={},client={})=>{
  await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,id,{unitId:id,status:'activo',...client}]);
  await db.query('insert into public.street_management_items_cloud values($1,$2,$3)',[owner,id,{isRouteTagged:true,updatedAt:version,routeReleaseAmount:40,routeAssignment:'PTY',managementType:'solo_cobrar',managementComment:'Cobrar',...management}]);
 };
 const actor=async(id,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role)};
 const publish=(id,expected=version)=>db.query('select public.publish_prepared_route_item_with_confirmation($1,$2,$3) as snapshot',[owner,{clientId:id,unitId:id,releaseAmount:999,routeAssignment:'FORGED',publishedBy:foreign,publishedByName:'Forged'},expected]);
 const rejected=async(id,pattern)=>{await assert.rejects(()=>publish(id),pattern);await db.exec('reset role');assert.equal((await db.query('select count(*)::int as n from public.active_route_items_cloud where client_id=$1',[id])).rows[0].n,0)};
 await prepare('allowed');await actor(editor);const result=(await publish('allowed')).rows[0].snapshot;
 assert.equal(result.data.releaseAmount,40);assert.equal(result.data.routeAssignment,'PTY');assert.equal(result.data.publishedBy,editor);assert.equal(result.data.publishedByName,'editor@example.test');assert.equal(result.in_custody,false);
 assert.deepEqual((await publish('allowed')).rows[0].snapshot,result);
 checks.push('Actual production publication function retained; canonical amounts, route, actor attribution and idempotent response preserved.');
 await db.exec('reset role');await db.query("update public.active_route_items_cloud set in_custody=true,custody_since='2026-12-11T15:01:00Z',custody_changed_at='2026-12-11T15:01:00Z' where client_id='allowed'");
 await actor(editor);const custody=(await publish('allowed')).rows[0].snapshot;assert.equal(custody.in_custody,true);assert.ok(custody.custody_since);assert.ok(custody.custody_changed_at);
 checks.push('Confirmation includes authoritative custody columns without a second HTTP request.');
 await db.exec('reset role');for(const id of['viewer','foreign','anonymous','no-view'])await prepare(id);
 await actor(viewer);await rejected('viewer',/permiso/);await actor(foreign);await rejected('foreign',/permiso/);await actor('', 'anon');await rejected('anonymous',/permission denied/);await actor(noViewEditor);await rejected('no-view',/comprobar/);
 checks.push('View-only, foreign-owner and anonymous callers rejected; existing SELECT RLS enforced by SECURITY INVOKER. Missing read access rolls back publication.');
 await prepare('stale');await actor(editor);await assert.rejects(()=>publish('stale','older'),/preparación/i);await db.exec('reset role');
 for(const[id,patch]of[['zero',{routeReleaseAmount:0}],['missing-route',{routeAssignment:''}],['not-tagged',{isRouteTagged:false}]]){await prepare(id,patch);await actor(editor);await rejected(id,/monto|ruta|preparación/i)}
 for(const[id,patch]of[['inactive',{status:'taller'}],['archived',{archivedAt:'2026-12-01'}],['wrong-unit',{unitId:'OTHER'}]]){await prepare(id,{},patch);await actor(editor);await rejected(id,/cliente|unidad/i)}
 checks.push('Stale preparation, zero amount, missing route, untagged, inactive, archived and changed unit validations retained.');
 await prepare('withdrawn');await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,'withdrawn',{clientId:'withdrawn',unitId:'withdrawn',removedAt:'2026-12-11T16:00:00Z'}]);
 await actor(editor);await assert.rejects(()=>publish('withdrawn'),/retirada/);await db.exec('reset role');
 assert.equal((await db.query("select data->>'removedAt' as removed from public.active_route_items_cloud where client_id='withdrawn'")).rows[0].removed,'2026-12-11T16:00:00Z');
 assert.equal((await db.query('select count(*)::int as n from public.route_publication_events')).rows[0].n,1);
 checks.push('Withdrawal protection and exactly one audit event preserved across idempotent retries and rejected calls.');
 const report={passed:true,scope:'Local migration regression tests; no production writes',usesExistingPublicationFunction:true,wrapperSecurity:'INVOKER',checks,limits:['Synthetic actors and data; production permissions are checked separately during release.','Network response ordering is covered by the browser regression test.']};
 console.log(JSON.stringify(report,null,2));
}finally{await db.close()}
