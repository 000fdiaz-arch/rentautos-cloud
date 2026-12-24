import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const directory = 'tmp/remaining-installments-release-20261209';
const original = JSON.parse(fs.readFileSync(directory + '/a06-before.json', 'utf8'));
const migration = fs.readFileSync('supabase/migrations/20261209000100_rent_charge_recoveries.sql', 'utf8');
const recovery = fs.readFileSync(directory + '/recover-a06.sql', 'utf8');
const db = new PGlite();
try {
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create function public.can_access_owner_data(uuid) returns boolean language sql as $$select true$$;
    create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    create table public.payments_cloud(user_id uuid,id text,data jsonb);
  `);
  await db.exec(migration);
  await db.exec(migration);
  await db.query('insert into public.clients_cloud values ($1,$2,$3::jsonb),($1,\'other-client\',$4::jsonb)', [original.user_id, original.id, JSON.stringify(original.data), JSON.stringify({ unitId: 'OTHER', balance: 123 })]);
  await db.query('insert into public.payments_cloud values ($1,\'original-receipt\',$2::jsonb)', [original.user_id, JSON.stringify({ clientId: original.id, balanceAfter: 60, amountReceived: 31.06 })]);
  await db.exec(recovery);
  let result = await db.query('select data from public.clients_cloud where id=$1', [original.id]);
  const updated = result.rows[0].data;
  assert.equal(updated.balance, 246);
  assert.equal(updated.installmentsRemaining, 57);
  assert.equal(updated.installmentsPaid, 675);
  assert.equal(updated.installmentsIssued, 738);
  const { balance, installmentsIssued, ...rest } = updated;
  const { balance: oldBalance, installmentsIssued: oldIssued, ...oldRest } = original.data;
  assert.deepEqual(rest, oldRest);
  await db.exec(recovery);
  result = await db.query('select count(*)::int as charges,sum(amount) as total from public.rent_charge_recoveries_cloud');
  assert.equal(result.rows[0].charges, 6);
  assert.equal(Number(result.rows[0].total), 186);
  assert.equal((await db.query('select data from public.clients_cloud where id=$1', [original.id])).rows[0].data.balance, 246, 'Rerunning cannot double-charge');
  assert.deepEqual((await db.query("select data from public.clients_cloud where id='other-client'")).rows[0].data, { unitId: 'OTHER', balance: 123 });
  assert.equal((await db.query('select data from public.payments_cloud')).rows[0].data.balanceAfter, 60, 'Historical receipts remain unchanged');
  await db.exec('delete from public.rent_charge_recoveries_cloud');
  await db.query('update public.clients_cloud set data=$1::jsonb where id=$2', [JSON.stringify({ ...original.data, balance: 61 }), original.id]);
  await assert.rejects(db.exec(recovery), /changed since review/);
  await db.exec('rollback');
  assert.equal((await db.query('select data from public.clients_cloud where id=$1', [original.id])).rows[0].data.balance, 61, 'Newer changes must be preserved');
  assert.equal((await db.query('select count(*)::int as n from public.rent_charge_recoveries_cloud')).rows[0].n, 0);
  console.log('OK recovery transaction: six dates, $186, 57 remaining, historical receipts preserved, retry idempotent, and concurrent changes rejected.');
} finally {
  await db.close();
}
