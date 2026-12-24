import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function public.can_view_owner_screen(owner uuid,screen text) returns boolean language sql stable as
      $$select owner=auth.uid() and screen in ('payments','receivables','route_search')$$;
    create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,in_custody boolean default false,updated_at timestamptz default now(),primary key(user_id,client_id));
    create table public.payments_cloud(user_id uuid,id text,data jsonb,created_at timestamptz default now(),primary key(user_id,id));
    create table public.route_payment_reports(id uuid primary key,user_id uuid,client_id text,published_at text,status text,cash_amount numeric default 0,bank_amount numeric default 0,confirmed_cash_amount numeric default 0,confirmed_bank_amount numeric default 0,bank_confirmed_visually_at timestamptz,bank_settled_payment_id text,confirmed_payment_id text,confirmed_at timestamptz,reported_at timestamptz default now());
    create table public.route_report_payment_links(report_id uuid,user_id uuid,payment_id text,method text);
    create table public.cxc_v21_route_payment_decisions(user_id uuid,client_id text,published_at text,seen_events jsonb);
    create function public.cxc_v21_route_review_amounts(uuid,text,text,jsonb,jsonb,text) returns jsonb language sql as $$select '{}'::jsonb$$;`);
  const time = (await db.query(`select to_char(timezone('America/Panama',now()),'YYYY-MM-DD') as today,
    to_char(timezone('America/Panama',now())-interval '1 day','YYYY-MM-DD') as yesterday,
    (now()-interval '3 days')::text as pub,(now()-interval '2 days')::text as at,
    (now()-interval '1 day')::text as later`)).rows[0];
  const route = { clientId: 'abdiel', unitId: 'D99', clientName: 'D99 regression',
    publishedAt: time.pub, routeStartedAt: time.pub, releaseAmount: 204 };
  await db.query('insert into active_route_items_cloud(user_id,client_id,data) values($1,$2,$3)', [owner, 'abdiel', route]);
  const payment = { id: 'd99', clientId: 'abdiel', clientUnit: 'D99', dateApplied: time.yesterday,
    amountReceived: 204.99, appliedToRent: 204, createdAt: time.at, paymentMethod: 'ACH Express' };
  const insert = (id, patch = {}, user = owner) => db.query('insert into payments_cloud(user_id,id,data) values($1,$2,$3)',
    [user, id, { ...payment, id, ...patch }]);
  await insert('d99');
  await insert('old', { createdAt: new Date(Date.parse(time.pub) - 1000).toISOString() });
  await insert('wrong-unit', { clientUnit: 'D98' });
  await insert('discount', { paymentMethod: 'Descuento' });
  await insert('provisional', { paymentContext: 'provisional_rental' });
  await insert('foreign', {}, other);
  // The route payment is older than the entire 300-payment startup window.
  await db.exec(`insert into payments_cloud(user_id,id,data)
    select '${owner}', 'recent-'||n, jsonb_build_object('id','recent-'||n,'clientId','unrelated',
      'createdAt',now()::text,'dateApplied','${time.today}','appliedToRent',1) from generate_series(1,350)n;`);
  const original = (await db.query('select * from payments_cloud order by user_id,id')).rows;
  for (const [numbered, migration] of [
    ['157-route-payments-since-publication.sql', '20261224000100_route_payments_since_publication.sql'],
    ['158-route-review-cumulative-rent.sql', '20261224000200_route_review_cumulative_rent.sql']
  ]) {
    const sql = fs.readFileSync('supabase/' + numbered, 'utf8');
    assert.equal(sql, fs.readFileSync('supabase/migrations/' + migration, 'utf8'));
    await db.exec(sql); await db.exec(sql);
  }
  const read = () => db.query('select public.read_active_route_payments($1,$2) as payment', [owner, time.today]);
  await db.query("select set_config('test.uid',$1,false)", [owner]);
  await db.exec('set role authenticated');
  assert.deepEqual((await read()).rows.map(r => r.payment.id), ['d99']);
  await assert.rejects(db.query('select public.read_active_route_payments($1,$2)', [other, time.today]), /permiso/);
  await assert.rejects(db.query('select public.cxc_v21_route_payment_snapshot($1,$2,$3)', [owner, 'abdiel', time.pub]), /permission denied/);
  await db.exec('reset role');
  const snapshot = async () => (await db.query('select public.cxc_v21_route_payment_snapshot($1,$2,$3) as value', [owner, 'abdiel', time.pub])).rows[0].value;
  // Snapshot totals include yesterday's net rent, excluding unrelated receipts.
  assert.equal((await snapshot()).rentPaidToday, 204);
  assert.equal((await snapshot()).remainingAmount, 0);
  await db.query(`update payments_cloud set data=jsonb_set(data,'{appliedToRent}','100') where user_id=$1 and id='d99'`, [owner]);
  assert.equal((await snapshot()).remainingAmount, 104);
  const bankId = '33333333-3333-4333-8333-333333333333';
  await db.query(`insert into route_payment_reports(id,user_id,client_id,published_at,status,bank_amount,
    confirmed_bank_amount,bank_confirmed_visually_at,confirmed_at,reported_at)
    values($1,$2,'abdiel',$3,'confirmed',104,104,$4,$4,$4)`, [bankId, owner, time.pub, time.later]);
  assert.equal((await snapshot()).remainingAmount, 0);
  await insert('settled', { amountReceived: 104, appliedToRent: 104, createdAt: time.later });
  await db.query('update route_payment_reports set bank_settled_payment_id=$1 where id=$2', ['settled', bankId]);
  assert.equal((await snapshot()).rentPaidToday, 204, 'Settlement replaces visual money without doubling it');
  await db.query('update active_route_items_cloud set data=$1 where user_id=$2', [{ ...route, publishedAt: new Date().toISOString(), routeStartedAt: new Date().toISOString() }, owner]);
  await db.exec('set role authenticated');
  assert.deepEqual((await read()).rows, [], 'Republishing excludes receipts from earlier visits');
  await db.exec('reset role; set role anon');
  await assert.rejects(read(), /permission denied/);
  await db.exec('reset role');
  // Migration itself never edits financial data; only the deliberate test update differs.
  const expected = original.map(row => row.user_id === owner && row.id === 'd99'
    ? { ...row, data: { ...row.data, appliedToRent: 100 } } : row);
  assert.deepEqual((await db.query("select * from payments_cloud where id<>'settled' order by user_id,id")).rows, expected);
  console.log('PASS SQL route midnight: older-than-300 loading, owner permissions, previous-day net rent, mixed-day bank settlement, publication boundaries and idempotent migrations.');
} finally { await db.close(); }
