import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111", jose = "33333333-3333-4333-8333-333333333333", ambar = "44444444-4444-4444-8444-444444444444";
const session = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const yomira = "55555555-5555-4555-8555-555555555555";
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users(id uuid primary key); insert into auth.users values('${owner}'),('${jose}'),('${ambar}'),('${yomira}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create type public.app_role as enum('admin','operador','buscador');
    create function public.current_user_role() returns public.app_role language sql stable as $$select current_setting('test.role')::public.app_role$$;
    create function public.has_role(r public.app_role) returns boolean language sql stable as $$select r::text=current_setting('test.role')$$;
    create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql stable as $$select o='${owner}'::uuid and auth.uid() is not null and s='receivables' and current_setting('test.edit')='true'$$;
    create function public.can_view_owner_screen(o uuid,s text) returns boolean language sql stable as $$select o='${owner}'::uuid and auth.uid() is not null and s='receivables'$$;
    create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb,revision integer);
    insert into public.receivables_portfolios_cloud values('${owner}','{"collectors":[{"id":"jose","userId":"${jose}","groups":["B","D"]},{"id":"ambar","userId":"${ambar}","groups":["A","C"]},{"id":"yomira","userId":"${yomira}","groups":["E","T"]}]}',1);
    create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    insert into public.clients_cloud values('${owner}','B07','{"unitId":"B07"}'),('${owner}','A04','{"unitId":"A04"}');
    create table public.fleet_units_cloud(user_id uuid,unit_id text,retired_at timestamptz);
    create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb);
    create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
    create table public.daily_contact_attempts_cloud(user_id uuid,client_id text,contact_date date,shift text,result text,updated_at timestamptz default now(),primary key(user_id,client_id,contact_date,shift));
    grant select,insert,update,delete on public.street_management_items_cloud,public.daily_contact_attempts_cloud to authenticated;
    set test.actor='${jose}';set test.role='operador';set test.edit='true';create publication supabase_realtime;
    create function public.test_sunday_clock() returns timestamptz language sql volatile as $$select current_setting('test.clock')::timestamptz$$;
    set test.clock='2026-12-20T15:00:00Z';`);
  for (const file of ["20261209000300_cxc_v21_atomic_clear.sql", "20261210000400_cxc_v21_clear_own_portfolio.sql", "20261218000100_cxc_navigation_cloud.sql", "20261218000300_cxc_navigation_completion_and_manual_reset.sql", "20261218000400_cxc_management_activity_guard.sql"]) {
    await db.exec(fs.readFileSync(`supabase/migrations/${file}`, "utf8"));
  }
  // Only the isolated database substitutes a controllable server clock.
  const migration = fs.readFileSync("supabase/migrations/20261219000100_cxc_sunday_access.sql", "utf8").replaceAll("clock_timestamp()", "public.test_sunday_clock()");
  await db.exec(migration); await db.exec(migration);
  const clock = value => db.query("select set_config('test.clock',$1,false)", [value]);
  const actor = async (id, role = "operador", edit = true) => {
    await db.exec("reset role");
    await db.query("select set_config('test.actor',$1,false),set_config('test.role',$2,false),set_config('test.edit',$3,false)", [id, role, String(edit)]);
    await db.exec("set role authenticated");
  };
  const activity = (active, generation = null, scope = "all") => db.query("select public.cxc_v21_management_activity($1,$2,$3,$4,$5) result", [owner, session, scope, active, generation]).then(r => r.rows[0].result);
  const review = unit => db.query("select public.can_review_cxc_v21_route($1,$2) allowed", [owner, unit]).then(r => r.rows[0].allowed);
  const save = (generation, id, expected, data) => db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,$4)", [owner, session, generation, [{ id, expected, data }]]);
  await actor(jose);
  for (const time of ["2026-12-20T04:59:59Z", "2026-12-21T05:00:00Z", "2026-12-22T15:00:00Z"]) {
    await clock(time);
    await assert.rejects(activity(null), /No puedes gestionar/);
    assert.equal(await review("A04"), false);
    assert.equal(await review("B07"), true, "Own portfolio still works on weekdays");
    await activity(null, null, "jose");
  }
  await clock("2026-12-20T05:00:00Z");
  const generation = (await activity(false)).generation;
  await activity(true, generation);
  for (const id of ["A04", "B07", "E01", "T01"]) {
    assert.equal(await review(id), true);
    await save(generation, id, null, { status: "contacted", supportNote: `Domingo ${id}` });
  }
  const contact = await db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,'A04','2026-12-20','morning','contacted') result", [owner, session, generation]);
  assert.equal(contact.rows[0].result.client_id, "A04");
  // Two collectors read and update the same management records, with stale-write protection.
  await actor(ambar);
  const secondSession = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const status = (await db.query("select public.cxc_v21_management_activity($1,$2,'all',false,null) result", [owner, secondSession])).rows[0].result;
  await db.query("select public.cxc_v21_management_activity($1,$2,'all',true,$3)", [owner, secondSession, status.generation]);
  await db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,$4)", [owner, secondSession, status.generation, [{ id: "B07", expected: { status: "contacted", supportNote: "Domingo B07" }, data: { status: "contacted", supportNote: "Ambar actualizó B07" } }]]);
  await actor(jose);
  await assert.rejects(save(generation, "B07", { status: "contacted", supportNote: "Domingo B07" }, {}), /cambió/);
  const actual = (await db.query("select data from public.street_management_items_cloud where client_id='B07'")).rows[0].data;
  assert.equal(actual.supportNote, "Ambar actualizó B07");
  await clock("2026-12-21T05:00:00Z");
  await assert.rejects(save(generation, "B07", actual, {}), /No puedes gestionar/);
  await assert.rejects(db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,'A04','2026-12-20','afternoon','contacted')", [owner, session, generation]), /No puedes gestionar/);
  await clock("2026-12-20T15:00:00Z");
  await assert.rejects(activity(null, null, "ambar"), /No puedes gestionar/, "Sunday does not permit impersonating another portfolio");
  await assert.rejects(db.query("select public.clear_cxc_v21_management_protected($1,'2026-12-20','{}','{}',$2)", [owner, session]), /Solo ADMIN|gestión en curso/);
  await actor(jose, "operador", false);
  await assert.rejects(activity(null), /No puedes gestionar/);
  assert.equal(await review("A04"), false);
  await actor(jose, "buscador");
  await assert.rejects(activity(null), /No puedes gestionar/);
  assert.equal(await review("A04"), false);
  await actor(owner, "operador");
  await assert.rejects(activity(null), /No puedes gestionar/, "Unassigned account cannot use shared collection");
  for (const [index, id] of [ambar, jose, yomira].entries()) {
    await actor(id);
    const roundSession = `dddddddd-dddd-4ddd-8ddd-ddddddddddd${index}`;
    const generation = (await db.query("select public.cxc_v21_management_activity($1,$2,'all',false,null) result", [owner, roundSession])).rows[0].result.generation;
    await db.query("select public.cxc_v21_management_activity($1,$2,'all',true,$3)", [owner, roundSession, generation]);
    for (const unit of ["A04", "B07", "C01", "D01", "E01", "T01"]) {
      assert.equal(await review(unit), true);
      const previous = (await db.query("select data from public.street_management_items_cloud where user_id=$1 and client_id=$2", [owner, unit])).rows[0]?.data ?? null;
      await db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,$4)", [owner, roundSession, generation, [{ id: unit, expected: previous, data: { status: "contacted", supportNote: `Round by collector ${index}` } }]]);
      await db.query("select public.save_cxc_v21_contact_protected($1,'all',$2,$3,$4,'2026-12-20','morning','contacted')", [owner, roundSession, generation, unit]);
    }
    await clock("2026-12-21T05:00:00Z");
    await assert.rejects(db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,'[]')", [owner, roundSession, generation]), /No puedes gestionar/);
    await clock("2026-12-20T15:00:00Z");
  }
  await actor(owner, "admin"); await clock("2026-12-21T15:00:00Z");
  await db.query("select public.cxc_v21_management_activity($1,$2,'all',null,null)", [owner, "cccccccc-cccc-4ccc-8ccc-cccccccccccc"]);
  assert.equal(await review("A04"), true, "ADMIN's existing access remains available");
  await db.exec("set role anon"); await assert.rejects(activity(null), /permission denied/);
  console.log("PASS Domingo SQL: all three collectors save management and contacts across all six groups; server Panama boundaries, CAS conflict, expired session rejection for all three, weekday scopes, roles, readonly, no global reset and migration reapplication. Local database only.");
} finally { await db.close(); }
