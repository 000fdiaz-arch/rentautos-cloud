import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const jose = '33333333-3333-4333-8333-333333333333', ambar = '44444444-4444-4444-8444-444444444444';
const tabs = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'];
const query = async (sql, args) => (await db.query(sql, args)).rows[0]?.result;
const actor = async (id, edit = true) => {
  await db.exec('reset role');
  await db.query("select set_config('test.actor',$1,false),set_config('test.edit',$2,false)", [id, String(edit)]);
  await db.exec('set role authenticated');
};
const activity = async (tab, scope = 'jose') => {
  const gen = (await query('select public.cxc_v21_management_activity($1,$2,$3,null,null) result', [owner, tab, scope])).generation;
  await query('select public.cxc_v21_management_activity($1,$2,$3,true,$4) result', [owner, tab, scope, gen]);
  return gen;
};
const snapshot = () => query("select data result from public.street_management_items_cloud where user_id=$1 and client_id='B01'", [owner]);
const save = (tab, gen, expected, data, scope = 'jose', id = 'B01') => query('select public.save_cxc_v21_management_protected($1,$2,$3,$4,$5) result', [owner, scope, tab, gen, [{ id, expected, data }]]);
const contact = (tab, gen, result, expected = null, shift = 'morning', scope = 'jose', id = 'B01') => query('select public.save_cxc_v21_contact_checked($1,$2,$3,$4,$5,$6,$7,$8,$9) result', [owner, scope, tab, gen, id, '2026-12-26', shift, result, expected]);
const version = row => ({ result: row.result, updatedAt: row.updated_at });
try {
  await db.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),('${jose}'),('${ambar}');
    create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function auth.jwt()returns jsonb language sql stable as $$select '{}'::jsonb$$;grant usage on schema auth to authenticated;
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
    create publication supabase_realtime;set test.actor='${jose}';set test.edit='true';`);
  await db.query('insert into public.receivables_portfolios_cloud values($1,$2,1)', [owner, { version: 1, collectors: [
    { id: 'jose', name: 'José', userId: jose, groups: ['B', 'D'] }, { id: 'ambar', name: 'Ambar', userId: ambar, groups: ['A', 'T'] }
  ] }]);
  for (const unit of ['A01', 'B01', 'B02']) await db.query('insert into public.clients_cloud values($1,$2,$3)', [owner, unit, { unitId: unit }]);
  const migration = '20261226000200_cxc_optimistic_management.sql';
  for (const file of ['20261209000300_cxc_v21_atomic_clear.sql', '20261210000400_cxc_v21_clear_own_portfolio.sql', '20261218000100_cxc_navigation_cloud.sql',
    '20261218000300_cxc_navigation_completion_and_manual_reset.sql', '20261218000400_cxc_management_activity_guard.sql', '20261219000100_cxc_sunday_access.sql',
    '20261219000200_cxc_sunday_unit_reservations.sql', '20261219000300_cxc_sunday_available_advance.sql', '20261225000100_cxc_full_portfolio_access.sql',
    '20261226000100_cxc_reload_session_recovery.sql', migration, migration]) await db.exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'));
  await actor(jose);
  for (const tab of tabs.slice(0, 2)) await query("select public.prepare_cxc_v21_management_session($1,$2,'jose',1) result", [owner, tab]);
  const gen = await activity(tabs[0]), second = await activity(tabs[1]);
  const initial = { status: 'pending', supportNote: 'Inicio', updatedAt: '2026-12-26T15:00:00Z' };
  await save(tabs[0], gen, null, initial);
  const first = { ...initial, supportNote: 'Nota de la primera pestaña' };
  await save(tabs[0], gen, initial, first);
  await assert.rejects(save(tabs[1], second, initial, { ...initial, supportNote: 'Nota pendiente' }), /reintenta el guardado/);
  assert.deepEqual(await snapshot(), first, 'Stale CAS never overwrites a confirmed note');
  await save(tabs[1], second, first, { ...first, contactTime: '6:30 PM' });
  assert.equal((await snapshot()).supportNote, first.supportNote, 'The other tab can save without acquiring any unit');
  assert.equal((await query('select count(*)::int result from public.cxc_sunday_unit_reservations')), 0);
  await assert.rejects(save(tabs[0], gen, null, {}, 'jose', 'A01'), /no pertenece/);
  const beforeBatch = await snapshot();
  await assert.rejects(query("select public.save_cxc_v21_management_protected($1,'jose',$2,$3,$4) result", [owner, tabs[0], gen,
    [{ id: 'B01', expected: beforeBatch, data: { ...beforeBatch, supportNote: 'No debe quedar' } }, { id: 'B02', expected: { stale: true }, data: {} }]]), /reintenta el guardado/);
  assert.deepEqual(await snapshot(), beforeBatch, 'A partially validated batch rolls back in full');
  const checked = await contact(tabs[0], gen, 'contacted');
  assert.deepEqual(await contact(tabs[1], second, 'contacted'), checked, 'An identical check is an idempotent exact no-op');
  await assert.rejects(contact(tabs[1], second, 'pending'), /El check cambió/);
  const unchecked = await contact(tabs[1], second, 'pending', version(checked));
  const rechecked = await contact(tabs[0], gen, 'contacted', version(unchecked));
  await assert.rejects(contact(tabs[1], second, 'pending', version(checked)), /El check cambió/, 'An ABA change is detected by its server timestamp');
  await contact(tabs[0], gen, 'contacted', null, 'afternoon');
  await contact(tabs[1], second, 'contacted', null, 'night');
  const rows = (await db.query('select shift,result from public.daily_contact_attempts_cloud order by shift')).rows;
  assert.equal(rows.length, 3);assert.ok(rows.every(row => row.result === 'contacted'));
  for (const suffix of ['', ',$9']) await assert.rejects(query(`select public.save_cxc_v21_contact_protected($1,$2,$3,$4,$5,$6,$7,$8${suffix}) result`,
    [owner, 'jose', tabs[1], second, 'B01', '2026-12-26', 'morning', 'pending', ...(suffix ? [null] : [])]), /El check cambió/);
  await assert.rejects(contact(tabs[0], gen, 'contacted', null, 'invalid'), /Contacto inválido/);
  // Even a legacy reservation held by another actor cannot block optimistic writes.
  await actor(ambar);
  await query("select public.prepare_cxc_v21_management_session($1,$2,'all',1) result", [owner, tabs[2]]);
  const otherGen = await activity(tabs[2], 'all');
  await query("select public.update_cxc_sunday_unit_reservation($1,$2,'all','B01','claim',null) result", [owner, tabs[2]]);
  await actor(jose);
  const latest = await snapshot();await save(tabs[0], gen, latest, { ...latest, supportNote: 'Guardado sin bloqueo' });
  await assert.rejects(contact(tabs[0], gen, 'pending', version(rechecked), 'morning', 'jose', 'A01'), /no pertenece/);
  await db.query("update public.daily_contact_attempts_cloud set updated_at='2099-01-01T00:00:00Z' where client_id='B01' and shift='morning'");
  const future = await contact(tabs[0], gen, 'contacted');
  const monotonic = await contact(tabs[1], second, 'pending', version(future));
  assert.equal(await query("select $1::timestamptz > '2099-01-01T00:00:00Z'::timestamptz result", [monotonic.updated_at]), true, 'Check versions increase even if the server clock moves backwards');
  await actor(ambar);await assert.rejects(save(tabs[2], otherGen, await snapshot(), {}, 'jose'), /No puedes gestionar/);
  await actor(jose, false);await assert.rejects(save(tabs[0], gen, await snapshot(), {}), /No puedes gestionar/);
  await actor(jose);
  await db.exec('reset role');
  await db.query("insert into public.cxc_v21_management_generations values($1,'jose',1)", [owner]);
  await actor(jose);
  await assert.rejects(save(tabs[1], second, await snapshot(), {}), /se reinició/);
  await assert.rejects(contact(tabs[1], second, 'contacted'), /se reinició/);
  await db.exec('set role anon');await assert.rejects(contact(tabs[1], second, 'contacted'), /permission denied/);
  console.log('PASS optimistic SQL: multi-tab saves without leases, exact CAS and atomic rollback, versioned/idempotent checks across all shifts, ABA protection, legacy safety, portfolio/read-only/anonymous authorization and reset fencing. Local database only.');
} finally { await db.close(); }
