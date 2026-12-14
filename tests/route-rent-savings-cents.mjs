import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {chromium} from 'playwright';

async function loadModule(file) {
 const output=await build({entryPoints:[file],bundle:true,write:false,platform:'node',format:'cjs',define:{'import.meta.env':'{}'}});
 const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);return module.exports;
}
const rules=await loadModule('src/routeReviewRules.ts');
const {localRoutePaymentSnapshots}=await loadModule('src/pages/receivablesV21/routePaymentReviewLocal.ts');
const day='2026-12-14',pub=day+'T12:00:00Z',at=day+'T13:00:00Z';
const item={clientId:'c28',unitId:'C28',clientName:'Cliente de prueba',publishedAt:pub,routeStartedAt:pub,releaseAmount:71,routeAssignment:'PTY'};
const report={id:'report',client_id:'c28',published_at:pub,snapshot:item,amount:22.28,method:'bank',cash_amount:0,bank_amount:22.28,confirmed_cash_amount:0,confirmed_bank_amount:22.28,confirmed_bank_received_amount:22.28,confirmed_bank_savings_amount:0,status:'confirmed',bank_confirmed_visually_at:at,bank_settled_payment_id:null,reported_at:at};
const rent=(payments,reports)=>rules.routeRentAmountForDay(payments,item,day,rules.buildRouteReviewIndex(payments,reports));
assert.equal(rent([],[report]),22);assert.equal(item.releaseAmount-rent([],[report]),49);
assert.equal(rent([],[report,{...report,id:'second',confirmed_bank_amount:48.72}]),70,'Savings fractions from different transfers cannot combine into rent');
const receipt={id:'receipt',clientId:'c28',clientUnit:'C28',dateApplied:day,createdAt:at,amountReceived:22.28,appliedToRent:22,centavosAhorro:.28,paymentMethod:'ACH Express'};
assert.equal(rent([receipt],[{...report,bank_settled_payment_id:'receipt'}]),22,'Settling must not count a transfer twice');
assert.equal(rent([{...receipt,appliedToRent:21.5}],[{...report,bank_settled_payment_id:'receipt'}]),21.5,'Preserve actual receipt allocations rather than truncating applied rent');
assert.equal(rent([],[{...report,confirmed_bank_amount:22,confirmed_bank_received_amount:22.28,confirmed_bank_savings_amount:.28}]),22,'Explicit extra bank savings must not be subtracted a second time');
const local=localRoutePaymentSnapshots([item],[],[report],{},new Date(day+'T15:00:00Z'))[0];
assert.equal(local.rentPaidToday,22);assert.equal(local.remainingAmount,49);
assert.equal(local.amounts.receivedToday,22.28);assert.equal(local.amounts.rentFromTodayPayments,22);

