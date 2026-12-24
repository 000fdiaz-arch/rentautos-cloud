import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import vm from 'node:vm';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const migration = readFileSync('supabase/142-payment-history-pagination.sql', 'utf8');
const fastPaths = readFileSync('supabase/143-payment-history-read-indexes.sql', 'utf8');
const summaryFix = readFileSync('supabase/144-payment-history-summary-invoker-fast-path.sql', 'utf8');
const filterFix = readFileSync('supabase/145-payment-history-filtered-read-scope.sql','utf8');
assert.equal(filterFix,readFileSync('supabase/migrations/20261201000400_payment_history_filtered_read_scope.sql','utf8'));
assert.equal(summaryFix,readFileSync('supabase/migrations/20261201000300_payment_history_summary_invoker_fast_path.sql','utf8'));
assert.equal(fastPaths,readFileSync('supabase/migrations/20261201000200_payment_history_read_indexes.sql','utf8'));
assert.equal(migration, readFileSync('supabase/migrations/20261201000100_payment_history_pagination.sql', 'utf8'));
const fixture = JSON.parse(readFileSync('tests/fixtures/startup-read-permissions.json', 'utf8'));
const policy = JSON.parse(readFileSync('tests/fixtures/startup-payment-read-policy.json', 'utf8'));
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const db = new PGlite({ extensions: { pg_trgm } });
try {
  await db.exec(`create role authenticated; create role anon; create role service_role;
    create schema auth; create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
    grant usage on schema public,auth to authenticated,anon;
    create type public.app_role as enum('admin','operador','lectura','buscador');
    create table public.user_profiles(id uuid primary key,role public.app_role,is_active boolean,data_owner_user_id uuid,permissions jsonb);
    create table public.clients_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    create table public.payments_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz,primary key(user_id,id));
    create table public.daily_payment_attention_cloud(user_id uuid,work_date date,payment_ids text[]);
    alter table public.payments_cloud enable row level security;
    alter table public.daily_payment_attention_cloud enable row level security;
    grant select on public.payments_cloud,public.daily_payment_attention_cloud to authenticated;`);
  for (const name of ['default_screen_permissions','current_data_owner_user_id','has_role','current_user_screen_permissions','current_user_can_view_screen','can_access_owner_data','can_view_owner_screen']) {
    await db.exec(fixture.functions.find(f => f.name === name).definition);
  }
  await db.exec(`create policy ${policy.policyname} on public.payments_cloud for select to authenticated using(${policy.qual});
    create policy attention_read on public.daily_payment_attention_cloud for select to authenticated using((select public.can_view_owner_screen(user_id,'payments')));`);
  await db.exec(readFileSync('supabase/134-startup-payment-read-rls-fast-path.sql','utf8'));
  for (const [n,role,active,owner] of [[1,'operador',true,2],[2,'operador',true,null],[4,'admin',true,null],[6,'admin',false,null],[7,'lectura',true,2],[9,'buscador',true,2]]) {
    await db.query('insert into public.user_profiles values($1,$2,$3,$4,null)',[uid(n),role,active,owner ? uid(owner) : null]);
  }
  await db.exec(`insert into public.payments_cloud select '${uid(2)}', 'p-'||n,
    jsonb_build_object('id','p-'||n,'receiptNumber','REC-'||n,'clientId','c-'||(n%3),
    'clientUnit',case when n%2=0 then 'A01' else 'B02' end,'clientName',case when n%2=0 then 'Cliente Álvarez' else 'Otro cliente' end,
    'dateApplied',case when n<=1000 then '2026-12-01' else '2025-01-01' end,'createdAt','2026-12-01T12:00:00Z',
    'paymentMethod','ACH Express','amountReceived',case when n%2=0 then 1234.00 else 28.46 end,
    'appliedToRent',28,'centavosAhorro',0.46,'installmentsDeducted',1,
    'balanceBefore',56,'balanceAfter',28,'savingsBefore',0,'savingsAfter',0.46,
    'receiptDeliveryStatus',case when n%2=0 then 'pending' else 'sent' end),now() from generate_series(1,1301)n;
    insert into public.payments_cloud values('${uid(3)}','foreign','{"id":"foreign","receiptNumber":"REC-9999","dateApplied":"2026-12-01"}',now());
    insert into public.clients_cloud values('${uid(2)}','c-0','{"balance":99,"savings":44,"installmentsPaid":20}');
    insert into public.daily_payment_attention_cloud values('${uid(2)}','2026-12-01',array['p-2','p-4']);`);
  const snapshot = async () => (await db.query(`select jsonb_build_object(
    'payments',(select jsonb_agg(p order by user_id,id) from public.payments_cloud p),
    'clients',(select jsonb_agg(c order by user_id,id) from public.clients_cloud c),
    'attention',(select jsonb_agg(a) from public.daily_payment_attention_cloud a),
    'policies',(select jsonb_agg(p order by tablename,policyname) from pg_policies p where tablename in ('payments_cloud','clients_cloud','daily_payment_attention_cloud')),
    'grants',(select jsonb_agg(g order by table_name,grantee,privilege_type) from information_schema.role_table_grants g where table_name in ('payments_cloud','clients_cloud','daily_payment_attention_cloud'))) state`)).rows[0].state;
  const before = await snapshot();
  await db.exec(migration);
  await db.exec(fastPaths);
  await db.exec(summaryFix);
  await db.exec(filterFix);
  const rulesSource=readFileSync('src/pages/payments/paymentRules.ts','utf8');
  const rulesTree=ts.createSourceFile('paymentRules.ts',rulesSource,ts.ScriptTarget.Latest,true);
  const ruleNames=['getInstallmentsFromAdvance','getInstallmentsTotalInPayment'];
  const ruleCode=rulesTree.statements.filter(node=>ts.isFunctionDeclaration(node)&&ruleNames.includes(node.name?.text)).map(node=>node.getText(rulesTree)).join('\n');
  const rules={exports:{}};
  vm.runInNewContext(ts.transpileModule(ruleCode,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,rules);
  for(const item of [{installmentsDeducted:2},{installmentsTotalInPayment:0},{installmentsTotalInPayment:4},
    {installmentsTotalInPayment:-1,installmentsFromDebt:2,installmentsFromAdvance:3},
    {installmentsDeducted:2,advanceApplied:56,rentAmount:28},
    {installmentsFromDebt:-2,installmentsFromAdvance:1},
    {installmentsTotalInPayment:1.5,installmentsFromDebt:2,installmentsFromAdvance:1.5,advanceApplied:84,rentAmount:28}]) {
    const actual=(await db.query('select public.payment_history_installments($1)::float8 n',[item])).rows[0].n;
    assert.equal(actual,rules.exports.getInstallmentsTotalInPayment(item),'Displayed installment filters use the existing calculation');
  }
  assert.deepEqual(await snapshot(), before, 'Migration must not change rows, policies or table grants');
  const page = async (filters={},offset=0,limit=25,owner=2) => (await db.query("select public.read_payment_history_page($1,'2026-12-01',$2,$3,$4) result",[uid(owner),filters,offset,limit])).rows[0].result;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid(1)]);
  await db.exec('set role authenticated');
  const first = await page();
  assert.equal(first.total,1301);
  assert.equal(first.payments.length,25);
  assert.deepEqual(first.payments.map(p=>p.id),Array.from({length:25},(_,n)=>`p-${n+1}`),'REC-9 must precede REC-10 within the same day');
  assert.equal(first.payments[0].balanceBefore,56);
  const all=[];
  for(let offset=0;offset<1301;offset+=100) all.push(...(await page({},offset,100)).payments);
  assert.equal(new Set(all.map(p=>p.id)).size,1301,'All old receipts remain reachable, no gaps/duplicates');
  assert.equal((await page({dateFrom:'2025-01-01',dateTo:'2025-01-01'})).total,301);
  assert.equal((await page({clientId:'c-1'})).total,434);
  assert.equal((await page({search:'Álvarez'})).total,650);
  assert.equal((await page({group:'B'})).total,651);
  assert.equal((await page({delivery:'pending'})).total,650);
  assert.equal((await page({delivery:'sent'})).total,651);
  assert.equal((await page({noCents:true,attention:'called'})).total,2);
  assert.equal((await page({noCents:true,attention:'pending'})).total,498);
  assert.equal((await page({columns:{amount:'$1,234.00'}})).total,650);
  assert.equal((await page({columns:{applied:'28.00',savings:'0.46',installments:'-1',method:'express'}})).total,1301);
  for(const [field,value,total] of [['receipt','REC-1301',1],['date','2025',301],['unit','a01',650],['client','Otro',651]]) {
    assert.equal((await page({columns:{[field]:value}})).total,total);
  }
  assert.equal((await page({search:"%' OR true --"})).total,0,'Search is literal and cannot inject SQL');
  assert.equal((await page({search:'%'})).total,0,'Percent is a literal search character');
  for(const sort of ['receipt','date','unit','client','amount','applied','savings','installments','method']) {
    for(const direction of ['asc','desc']) assert.equal((await page({sort,direction})).payments.length,25);
  }
  assert.equal((await page({sort:'receipt',direction:'desc'})).payments[0].id,'p-1301');
  const summary=(await db.query("select public.read_payment_history_summary($1,'2026-12-01') result",[uid(2)])).rows[0].result;
  assert.deepEqual(summary,{pending:650,sent:651,noCentsTotal:500,noCentsCalled:2,groups:['A','B']});
  let localCombinationChecks=0,positivePending=0,positiveSent=0;
  for(const clientId of ['c-0','c-1','c-2']) {
    for(const [from,to] of [['',''],['2026-12-01','2026-12-01'],['2025-01-01','2025-01-01'],
      ['2025-01-01','2026-12-01'],['2026-12-02','2026-12-03'],['','2025-12-31'],['2026-12-01',''],['2026-12-02','2026-12-01']]) {
      for(const delivery of ['all','pending','sent']) {
        const direct=(await db.query(`select count(*)::integer n from public.payments_cloud where user_id=$1 and data->>'clientId'=$2
          and ($3='' or data->>'dateApplied'>=$3) and ($4='' or data->>'dateApplied'<=$4)
          and ($5='all' or ($5='pending' and data->>'receiptDeliveryStatus'='pending') or ($5='sent' and data->>'receiptDeliveryStatus' is distinct from 'pending'))`,
          [uid(2),clientId,from,to,delivery])).rows[0].n;
        const result=await page({clientId,dateFrom:from,dateTo:to,delivery});
        assert.equal(result.total,direct,'Client/date/state combinations must match direct RLS, including real pending fixtures');
        assert.equal(result.payments.length,Math.min(25,direct));
        localCombinationChecks++;
        if(direct>0&&delivery==='pending')positivePending++;
        if(direct>0&&delivery==='sent')positiveSent++;
      }
    }
  }
  assert.ok(positivePending>0&&positiveSent>0,'Both nonempty pending and sent combinations must be exercised');
  mkdirSync('tmp/payment-history-multiclient',{recursive:true});
  writeFileSync('tmp/payment-history-multiclient/local-positive-state-results.json',JSON.stringify({passed:true,syntheticDataOnly:true,
    clients:3,dateWindows:8,states:3,checks:localCombinationChecks,positivePendingCases:positivePending,positiveSentCases:positiveSent},null,2));
  await db.exec('reset role');
  for(const actor of [0,1,2,4,6,7,8,9]) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor ? uid(actor) : '']);
    await db.exec('set role authenticated');
    try { for(const owner of [2,3]) {
      const direct=(await db.query('select count(*)::integer n from public.payments_cloud where user_id=$1',[uid(owner)])).rows[0].n;
      assert.equal((await page({},0,25,owner)).total,direct,`Existing RLS must apply for actor ${actor}, owner ${owner}`);
      const stats=(await db.query("select public.read_payment_history_summary($1,'2026-12-01') result",[uid(owner)])).rows[0].result;
      assert.equal(stats.pending+stats.sent,direct,`Summary RLS must apply for actor ${actor}, owner ${owner}`);
      for(const [filters,condition] of [
        [{clientId:'c-1',dateFrom:'2026-12-01',dateTo:'2026-12-01'},"data->>'clientId'='c-1' and data->>'dateApplied'='2026-12-01'"],
        [{delivery:'pending'},"data->>'receiptDeliveryStatus'='pending'"],
        [{group:'B'},"upper(substring(btrim(data->>'clientUnit') from '^[A-Za-z]+'))='B'"],
        [{search:'Álvarez'},"lower(data->>'clientName') like '%álvarez%'"],
        [{noCents:true,attention:'called'},"data->>'dateApplied'='2026-12-01' and data->>'paymentMethod'='ACH Express' and mod(abs(round((data->>'amountReceived')::numeric*100)),100)=0 and exists(select 1 from public.daily_payment_attention_cloud a where a.user_id=$1 and a.work_date='2026-12-01' and payments_cloud.id=any(a.payment_ids))"]
      ]) {
        const expected=(await db.query('select count(*)::integer n from public.payments_cloud where user_id=$1 and '+condition,[uid(owner)])).rows[0].n;
        const result=await page(filters,0,25,owner);
        assert.equal(result.total,expected,`Filtered RPC must preserve RLS for actor ${actor}, owner ${owner}, ${JSON.stringify(filters)}`);
        for(const row of result.payments) {
          const original=(await db.query('select data from public.payments_cloud where user_id=$1 and id=$2',[uid(owner),row.id])).rows[0];
          assert.deepEqual(row,original?.data,'Filtered receipt must remain visible under direct RLS with every field unchanged');
        }
      }
    }} finally {await db.exec('reset role');}
  }
  assert.deepEqual(await snapshot(),before,'Reads leave balances, installments, savings, receipts and permissions unchanged');
  assert.deepEqual((await db.query("select prosecdef,provolatile,has_function_privilege('anon',oid,'execute') anon_execute from pg_proc where proname in ('read_payment_history_page','read_payment_history_summary') order by proname")).rows,
    [{prosecdef:true,provolatile:'s',anon_execute:false},{prosecdef:false,provolatile:'s',anon_execute:false}]);
  console.log('PASS history SQL: bounded pages, all 1301 receipts, natural order, all filters/sorts, literal search, eight RLS contexts; migration and queries preserve all financial rows, policies and table grants.');
} finally { await db.close(); }
