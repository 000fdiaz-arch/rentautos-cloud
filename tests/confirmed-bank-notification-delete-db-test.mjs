import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = readFileSync('supabase/153-delete-confirmed-bank-notification.sql', 'utf8');
assert.equal(sql, readFileSync('supabase/migrations/20261217000100_delete_confirmed_bank_notification.sql', 'utf8'));
const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const editor = '22222222-2222-4222-8222-222222222222';
const seeker = '33333333-3333-4333-8333-333333333333';
const viewer = '44444444-4444-4444-8444-444444444444';
const outsider = '55555555-5555-4555-8555-555555555555';
const inactive = '66666666-6666-4666-8666-666666666666';
const routeEditor = '77777777-7777-4777-8777-777777777777';
const reportId = '3bf8169b-1f2d-4c24-866c-c7551a2694b0';
try {
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.user_profiles(id uuid primary key, role text, is_active boolean, owner_id uuid,
      route_view boolean, route_edit boolean, payments_view boolean, payments_edit boolean);
    insert into public.user_profiles values
      ('${editor}','operador',true,'${owner}',false,false,true,true),
      ('${seeker}','buscador',true,'${owner}',true,false,false,false),
      ('${viewer}','operador',true,'${owner}',false,false,true,false),
      ('${outsider}','operador',true,'${outsider}',false,false,true,true),
      ('${inactive}','operador',false,'${owner}',false,false,true,true),
      ('${routeEditor}','operador',true,'${owner}',true,true,false,false);
    create function public.can_view_owner_screen(o uuid,s text) returns boolean language sql security definer as $$
      select exists(select 1 from public.user_profiles where id=auth.uid() and is_active and owner_id=o
        and ((s='route_search' and route_view) or (s='payments' and payments_view)))$$;
    create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql security definer as $$
      select public.can_view_owner_screen(o,s) and exists(select 1 from public.user_profiles where id=auth.uid()
        and ((s='route_search' and route_edit) or (s='payments' and payments_edit)))$$;
    create table public.route_payment_reports(
      id uuid primary key,user_id uuid,status text,reported_by uuid,cancelled_by uuid,cancelled_at timestamptz,
      bank_confirmed_visually_at timestamptz,bank_settled_payment_id text,confirmed_payment_id text,
      method text,cash_amount numeric,confirmed_cash_amount numeric,bank_amount numeric,confirmed_bank_amount numeric);
    create table public.route_report_payment_links(report_id uuid,payment_id text,method text);
    create table public.notified_payments_cloud(user_id uuid,id text,data jsonb);
    create table public.payments_cloud(user_id uuid,id text,data jsonb);
    create table public.clients_cloud(user_id uuid,id text,data jsonb);
    insert into public.clients_cloud values('${owner}','B13','{"balance":100}');
    insert into public.payments_cloud values('${owner}','other-payment','{"amountReceived":36,"receiptNumber":"REC-1"}');
    insert into public.route_payment_reports values('${reportId}','${owner}','confirmed','${seeker}',null,null,
      '2026-12-16T19:28:16Z',null,null,'bank',0,0,36,36);
    insert into public.notified_payments_cloud values('${owner}','stale-copy','{"routeReportId":"${reportId}"}');
    alter table public.route_payment_reports enable row level security;
    grant usage on schema public,auth to authenticated,anon;
    grant select on public.route_payment_reports to authenticated;
  `);
  await db.exec(readFileSync('supabase/92-notified-route-review-sync.sql', 'utf8'));
  await db.exec(sql);
  await db.exec(sql);
  const actor = id => db.exec(`reset role; set request.jwt.claim.sub='${id}'; set role authenticated;`);
  const cancel = () => db.query('select public.cancel_route_payment_report($1)', [reportId]);
  const readReport = async () => {
    await db.exec('reset role');
    return (await db.query('select * from public.route_payment_reports where id=$1', [reportId])).rows[0];
  };
  const before = await readReport();
  for (const id of [viewer, outsider, inactive, '']) {
    await actor(id);
    await assert.rejects(cancel(), /No tienes permiso/);
  }
  for (const id of [seeker, routeEditor]) {
    await actor(id);
    await assert.rejects(cancel(), /permiso de edición de Pagos/);
  }
  const blocked = async (update, error) => {
    await db.exec(`reset role; update public.route_payment_reports set ${update} where id='${reportId}'`);
    const unchanged = await readReport();
    await actor(editor);
    await assert.rejects(cancel(), error);
    assert.deepEqual(await readReport(), unchanged, 'rejected cancellation preserves the entire report');
  };
  await blocked("bank_settled_payment_id='receipt-payment'", /pago aplicado o recibo/);
  await blocked("bank_settled_payment_id=null,confirmed_payment_id='receipt-payment'", /pago aplicado o recibo/);
  await db.exec(`update public.route_payment_reports set confirmed_payment_id=null;
    insert into public.route_report_payment_links values('${reportId}','other-payment','bank');`);
  await actor(editor);
  await assert.rejects(cancel(), /pago aplicado o recibo/);
  await db.exec('reset role; delete from public.route_report_payment_links;');
  await blocked("method='mixed',cash_amount=20,confirmed_cash_amount=20", /exclusivamente por banca/);
  await blocked("status='review',confirmed_cash_amount=0", /exclusivamente por banca/);
  await blocked("status='confirmed',method='bank',cash_amount=0,confirmed_cash_amount=0,bank_confirmed_visually_at=null", /exclusivamente por banca/);
  await db.exec(`update public.route_payment_reports set bank_confirmed_visually_at='2026-12-16T19:28:16Z';`);
  await actor(editor);
  await cancel();
  const after = await readReport();
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelled_by, editor);
  assert.ok(after.cancelled_at);
  assert.deepEqual({ ...after, status: before.status, cancelled_by: null, cancelled_at: null }, before,
    'soft cancellation preserves the original visual confirmation and report');
  assert.equal((await db.query('select * from public.notified_payments_cloud')).rows.length, 0);
  assert.deepEqual((await db.query('select data from public.payments_cloud')).rows, [{ data: { amountReceived: 36, receiptNumber: 'REC-1' } }]);
  assert.deepEqual((await db.query('select data from public.clients_cloud')).rows, [{ data: { balance: 100 } }]);
  await actor(editor);
  await assert.rejects(cancel(), /Solo puedes devolver/);
  await assert.rejects(db.query("update public.route_payment_reports set status='confirmed'"), /permission denied/);
  await db.exec(`reset role; update public.route_payment_reports set status='review',bank_confirmed_visually_at=null;
    insert into public.notified_payments_cloud values('${owner}','pending-copy','{"routeReportId":"${reportId}"}');`);
  await actor(seeker);
  await cancel();
  assert.equal((await readReport()).status, 'cancelled', 'the reporter can still cancel their own pending report');
  assert.equal((await db.query('select * from public.notified_payments_cloud')).rows.length, 0);
  await db.exec('set role anon');
  await assert.rejects(cancel(), /permission denied/);
  console.log('OK: B13-style confirmed bank notice cancelled with audit; linked payments, cash, permission violations and direct writes blocked; balances/receipts preserved; pending cancellation and linked-copy cleanup retained.');
} finally {
  await db.close();
}
