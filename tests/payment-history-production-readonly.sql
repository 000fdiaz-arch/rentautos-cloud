-- Run with: supabase db query --remote=<verified-project> --yes --file tests/payment-history-production-readonly.sql
-- PostgreSQL itself enforces READ ONLY below; the CLI's SELECT-only parser does
-- not accept DO blocks or transaction statements even when they are read-only.
-- Uses existing actors and business rows. No fixtures or writes in production.
begin isolation level repeatable read read only;
set local statement_timeout = '90s';
do $test$
declare
  owner_id uuid;
  admin_id uuid;
  operator_id uuid;
  inactive_id uuid;
  today date := (now() at time zone 'America/Panama')::date;
  first_page jsonb;
  second_page jsonb;
  oldest_page jsonb;
  filtered_page jsonb;
  expected jsonb;
  expected_count bigint;
  started timestamptz;
  first_page_ms numeric;
  first_date text;
  oldest_date text;
begin
  select user_id into owner_id from public.payments_cloud group by user_id order by count(*) desc limit 1;
  select id into admin_id from public.user_profiles where is_active and role::text = 'admin' limit 1;
  select id into operator_id from public.user_profiles where is_active and role::text = 'operador' and data_owner_user_id = owner_id limit 1;
  select id into inactive_id from public.user_profiles where not is_active and data_owner_user_id = owner_id limit 1;
  if owner_id is null or admin_id is null or operator_id is null or inactive_id is null then
    raise exception 'Expected existing owner/admin/operator/inactive profiles for read-only RLS checks';
  end if;
  if exists (select 1 from pg_proc where oid in ('public.read_payment_history_page(uuid,date,jsonb,integer,integer)'::regprocedure,
    'public.read_payment_history_summary(uuid,date)'::regprocedure) and (
      (proname='read_payment_history_summary' and prosecdef) or
      (proname='read_payment_history_page' and not prosecdef) or
      provolatile <> 's' or has_function_privilege('anon',oid,'execute'))) then
    raise exception 'History RPC authorization or read-only metadata changed';
  end if;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  execute 'set local role authenticated';
  started := clock_timestamp();
  first_page := public.read_payment_history_page(owner_id,today,'{}',0,25);
  first_page_ms := extract(epoch from (clock_timestamp()-started))*1000;
  select count(*) into expected_count from public.payments_cloud where user_id = owner_id;
  if (first_page->>'total')::bigint <> expected_count or jsonb_array_length(first_page->'payments') <> least(25,expected_count) then
    raise exception 'First page is incomplete or count differs from original table';
  end if;
  select jsonb_agg(data) into expected from (select data from public.payments_cloud where user_id = owner_id
    order by data->>'dateApplied' desc, public.payment_history_receipt_key(data->>'receiptNumber'), data->>'createdAt', id limit 25) p;
  if first_page->'payments' <> expected then raise exception 'Paged rows or original financial fields differ'; end if;
  second_page := public.read_payment_history_page(owner_id,today,'{}',25,25);
  if exists (select 1 from jsonb_array_elements(first_page->'payments') a, jsonb_array_elements(second_page->'payments') b where a->>'id'=b->>'id') then
    raise exception 'Consecutive pages overlap';
  end if;
  select jsonb_agg(data) into expected from (select data from public.payments_cloud where user_id = owner_id
    order by data->>'dateApplied' desc, public.payment_history_receipt_key(data->>'receiptNumber'), data->>'createdAt', id limit 25 offset 25) p;
  if second_page->'payments' <> expected then raise exception 'Second page skips or changes receipts'; end if;
  oldest_page := public.read_payment_history_page(owner_id,today,'{"sort":"date","direction":"asc"}',0,25);
  select min(data->>'dateApplied') into oldest_date from public.payments_cloud where user_id = owner_id;
  first_date := first_page->'payments'->0->>'dateApplied';
  if oldest_page->'payments'->0->>'dateApplied' <> oldest_date then raise exception 'Old history cannot be reached'; end if;
  filtered_page := public.read_payment_history_page(owner_id,today,jsonb_build_object('clientId',first_page->'payments'->0->>'clientId'),0,25);
  select count(*) into expected_count from public.payments_cloud where user_id=owner_id and data->>'clientId'=first_page->'payments'->0->>'clientId';
  if (filtered_page->>'total')::bigint <> expected_count then raise exception 'Client filter differs from table'; end if;
  filtered_page := public.read_payment_history_page(owner_id,today,jsonb_build_object('columns',jsonb_build_object('receipt',first_page->'payments'->0->>'receiptNumber')),0,25);
  if not exists(select 1 from jsonb_array_elements(filtered_page->'payments') p where p->>'id'=first_page->'payments'->0->>'id') then
    raise exception 'Receipt lookup misses an existing receipt';
  end if;
  if (public.read_payment_history_page(owner_id,today,'{"search":"%'' OR true --"}',0,25)->>'total')::bigint <> 0 then
    raise exception 'Search input was not treated literally';
  end if;
  -- Existing shared operator must receive exactly the data authorized by RLS.
  perform set_config('request.jwt.claim.sub',operator_id::text,true);
  select count(*) into expected_count from public.payments_cloud where user_id=owner_id;
  if expected_count = 0 or (public.read_payment_history_page(owner_id,today,'{}',0,25)->>'total')::bigint <> expected_count then
    raise exception 'Shared operator access differs from existing RLS';
  end if;
  perform set_config('request.jwt.claim.sub',inactive_id::text,true);
  if (public.read_payment_history_page(owner_id,today,'{}',0,25)->>'total')::bigint <> 0 then
    raise exception 'Inactive actor accessed history';
  end if;
  perform set_config('request.jwt.claim.sub','',true);
  if (public.read_payment_history_page(owner_id,today,'{}',0,25)->>'total')::bigint <> 0 then
    raise exception 'Missing actor accessed history';
  end if;
  execute 'reset role';
  perform set_config('payment_history.test_report',jsonb_build_object(
    'passed',true,'readOnly',true,'checks',12,'totalPayments',(first_page->>'total')::bigint,
    'pageSize',jsonb_array_length(first_page->'payments'),'authenticatedFirstPageMs',round(first_page_ms,2),
    'oldHistoryReachable',oldest_date < first_date,'financialFieldsIdentical',true,'rlsVerified',true)::text,true);
end
$test$;
select current_setting('payment_history.test_report')::jsonb result;
commit;
