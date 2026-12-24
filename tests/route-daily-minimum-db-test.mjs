import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`create role authenticated;create role anon;create schema auth;
    create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function public.can_view_owner_screen(owner uuid,screen text)returns boolean language sql stable as $$select owner=auth.uid()$$;
    create table clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    create table active_route_items_cloud(user_id uuid,client_id text,data jsonb,in_custody boolean default false,updated_at timestamptz default now(),primary key(user_id,client_id));
    create table payments_cloud(user_id uuid,id text,data jsonb,created_at timestamptz default now(),primary key(user_id,id));
    create table route_payment_reports(id text primary key,user_id uuid,client_id text,published_at text,status text,confirmed_bank_amount numeric,bank_confirmed_visually_at timestamptz,bank_settled_payment_id text);
    create table charge_run_headers_cloud(user_id uuid,id text,target_date text,status text,primary key(user_id,id));
    create table charge_run_snapshots_cloud(user_id uuid,run_id text,client_id text,data jsonb,primary key(user_id,run_id,client_id));`);
  const dates=(await db.query(`select (now() at time zone 'America/Panama')::date::text as today,
    ((now() at time zone 'America/Panama')::date-1)::text as yesterday,
    ((now() at time zone 'America/Panama')::date-2)::text as before`)).rows[0];
  const pub=dates.before+'T15:00:00-05:00';
  const sql=fs.readFileSync('supabase/159-route-daily-minimum-growth.sql','utf8');
  assert.equal(sql,fs.readFileSync('supabase/migrations/20261224000400_route_daily_minimum_growth.sql','utf8'));
  await db.exec(sql);await db.exec(sql);
  const route=async(id,patch={},clientPatch={})=>{
    await db.query('insert into clients_cloud values($1,$2,$3)',[owner,id,{unitId:id,frequency:'daily',status:'activo',balance:100,rentAmount:30,...clientPatch}]);
    await db.query('insert into active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,id,{clientId:id,unitId:id,publishedAt:pub,routeStartedAt:pub,releaseAmount:10,...patch}]);
  };
  const charge=async(id,date,amount=30,status='completed',run=id+'-'+date)=>{
    await db.query('insert into charge_run_headers_cloud values($1,$2,$3,$4)on conflict do nothing',[owner,run,date,status]);
    await db.query('insert into charge_run_snapshots_cloud values($1,$2,$3,$4)',[owner,run,id,
      {before:{balance:100,lastChargeDate:dates.before},after:{balance:100+amount,lastChargeDate:date}}]);
  };
  const payment=(id,amount,at,patch={})=>db.query('insert into payments_cloud values($1,$2,$3,now())',[owner,id+'-'+at,
    {clientId:id,clientUnit:id,amountReceived:amount,appliedToRent:amount,dateApplied:at.slice(0,10),createdAt:at,paymentMethod:'Efectivo',...patch}]);
  const data=async id=>(await db.query('select data from active_route_items_cloud where user_id=$1 and client_id=$2',[owner,id])).rows[0].data;
  const refresh=async id=>{
    await db.query("select set_config('test.uid',$1,false)",[owner]);await db.exec('set role authenticated');
    try { return (await db.query('select public.refresh_daily_route_minimums($1,$2) as changed',[owner,id])).rows[0].changed; }
    finally { await db.exec('reset role'); }
  };
  await route('request');await charge('request',dates.yesterday);
  assert.equal(await refresh('request'),1);assert.equal((await data('request')).releaseAmount,40,'10 original + 30 new daily rent');
  assert.equal(await refresh('request'),0,'Reload cannot add the same daily charge twice');
  await payment('request',5,dates.before+'T18:00:00-05:00');
  await refresh('request');assert.equal((await data('request')).releaseAmount,40);
  await charge('request',dates.today);await refresh('request');assert.equal((await data('request')).releaseAmount,70);
  await route('paid-before-next-day');await payment('paid-before-next-day',10,dates.before+'T18:00:00-05:00');
  await charge('paid-before-next-day',dates.yesterday);await charge('paid-before-next-day',dates.today);
  await refresh('paid-before-next-day');assert.equal((await data('paid-before-next-day')).removedReason,'paid');
  assert.equal((await data('paid-before-next-day')).releaseAmount,10,'Fulfilling the request before a later charge is final');
  await route('late-partial');await payment('late-partial',10,dates.yesterday+'T12:00:00-05:00');
  await charge('late-partial',dates.yesterday);await refresh('late-partial');
  assert.equal((await data('late-partial')).releaseAmount,40);assert.equal((await data('late-partial')).removedAt,undefined,
    'Paying the old minimum after the new day does not fulfil the updated request');
  await payment('late-partial',30,dates.yesterday+'T13:00:00-05:00');await refresh('late-partial');
  assert.equal((await data('late-partial')).removedReason,'paid');
  await route('weekly',{}, {frequency:'weekly'});await charge('weekly',dates.yesterday);await refresh('weekly');
  assert.equal((await data('weekly')).releaseAmount,10);
  await route('advance-covered');await charge('advance-covered',dates.yesterday,0);await refresh('advance-covered');
  assert.equal((await data('advance-covered')).releaseAmount,10,'Rent already covered by advances is not requested twice');
  await route('pending-close');await charge('pending-close',dates.yesterday,30,'pending');await refresh('pending-close');
  assert.equal((await data('pending-close')).releaseAmount,10);
  await db.query("update charge_run_headers_cloud set status='completed' where id=$1",['pending-close-'+dates.yesterday]);
  await refresh('pending-close');assert.equal((await data('pending-close')).releaseAmount,40);
  await db.query("update charge_run_headers_cloud set status='reverted' where id=$1",['pending-close-'+dates.yesterday]);
  await refresh('pending-close');assert.equal((await data('pending-close')).releaseAmount,10,'Reverted daily charges are removed from the target');
  await route('manual-edit');await charge('manual-edit',dates.yesterday);await refresh('manual-edit');
  await db.query("update active_route_items_cloud set data=jsonb_set(data,'{releaseAmount}','22') where client_id='manual-edit'");
  await refresh('manual-edit');assert.equal((await data('manual-edit')).releaseAmount,22,'An explicit correction starts a new amount baseline');
  await refresh('manual-edit');assert.equal((await data('manual-edit')).releaseAmount,22);
  await route('duplicate-run');await charge('duplicate-run',dates.yesterday,30,'completed','first');
  await charge('duplicate-run',dates.yesterday,30,'completed','repair');await refresh('duplicate-run');
  assert.equal((await data('duplicate-run')).releaseAmount,40,'A repaired duplicate day is counted once');
  await route('no-charge-day');await refresh('no-charge-day');assert.equal((await data('no-charge-day')).releaseAmount,10,
    'Calendar gaps, including Sundays without a charge, do not invent rent');
  await route('first-sunday');await charge('first-sunday',dates.yesterday);await refresh('first-sunday');
  assert.equal((await data('first-sunday')).releaseAmount,40,'A configured Sunday counts when actually charged');
  await route('removed',{removedAt:pub});await charge('removed',dates.yesterday);await refresh('removed');
  assert.equal((await data('removed')).releaseAmount,10);
  await route('custody');await db.query("update active_route_items_cloud set in_custody=true where client_id='custody'");
  await charge('custody',dates.yesterday);await refresh('custody');assert.equal((await data('custody')).releaseAmount,10);
  await route('bank-early');await charge('bank-early',dates.yesterday);
  await db.query('insert into route_payment_reports values($1,$2,$3,$4,$5,$6,$7,$8)',
    ['bank',owner,'bank-early',pub,'confirmed',10,dates.before+'T18:00:00-05:00',null]);
  await refresh('bank-early');assert.equal((await data('bank-early')).removedReason,'paid');
  await route('bank-settled-later');await charge('bank-settled-later',dates.yesterday);
  const settledAt=dates.yesterday+'T09:00:00-05:00';
  await payment('bank-settled-later',10,settledAt);
  await db.query('insert into route_payment_reports values($1,$2,$3,$4,$5,$6,$7,$8)',
    ['settled-bank',owner,'bank-settled-later',pub,'confirmed',10,dates.before+'T18:00:00-05:00','bank-settled-later-'+settledAt]);
  await refresh('bank-settled-later');assert.equal((await data('bank-settled-later')).releaseAmount,10);
  assert.equal((await data('bank-settled-later')).removedReason,'paid',
    'A receipt reconciled the next day preserves its earlier bank confirmation without double counting');
  await db.query("select set_config('test.uid',$1,false)",[other]);await db.exec('set role authenticated');
  await assert.rejects(db.query('select public.refresh_daily_route_minimums($1,null)',[owner]),/acceso/);
  await assert.rejects(db.query('select * from route_daily_minimum_state'),/permission denied/);
  await db.exec('reset role;set role anon');await assert.rejects(db.query('select public.refresh_daily_route_minimums($1,null)',[owner]),/permission denied/);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as count from clients_cloud where data->>\'balance\'<>\'100\'')).rows[0].count,0,
    'Updating the route never generates financial charges or edits client balances');
  console.log('PASS daily route minimum: 10→40, cumulative days, partials, paid-before-day preservation, weekly exclusion, advances, closing status/reversal, manual edits, duplicates, custody, bank and owner permissions.');
} finally {await db.close();}
