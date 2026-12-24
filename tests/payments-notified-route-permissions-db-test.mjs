import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const operator = '22222222-2222-4222-8222-222222222222';
const viewer = '33333333-3333-4333-8333-333333333333';
const hidden = '44444444-4444-4444-8444-444444444444';
const inactive = '55555555-5555-4555-8555-555555555555';
const outsider = '66666666-6666-4666-8666-666666666666';
const delta = '77777777-7777-4777-8777-777777777777';
const paymentsDelta = '88888888-8888-4888-8888-888888888888';
const publication = '2026-12-09T12:00:00Z';
const migration = readFileSync('supabase/migrations/20261209000500_payments_notified_route_permissions.sql', 'utf8');
assert.equal(migration, readFileSync('supabase/147-payments-notified-route-permissions.sql', 'utf8'));
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.user_profiles(id uuid primary key,email text,role text,is_active boolean,data_owner_user_id uuid,
      payments_view boolean,payments_edit boolean,route_view boolean,route_edit boolean);
    insert into public.user_profiles values
      ('${owner}','admin@example.com','admin',true,null,true,true,false,false),
      ('${operator}','operador@example.com','operador',true,'${owner}',true,true,false,false),
      ('${viewer}','lectura@example.com','operador',true,'${owner}',true,false,false,false),
      ('${hidden}','sin-acceso@example.com','operador',true,'${owner}',false,true,false,false),
      ('${inactive}','inactivo@example.com','admin',false,'${owner}',true,true,false,false),
      ('${outsider}','otra-cuenta@example.com','admin',true,null,true,true,false,false),
      ('${delta}','delta1@auth.rentautos.local','buscador',true,'${owner}',false,false,true,false),
      ('${paymentsDelta}','delta2@auth.rentautos.local','buscador',true,'${owner}',true,true,true,false);
    create function public.can_view_owner_screen(o uuid,s text) returns boolean language sql security definer as $$
      select exists(select 1 from public.user_profiles where id=auth.uid() and is_active and coalesce(data_owner_user_id,id)=o
        and ((s='payments' and payments_view) or (s='route_search' and route_view)))$$;
    create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql security definer as $$
      select public.can_view_owner_screen(o,s) and exists(select 1 from public.user_profiles where id=auth.uid()
        and ((s='payments' and payments_edit) or (s='route_search' and route_edit)))$$;
    grant usage on schema public,auth to authenticated,anon;`);
  const reportPermission = readFileSync('supabase/92-notified-route-review-sync.sql','utf8')
    .match(/create or replace function public.can_report_route_payment[\s\S]*?\$\$;/)[0];
  await db.exec(reportPermission);
  for (const prefix of ['', 'cxc_v2_']) {
    await db.exec(`create table public.${prefix}active_route_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz);
      create table public.${prefix}route_payment_reports(user_id uuid,client_id text,published_at text,snapshot jsonb,
        amount numeric,method text,cash_amount numeric,bank_amount numeric,management_outcome text,reported_by uuid,reporter_name text);
      insert into public.${prefix}active_route_items_cloud values
        ('${owner}','C48','{"publishedAt":"${publication}","assignedDelta":"delta1","unitId":"C48"}',now()),
        ('${owner}','removed','{"publishedAt":"${publication}","removedAt":"2026-12-09"}',now());`);
  }
  await db.exec(migration);
  await db.exec(migration); // The permissions migration is safe to reapply.
  const actor = id => db.exec(`reset role; set request.jwt.claim.sub='${id}'; set role authenticated;`);
  const report = (prefix='', old=false, client='C48', pub=publication, cash=0, bank=32.48, outcome='collected') =>
    db.query(`select public.${prefix}report_route_payment_split($1,$2,$3,$4,$5${old?'':',$6'})`,
      [owner,client,pub,cash,bank,...old?[]:[outcome]]);
  for (const prefix of ['', 'cxc_v2_']) {
    for (const id of [owner, operator, paymentsDelta]) {
      await actor(id);
      for (const old of [false,true]) await report(prefix,old);
    }
    for (const id of [viewer,hidden,inactive,outsider,'']) {
      await actor(id);
      for (const old of [false,true]) await assert.rejects(report(prefix,old),/acceso y permiso de edición/);
    }
    await actor(operator);
    for (const cash of [1,10]) await assert.rejects(report(prefix,false,'C48',publication,cash),/buscador/);
    for (const bank of [0,-1,32.481,'NaN','Infinity',null,10000000000]) {
      await assert.rejects(report(prefix,false,'C48',publication,0,bank),/importes válidos/);
    }
    await assert.rejects(report(prefix,false,'C48',publication,0,32.48,'invalid'),/Resultado/);
    for (const client of ['removed','missing']) await assert.rejects(report(prefix,false,client),/ya no está en ruta/);
    await assert.rejects(report(prefix,false,'C48','old-publication'),/ya no está en ruta/);
    await actor(delta);
    await report(prefix,false,'C48',publication,10,15);
    await actor(paymentsDelta);
    await assert.rejects(report(prefix,false,'C48',publication,10,15),/no pertenece a tu Delta/);
    await db.exec('reset role;');
    const reports = (await db.query(`select * from public.${prefix}route_payment_reports`)).rows;
    assert.equal(reports.length,7,'only authorized notifications and the permitted route declaration were stored');
    const bankReports = reports.filter(row=>row.method==='bank');
    assert.equal(bankReports.length,6);
    for (const row of bankReports) {
      assert.equal(Number(row.cash_amount),0); assert.equal(Number(row.amount),32.48);
      assert.equal(Number(row.bank_amount),32.48); assert.equal(row.snapshot.unitId,'C48');
      assert.equal(row.published_at,publication); assert.ok(row.reported_by);
    }
    await db.exec('set role anon;');
    await assert.rejects(report(prefix),/permission denied/);
  }
  console.log('OK: authorized Payments editors can notify bank payments in legacy/V2 and both signatures; view-only, no-view, inactive, other-owner and anonymous users blocked; cash/Delta restrictions and amount/publication validation preserved.');
} finally { await db.close(); }
