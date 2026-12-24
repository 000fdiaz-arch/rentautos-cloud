import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '../.tmp/lead-portal-tests/node_modules/@electric-sql/pglite/dist/index.js';

const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const operator = '22222222-2222-4222-8222-222222222222';
const secondOperator = '33333333-3333-4333-8333-333333333333';
const foreign = '44444444-4444-4444-8444-444444444444';
const stamp = '2026-11-25T15:00:00Z';
const migration = readFileSync('supabase/migrations/20261125000400_route_publication_attribution.sql', 'utf8');
const actor = id => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
const route = async (client, table = 'active_route_items_cloud') =>
  (await db.query(`select data from public.${table} where client_id=$1`, [client])).rows[0].data;
const events = async () => (await db.query('select * from public.route_publication_events order by id')).rows;
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.user_profiles(id uuid primary key,email text,role text,is_active boolean,data_owner_user_id uuid);
    insert into public.user_profiles values
      ('${owner}','admin@example.com','admin',true,null),
      ('${operator}','cobrador1@auth.rentautos.local','operador',true,'${owner}'),
      ('${secondOperator}','cobrador2@auth.rentautos.local','operador',true,'${owner}'),
      ('${foreign}','foreign@example.com','admin',true,null);
    create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql security definer as $$
      select exists(select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active
        and coalesce(p.data_owner_user_id,p.id)=o and p.role in ('admin','operador'))$$;
    create table public.clients_cloud(user_id uuid,id text,data jsonb);
    grant usage on schema public,auth to authenticated,anon;
    grant select on public.user_profiles to authenticated;`);
  for (const prefix of ['', 'cxc_v2_']) {
    await db.exec(`create table public.${prefix}street_management_items_cloud(user_id uuid,client_id text,data jsonb,primary key(user_id,client_id));
      create table public.${prefix}active_route_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz,primary key(user_id,client_id));
      grant select,insert,update,delete on public.${prefix}active_route_items_cloud to authenticated;
      insert into public.${prefix}active_route_items_cloud values('${owner}','historical','{"unitId":"A87","publishedAt":"2026-11-24T20:35:23Z"}',now());`);
  }
  await db.exec(readFileSync('supabase/migrations/20260905000300_auto_publish_route.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261124000100_cxc_v2_shared_route.sql', 'utf8'));
  await db.exec(migration);
  await db.exec(migration);
  assert.equal((await events()).length, 0, 'Migration must not invent historical attribution');

  for (const prefix of ['', 'cxc_v2_']) {
    const client = prefix ? 'v2' : 'legacy';
    await db.query('insert into public.clients_cloud values($1,$2,$3)', [owner, client, {unitId: client, status: 'activo'}]);
    await db.query(`insert into public.${prefix}street_management_items_cloud values($1,$2,$3)`,
      [owner, client, {isRouteTagged: true, updatedAt: stamp, routeReleaseAmount: 40, routeAssignment: 'PTY'}]);
    const item = {clientId: client, unitId: client, publishedBy: foreign, publishedByName: 'Forged user', publishedRecordedAt: '2000-01-01'};
    const publish = async () => (await db.query(`select public.${prefix}publish_prepared_route_item($1,$2,$3) item`,
      [owner, item, stamp])).rows[0].item;
    await actor(foreign);
    await assert.rejects(publish(), /permiso/);
    await actor(operator);
    await db.exec('set role authenticated');
    const first = await publish();
    assert.equal(first.publishedBy, operator, 'Capture session actor, not owner or caller-supplied ID');
    assert.equal(first.publishedByName, 'cobrador1@auth.rentautos.local');
    assert.ok(Date.parse(first.publishedRecordedAt) > Date.parse('2026-01-01'));
    assert.equal(first.releaseAmount, 40);

    await actor(secondOperator);
    assert.deepEqual(await publish(), first, 'An idempotent retry by someone else keeps the publisher');
    // The legacy browser upserts the whole route, sometimes without metadata.
    const {publishedBy, publishedByName, publishedRecordedAt, ...stale} = first;
    await db.query(`insert into public.active_route_items_cloud(user_id,client_id,data) values($1,$2,$3)
      on conflict(user_id,client_id) do update set data=excluded.data`, [owner, client, {...stale, comment: 'Edited'}]);
    let saved = await route(client);
    assert.equal(saved.publishedBy, operator);
    assert.equal(saved.publishedRecordedAt, first.publishedRecordedAt);
    await db.query(`update public.active_route_items_cloud set data=data||$1 where client_id=$2`,
      [{publishedBy: foreign, publishedByName: 'Forged again', publishedRecordedAt: '2000-01-01', routeAssignment: 'WC'}, client]);
    saved = await route(client);
    assert.equal(saved.publishedByName, first.publishedByName, 'Changing route cannot change the publisher');
    await db.exec('reset role');
    assert.equal((await events()).filter(e => e.client_id === client).length, 1, 'Upsert must not leave a phantom INSERT audit');

    await db.query(`update public.active_route_items_cloud set data=data||'{"removedAt":"2000-01-01T00:00:00Z"}' where client_id=$1`, [client]);
    const resent = await publish();
    assert.equal(resent.publishedBy, secondOperator);
    assert.equal(resent.publishedByName, 'cobrador2@auth.rentautos.local');
    const history = (await events()).filter(e => e.client_id === client);
    assert.equal(history.length, 2);
    assert.equal(history[0].published_by, operator);
    assert.equal(history[1].published_by, secondOperator);
    assert.equal(history[0].route_assignment, 'PTY');
    assert.equal(history[0].source_table, 'active_route_items_cloud', 'Both CxC RPCs publish to the shared route');
  }

  await actor(secondOperator);
  await db.query(`update public.active_route_items_cloud set data=data||$1 where client_id='historical'`,
    [{publishedBy: secondOperator, publishedByName: 'Do not invent history', comment: 'Maintenance'}]);
  assert.equal((await route('historical')).publishedBy, undefined);
  assert.equal((await events()).length, 4);

  await db.query(`insert into public.cxc_v2_active_route_items_cloud(user_id,client_id,data) values($1,'direct',$2)`,
    [owner, {unitId: 'A01', publishedAt: stamp, publishedBy: foreign}]);
  assert.equal((await route('direct', 'cxc_v2_active_route_items_cloud')).publishedBy, secondOperator);

  await actor('');
  await db.query(`insert into public.active_route_items_cloud(user_id,client_id,data) values($1,'system',$2)`,
    [owner, {unitId: 'A02', publishedAt: stamp, publishedBy: foreign, publishedByName: 'Forged system user'}]);
  assert.equal((await route('system')).publishedBy, null, 'No session must never reuse a supplied identity');
  assert.equal((await route('system')).publishedByName, null);

  const before = (await events()).length;
  await db.exec('begin');
  await db.query(`insert into public.active_route_items_cloud(user_id,client_id,data) values($1,'rollback',$2)`, [owner, {publishedAt: stamp}]);
  await db.exec('rollback');
  assert.equal((await events()).length, before, 'Audit is transactional');
  await db.exec("delete from public.active_route_items_cloud where client_id='legacy'");
  assert.equal((await events()).length, before, 'Deleting a route preserves its history');

  await actor(owner);
  await db.exec('set role authenticated');
  assert.equal((await events()).length, before);
  await assert.rejects(db.exec('delete from public.route_publication_events'), /permission denied/);
  await assert.rejects(db.exec("update public.route_publication_events set publisher_name='Forged'"), /permission denied/);
  await assert.rejects(db.exec(`insert into public.route_publication_events(user_id,client_id,published_at,source_table)
    values('${owner}','forged','now','manual')`), /permission denied/);
  for (const id of [operator, foreign]) {
    await actor(id);
    assert.equal((await events()).length, 0, 'Audit history is restricted to the data owner administrator');
  }
  await db.exec('reset role; set role anon');
  await assert.rejects(events(), /permission denied/);
  console.log('PASS: authenticated publisher, both publication RPCs, direct upserts, immutable attribution, resend history, no historical invention, atomic audit and admin-only history.');
} finally {
  await db.close();
}