const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111';
const migration=fs.readFileSync('supabase/migrations/20261214000100_route_rent_excludes_savings_cents.sql','utf8');
assert.equal(migration,fs.readFileSync('supabase/153-route-rent-excludes-savings-cents.sql','utf8'));
try {
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid()returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function public.can_confirm_route_bank_payment(uuid)returns boolean language sql as $$select auth.uid()='${owner}'::uuid$$;
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,in_custody boolean default false,custody_since timestamptz,custody_changed_at timestamptz,custody_changed_by uuid,custody_history jsonb default '[]',updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.payments_cloud(user_id uuid,id text,data jsonb,created_at timestamptz default now(),updated_at timestamptz default now(),primary key(user_id,id));
 create table public.route_payment_reports(id uuid primary key,user_id uuid,client_id text,published_at text,snapshot jsonb,amount numeric,method text,cash_amount numeric default 0,bank_amount numeric default 0,confirmed_cash_amount numeric default 0,confirmed_bank_amount numeric default 0,confirmed_bank_received_amount numeric default 0,confirmed_bank_savings_amount numeric default 0,bank_confirmed_visually_at timestamptz,bank_confirmed_visually_by uuid,bank_settled_payment_id text,confirmed_payment_id text,status text default 'review',confirmed_at timestamptz,reported_at timestamptz default now());
 create table public.route_report_payment_links(report_id uuid,user_id uuid,payment_id text,method text);
 create table public.cxc_v21_route_payment_decisions(user_id uuid,client_id text,published_at text,seen_events jsonb default '{}',history jsonb default '[]',updated_at timestamptz default now());
 create table public.clients_cloud(user_id uuid,id text,data jsonb);
 insert into public.clients_cloud values('${owner}','c28','{"balance":71,"savings":5}');
 set test.uid='${owner}';`);
 await db.exec(migration);await db.exec(migration);
 const time=(await db.query("select now()-interval '1 hour' as publication,to_char(now() at time zone 'America/Panama','YYYY-MM-DD') as day")).rows[0];
 const publication=new Date(time.publication).toISOString();
 await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,'c28',{...item,publishedAt:publication,routeStartedAt:publication}]);
 const ids=['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc','dddddddd-dddd-4ddd-8ddd-dddddddddddd'];
 async function confirm(id,amount) {
  await db.query("insert into public.route_payment_reports(id,user_id,client_id,published_at,snapshot,amount,method,bank_amount)values($1,$2,'c28',$3,$4,$5,'bank',$5)",[id,owner,publication,item,amount]);
  return (await db.query('select public.confirm_route_bank_report($1) as result',[id])).rows[0].result;
 }
 const snapshot=async()=>(await db.query('select public.cxc_v21_route_payment_snapshot($1,$2,$3) as result',[owner,'c28',publication])).rows[0].result;
 const first=await confirm(ids[0],22.28);assert.equal(first.outcome,'decision');assert.equal(Number(first.confirmedAmount),22);
 let review=await snapshot();assert.equal(review.rentPaidToday,22);assert.equal(review.remainingAmount,49);
 assert.equal(review.amounts.receivedToday,22.28);assert.equal(review.amounts.rentFromTodayPayments,22);
 const second=await confirm(ids[1],48.72);assert.equal(second.outcome,'decision');assert.equal(Number(second.confirmedAmount),70);
 review=await snapshot();assert.equal(review.remainingAmount,1);assert.equal(review.amounts.receivedToday,71);assert.equal(review.amounts.rentFromTodayPayments,70);
 const gross=(await db.query('select sum(confirmed_bank_received_amount)as total from public.route_payment_reports')).rows[0].total;
 assert.equal(Number(gross),71,'Bank gross amounts are preserved for reconciliation');
 assert.equal((await db.query('select count(*)::int as count from public.payments_cloud')).rows[0].count,0,'Visual confirmation must not manufacture receipts');
 await db.query('insert into public.payments_cloud values($1,$2,$3,now(),now())',[owner,'receipt',{...receipt,dateApplied:time.day,createdAt:new Date().toISOString()}]);
 await db.query('update public.route_payment_reports set bank_settled_payment_id=$1 where id=$2',['receipt',ids[0]]);
 review=await snapshot();assert.equal(review.rentPaidToday,70);assert.equal(review.remainingAmount,1);
 await db.query("update public.payments_cloud set data=jsonb_set(data,'{appliedToRent}','21.5') where id='receipt'");
 review=await snapshot();assert.equal(review.rentPaidToday,69.5);assert.equal(review.remainingAmount,1.5);
 assert.deepEqual((await db.query('select data from public.clients_cloud')).rows[0].data,{balance:71,savings:5});
 const almost=await confirm(ids[2],1.28);assert.equal(almost.outcome,'decision');assert.equal(Number(almost.confirmedAmount),70.5,'The server must use the settled receipt allocation rather than its gross transfer');
 const final=await confirm(ids[3],1);assert.equal(final.outcome,'removed');assert.equal(Number(final.confirmedAmount),71.5);
 await db.exec("set test.uid=''");await assert.rejects(db.query('select public.confirm_route_bank_report($1)',[ids[0]]),/Solo el administrador/);
} finally {await db.close();}

const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import Card from './src/pages/RouteCollectionCard';import{routeRentAmountForDay,buildRouteReviewIndex}from './src/routeReviewRules';import './src/styles.css';
const item=${JSON.stringify(item)},report=${JSON.stringify(report)},noop=()=>{};
const paid=routeRentAmountForDay([],item,'${day}',buildRouteReviewIndex([],[report]));
createRoot(document.getElementById('root')).render(<Card {...{item,view:'partial',paidRent:paid,balance:71,travelFundBalance:0,canRemove:true,canEdit:false,canReport:false,zoneOptions:[],routeOptions:[],bankNotices:[],elapsedNow:Date.parse('${at}'),onKeep:noop,onRemove:noop,onZone:noop,onSaveZone:noop}}/>);`;
const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.svg':'dataurl','.png':'dataurl'}});
const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
const server=http.createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end('<style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch();
try {
 const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByText('Pagó $22.00',{exact:true}).waitFor();await page.getByText('Faltan $49.00 para liberar',{exact:true}).waitFor();
 assert.equal(await page.getByText('Pagó $22.28',{exact:true}).count(),0);assert.deepEqual(errors,[]);
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
console.log('PASS C28: 22.28 received / 22 rent / 49 pending in Ruta and CxC; per-transfer savings, real receipt allocations, no double count, release threshold, permissions and rendered card.');
