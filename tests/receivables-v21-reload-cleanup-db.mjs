import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const actors = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'];
const sessions = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'];
const migration = fs.readFileSync('supabase/migrations/20261226000100_cxc_reload_session_recovery.sql', 'utf8');
const value = async (sql, args) => (await db.query(sql, args)).rows[0].result;
const actor = async (index, edit = true) => {
  await db.exec('reset role');
  await db.query("select set_config('test.actor',$1,false),set_config('test.edit',$2,false)", [actors[index], String(edit)]);
  await db.exec('set role authenticated');
};
const prepare = (session, epoch = 1, scope = 'all', own = owner) => value('select public.prepare_cxc_v21_management_session($1,$2,$3,$4) result', [own, session, scope, epoch]);
const reserve = (session, client, action = 'claim', token = null) => value("select public.update_cxc_sunday_unit_reservation($1,$2,'all',$3,$4,$5) result", [owner, session, client, action, token]);
const activity = async session => {
  const generation = (await value("select public.cxc_v21_management_activity($1,$2,'all',null,null) result", [owner, session])).generation;
  await value("select public.cxc_v21_management_activity($1,$2,'all',true,$3) result", [owner, session, generation]);
  return generation;
};
try {
  await db.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),${actors.map(id => `('${id}')`).join(',')};
    create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function auth.jwt()returns jsonb language sql stable as $$select '{}'::jsonb$$;
    grant usage on schema auth to authenticated;
    create type public.app_role as enum('admin','operador','buscador');
    create function public.current_user_role()returns public.app_role language sql stable as $$select 'operador'::public.app_role$$;
    create function public.has_role(r public.app_role)returns boolean language sql stable as $$select false$$;
    create function public.can_edit_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and s='receivables' and auth.uid()is not null and current_setting('test.edit')='true'$$;
    create function public.can_view_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and s='receivables' and auth.uid()is not null$$;
    create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb,revision int);
    create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    create table public.fleet_units_cloud(user_id uuid,unit_id text,retired_at timestamptz);
    create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb);
    create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
    create table public.daily_contact_attempts_cloud(user_id uuid,client_id text,contact_date date,shift text,result text,updated_at timestamptz default now(),primary key(user_id,client_id,contact_date,shift));
    grant select,insert,update,delete on public.street_management_items_cloud,public.daily_contact_attempts_cloud to authenticated;
    create publication supabase_realtime;set test.actor='${actors[0]}';set test.edit='true';`);
  await db.query('insert into public.receivables_portfolios_cloud values($1,$2,1)', [owner, { version: 1, collectors: actors.map((id, i) => ({ id: ['jose', 'ambar', 'yomira'][i], name: ['José', 'Ambar', 'Yomira'][i], userId: id, groups: [['B', 'D'], ['A', 'T'], ['C', 'E']][i] })) }]);
  for (const unit of ['A01', 'B01', 'C01', 'D01', 'E01', 'T01']) await db.query('insert into public.clients_cloud values($1,$2,$3)', [owner, unit, { unitId: unit }]);
  for (const name of ['20261209000300_cxc_v21_atomic_clear.sql', '20261210000400_cxc_v21_clear_own_portfolio.sql', '20261218000100_cxc_navigation_cloud.sql', '20261218000300_cxc_navigation_completion_and_manual_reset.sql', '20261218000400_cxc_management_activity_guard.sql', '20261219000100_cxc_sunday_access.sql', '20261219000200_cxc_sunday_unit_reservations.sql', '20261219000300_cxc_sunday_available_advance.sql', '20261225000100_cxc_full_portfolio_access.sql']) await db.exec(fs.readFileSync('supabase/migrations/' + name, 'utf8'));
  // An active pre-upgrade session, including a write-ready activity lease.
  await actor(0);
  const legacy = await reserve(sessions[0], 'B01'), generation = await activity(sessions[0]);
  await actor(1);
  const otherCollector = await reserve(sessions[1], 'A01');
  await db.exec('reset role');
  await db.exec(migration);
  await db.exec(migration); // Safe migration retry does not nest wrappers.
  await actor(0);
  const prepared = await prepare(sessions[2]);
  assert.equal(prepared.released, 1, 'Legacy lease releases immediately, without advancing the clock');
  await assert.rejects(reserve(sessions[0], 'B01', 'renew', legacy.reservation.lease_id), /sesión se recuperó/);
  await assert.rejects(reserve(sessions[0], 'B01'), /sesión se recuperó/);
  await assert.rejects(reserve('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'E01'), /actualizar la sesión/);
  await assert.rejects(activity(sessions[0]), /sesión se recuperó/);
  await assert.rejects(db.query("select public.clear_cxc_v21_management_protected($1,current_date,'{}','{}',$2)", [owner, sessions[0]]), /sesión se recuperó/);
  await assert.rejects(db.query("select public.save_cxc_v21_management_protected($1,'all',$2,$3,$4)", [owner, sessions[0], generation, [{ id: 'B01', reservationId: legacy.reservation.lease_id, expected: null, data: { status: 'contacted' } }]]), /confirmar la gestión|Reserva el auto/);
  const current = await reserve(sessions[2], 'B01');
  assert.equal(current.granted, true);
  assert.notEqual(current.reservation.lease_id, legacy.reservation.lease_id);
  await prepare(sessions[2]);
  assert.equal((await reserve(sessions[2], 'B01', 'renew', current.reservation.lease_id)).granted, true, 'Lost-response retry never releases the newly acquired lease');

  // A registered second device and another collector keep their leases.
  await prepare(sessions[3]);
  const otherDevice = await reserve(sessions[3], 'D01');
  await activity(sessions[3]);
  await assert.rejects(db.query("select public.clear_cxc_v21_management_protected($1,current_date,'{}','{}',$2)", [owner, sessions[2]]), /gestión en curso/);
  const reload = await prepare(sessions[2], 2);
  assert.equal(reload.released, 1);
  await assert.rejects(prepare(sessions[2], 1), /sesión se recuperó/);
  assert.equal((await reserve(sessions[3], 'D01', 'renew', otherDevice.reservation.lease_id)).granted, true);
  await actor(1);
  assert.equal((await reserve(sessions[1], 'A01', 'renew', otherCollector.reservation.lease_id)).granted, true);
  await actor(0);
  assert.equal((await reserve(sessions[2], 'B01')).granted, true);
  await assert.rejects(prepare(sessions[1]), /otro usuario/);
  await assert.rejects(prepare(sessions[2], 3, 'ambar'), /No puedes preparar/);
  await assert.rejects(prepare(sessions[2], 0), /Versión de sesión/);
  await assert.rejects(prepare(sessions[2], 3, 'all', '99999999-9999-4999-8999-999999999999'), /No puedes preparar/);
  await actor(0, false);
  await assert.rejects(prepare(sessions[2], 3), /No puedes preparar/);
  await db.exec('set role anon');
  await assert.rejects(prepare(sessions[2], 3), /permission denied/);
  await actor(0);
  await assert.rejects(db.query('select * from public.cxc_v21_session_lifecycle'), /permission denied/);
  await assert.rejects(db.query("select public._cxc_update_reservation_before_reload($1,$2,'all','B01','claim',null)", [owner, sessions[0]]), /permission denied/);
  await db.exec('reset role');
  // Trigger fencing still applies to an old cached/internal execution path.
  await db.query("select set_config('test.actor',$1,false),set_config('test.edit','true',false)", [actors[0]]);
  await assert.rejects(db.query("select public._cxc_update_reservation_before_reload($1,$2,'all','E01','claim',null)", [owner, sessions[0]]), /sesión se recuperó/);
  assert.equal((await db.query('select count(*) total from public.street_management_items_cloud')).rows[0].total, 0);
  console.log('PASS immediate reload SQL: legacy retirement, instant release, token fencing, stale epochs, idempotent retry, active registered devices and other collectors preserved, RLS and permissions, unchanged management records');
} finally { await db.close(); }
