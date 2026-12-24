import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Generates a guarded transaction; this script itself never contacts a database.
// Apply only this file, rather than pushing unrelated pending migrations.
const fastPaths = process.argv.includes('--fast-paths');
const summaryFix = process.argv.includes('--summary-fix');
const filterFix = process.argv.includes('--filter-fix');
const version = filterFix ? '20261201000400' : summaryFix ? '20261201000300' : fastPaths ? '20261201000200' : '20261201000100';
const name = filterFix ? 'payment_history_filtered_read_scope' : summaryFix ? 'payment_history_summary_invoker_fast_path' : fastPaths ? 'payment_history_read_indexes' : 'payment_history_pagination';
const source = fs.readFileSync(filterFix ? 'supabase/145-payment-history-filtered-read-scope.sql' : summaryFix ? 'supabase/144-payment-history-summary-invoker-fast-path.sql' : fastPaths ? 'supabase/143-payment-history-read-indexes.sql' : 'supabase/142-payment-history-pagination.sql', 'utf8');
const versioned = fs.readFileSync(`supabase/migrations/${version}_${name}.sql`, 'utf8');
if (source !== versioned) throw new Error('Migration copies differ');
const body = source.slice(source.indexOf('begin;') + 6, source.lastIndexOf('commit;'));
const sha256 = createHash('sha256').update(source).digest('hex');
const snapshot = `select jsonb_build_object(
  'payments', (select jsonb_build_object('count', count(*), 'hash', md5(coalesce(string_agg(md5(to_jsonb(p)::text), '' order by user_id, id), ''))) from public.payments_cloud p),
  'clients', (select jsonb_build_object('count', count(*), 'hash', md5(coalesce(string_agg(md5(to_jsonb(c)::text), '' order by user_id, id), ''))) from public.clients_cloud c),
  'receiptSequences', (select md5(coalesce(string_agg(md5(to_jsonb(s)::text), '' order by user_id), '')) from public.receipt_sequences_cloud s),
  'dailyAttention', (select md5(coalesce(string_agg(md5(to_jsonb(a)::text), '' order by user_id), '')) from public.daily_payment_attention_cloud a),
  'policies', (select md5(coalesce(jsonb_agg(p order by tablename, policyname)::text, '')) from pg_policies p where schemaname = 'public' and tablename in ('payments_cloud','clients_cloud','daily_payment_attention_cloud')),
  'tableGrants', (select md5(coalesce(jsonb_agg(g order by table_name, grantee, privilege_type)::text, '')) from information_schema.role_table_grants g where table_schema = 'public' and table_name in ('payments_cloud','clients_cloud','daily_payment_attention_cloud')),
  'triggers', (select md5(coalesce(jsonb_agg(pg_get_triggerdef(t.oid) order by t.tgrelid, t.tgname)::text, '')) from pg_trigger t where t.tgrelid in ('public.payments_cloud'::regclass,'public.clients_cloud'::regclass,'public.daily_payment_attention_cloud'::regclass)),
  'rls', (select jsonb_agg(jsonb_build_object('table', relname, 'enabled', relrowsecurity, 'forced', relforcerowsecurity) order by relname) from pg_class where oid in ('public.payments_cloud'::regclass,'public.clients_cloud'::regclass,'public.daily_payment_attention_cloud'::regclass))
)`;
const sql = `-- Generated from migration SHA256 ${sha256}.
-- Repeatable read excludes concurrent business activity from the comparison,
-- while any change made by this transaction would still be visible and rejected.
begin isolation level repeatable read;
set local statement_timeout = '90s';
create or replace function pg_temp.payment_history_integrity_snapshot() returns jsonb language sql as $integrity$ ${snapshot} $integrity$;
create temporary table payment_history_integrity_before on commit drop as select pg_temp.payment_history_integrity_snapshot() snapshot;
${body}
do $guard$
begin
  if pg_temp.payment_history_integrity_snapshot() is distinct from (select snapshot from payment_history_integrity_before) then
    raise exception 'History migration changed financial data or existing access rules; rolling back';
  end if;
  insert into supabase_migrations.schema_migrations(version, name, statements)
  values ('${version}', '${name}', array[$migration_source$${source}$migration_source$])
  on conflict (version) do nothing;
end
$guard$;
select jsonb_build_object('migration', '${version}', 'sourceSha256', '${sha256}', 'dataUnchanged', true,
  'snapshot', snapshot, 'indexValid', (select indisvalid from pg_index where indexrelid = 'public.payments_cloud_history_date_receipt_idx'::regclass)) result
from payment_history_integrity_before;
commit;
`;
const output = path.resolve('tmp/payment-history-release/apply-guarded.sql');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, sql);
console.log(JSON.stringify({ output, sha256, changesFinancialRows: false }));
