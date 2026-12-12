import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = fs.readFileSync('supabase/152-cxc-payment-snapshot.sql', 'utf8');
assert.equal(migration, fs.readFileSync('supabase/migrations/20261212000200_cxc_payment_snapshot.sql', 'utf8'));
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/startup-read-permissions.json', 'utf8'));
const policy = JSON.parse(fs.readFileSync('tests/fixtures/startup-payment-read-policy.json', 'utf8'));
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const db = new PGlite();
try {
  await db.exec(`create role authenticated; create role anon; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
    grant usage on schema public,auth to authenticated,anon,service_role;
    create type public.app_role as enum ('admin','operador','buscador','lectura');
    create table public.user_profiles(id uuid primary key,role public.app_role,is_active boolean,data_owner_user_id uuid,permissions jsonb);
    create table public.payments_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    alter table public.payments_cloud enable row level security;
    create index payments_date on public.payments_cloud(user_id,(data->>'dateApplied'));
    create index payments_client on public.payments_cloud(user_id,(data->>'clientId'),(data->>'dateApplied'));
    grant select on public.payments_cloud to authenticated;`);
  for (const name of ['default_screen_permissions','current_data_owner_user_id','has_role','current_user_screen_permissions','current_user_can_view_screen','can_access_owner_data','can_view_owner_screen']) {
    await db.exec(fixture.functions.find(f => f.name === name).definition);
  }
  await db.exec(`create policy payments_read on public.payments_cloud for select to authenticated using(${policy.qual});`);
  for (const [n,role,active,owner] of [[1,'operador',true,2],[2,'operador',true,null],[4,'admin',true,null],[6,'admin',false,null],[7,'lectura',true,2],[9,'buscador',true,2]]) {
    await db.query('insert into public.user_profiles values($1,$2,$3,$4,null)', [uid(n),role,active,owner ? uid(owner) : null]);
  }
  const rows = Array.from({length:754}, (_,i) => ({id:`p-${i}`,clientId:`c-${i%470}`,dateApplied:'2026-12-09',clientUnit:`A${i%470}`,
    amountReceived:35.25,paymentMethod:'ACH Express',appliedToRent:30,centavosAhorro:.25,otherChargesApplied:[{label:'Cargo',amount:5}],
    otherChargesRetentionEvent:null,receiptImage:'sensitive-unneeded-image'.repeat(1000),balanceBefore:100,balanceAfter:70}));
  rows.push({id:'old-needed',clientId:'monthly',dateApplied:'2026-11-20',amountReceived:10,otherChargesApplied:[{label:'Cargo',amount:10}]},
    {id:'old-excluded',clientId:'different',dateApplied:'2026-11-20',amountReceived:999});
  for (const row of rows) await db.query('insert into public.payments_cloud values($1,$2,$3)', [uid(2),row.id,row]);
  await db.query('insert into public.payments_cloud values($1,$2,$3)', [uid(3),'foreign',{id:'foreign',clientId:'monthly',dateApplied:'2026-12-09'}]);
  const before = (await db.query('select md5(jsonb_agg(p order by user_id,id)::text) hash from public.payments_cloud p')).rows[0].hash;
  await db.exec(migration);
  const commitments = [{clientId:'monthly',from:'2026-11-01',to:'2026-12-06'}];
  const read = async (owner=2, requests=commitments, from='2026-12-07', today='2026-12-09') =>
    (await db.query('select public.read_cxc_v21_payment_snapshot($1,$2,$3,$4) data', [uid(owner),from,today,requests])).rows[0].data;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid(1)]);
  await db.exec('set role authenticated');
  const start = performance.now(), result = await read(), ms = Math.round(performance.now()-start);
  assert.equal(result.total,755);
  assert.equal(result.owner,uid(2));
  assert.deepEqual(result.commitments,commitments);
  assert(!result.payments.some(p=>['foreign','old-excluded'].includes(p.id)));
  const fields = new Set(['id','clientId','clientUnit','clientName','clientCedula','dateApplied','amountReceived','paymentMethod','paymentContext',
    'provisionalRentalId','appliedToRent','centavosAhorro','otherChargesApplied','otherChargesRetentionEvent','finesApplied','ticketsApplied']);
  for (const payment of result.payments) {
    const original = rows.find(p=>p.id===payment.id);
    assert.deepEqual(payment,Object.fromEntries(Object.entries(original).filter(([key])=>fields.has(key))), 'Amounts, nulls and allocation fields must be unchanged');
  }
  await assert.rejects(read(3), e=>e.code==='42501');
  for (const requests of [[...commitments,...commitments],[{clientId:'',from:'2026-11-01',to:'2026-12-06'}],
    [{clientId:'monthly',from:'2026-11-01',to:'2026-12-07'}],[{clientId:'monthly',from:'2020-01-01',to:'2026-12-06'}]]) {
    await assert.rejects(read(2,requests),e=>e.code==='22023');
  }
  await assert.rejects(read(2,[], '2026-11-01'),e=>e.code==='22023');
  await db.exec('reset role');
  for (const actor of [0,1,2,4,6,7,8,9]) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor ? uid(actor) : '']);
    await db.exec('set role authenticated');
    for (const owner of [2,3]) {
      const visible=(await db.query('select count(*)::integer n from public.payments_cloud where user_id=$1',[uid(owner)])).rows[0].n;
      if (visible) assert((await read(owner)).total>0,`Existing read access must remain for actor ${actor}, owner ${owner}`);
      else await assert.rejects(read(owner),e=>e.code==='42501',`Denied actor ${actor}, owner ${owner} must not receive a false zero`);
    }
    await db.exec('reset role');
  }
  await db.query("select set_config('request.jwt.claim.role','service_role',false)");
  await db.exec('set role service_role');
  assert.equal((await read()).total,755);
  await db.exec('reset role');
  assert.equal((await db.query("select has_function_privilege('anon','public.read_cxc_v21_payment_snapshot(uuid,date,date,jsonb)','execute') allowed")).rows[0].allowed,false);
  assert.equal((await db.query('select md5(jsonb_agg(p order by user_id,id)::text) hash from public.payments_cloud p')).rows[0].hash,before);
  console.log(JSON.stringify({passed:true,scope:'isolated PostgreSQL fixture; no remote writes',payments:755,oneSnapshotMs:ms,bytes:Buffer.byteLength(JSON.stringify(result)),checks:['complete weekly and older ranges','owner and inactive/anonymous access','invalid ranges','allocation fidelity','no payment writes']}));
} finally { await db.close(); }
