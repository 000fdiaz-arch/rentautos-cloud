-- Additional read indexes and summary paths validated against the live dataset.
-- Existing payment/client rows, triggers, grants and RLS policies stay intact.
begin;
set local lock_timeout = '3s';
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function public.payment_history_search_pattern(p_text text)
returns text language sql immutable strict parallel safe
set search_path = public, pg_temp
as $$ select '%' || replace(replace(replace(lower(btrim(p_text)), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_') || '%' $$;

create index if not exists payments_cloud_history_text_search_idx on public.payments_cloud using gin (
  (lower(data->>'clientUnit')) extensions.gin_trgm_ops,
  (lower(data->>'clientName')) extensions.gin_trgm_ops,
  (lower(data->>'receiptNumber')) extensions.gin_trgm_ops);
create index if not exists payments_cloud_history_pending_idx on public.payments_cloud(user_id)
where data->>'receiptDeliveryStatus' = 'pending';
create index if not exists payments_cloud_history_group_idx on public.payments_cloud
(user_id, (upper(substring(btrim(data->>'clientUnit') from '^[A-Za-z]+'))));
create index if not exists payments_cloud_history_oldest_idx on public.payments_cloud
(user_id, (data->>'dateApplied') asc, public.payment_history_receipt_key(data->>'receiptNumber'), (data->>'createdAt'), id);

create or replace function public.read_payment_history_page(
  p_user_id uuid, p_today date, p_filters jsonb default '{}', p_offset integer default 0, p_limit integer default 25
)
returns jsonb language plpgsql stable security invoker
set search_path = public, pg_temp
as $$
declare
  v_where text := 'p.user_id = $1';
  v_order text;
  v_column text;
  v_field text;
  v_value text;
  v_total bigint;
  v_rows jsonb;
  v_direction text := case when p_filters->>'direction' = 'asc' then ' asc' else ' desc' end;
  v_receipt text := 'public.payment_history_receipt_key(p.data->>''receiptNumber'')';
  v_tie text := ', public.payment_history_receipt_key(p.data->>''receiptNumber'') asc, p.data->>''createdAt'' asc, p.id asc';
begin
  if coalesce(p_filters->>'clientId', 'all') <> 'all' then
    v_where := v_where || ' and p.data->>''clientId'' = $2->>''clientId''';
  end if;
  if coalesce(btrim(p_filters->>'search'), '') <> '' then
    v_where := v_where || ' and (lower(p.data->>''clientUnit'') like public.payment_history_search_pattern($2->>''search'') or lower(p.data->>''clientName'') like public.payment_history_search_pattern($2->>''search''))';
  end if;
  if coalesce(p_filters->>'group', 'all') <> 'all' then
    v_where := v_where || ' and upper(substring(btrim(p.data->>''clientUnit'') from ''^[A-Za-z]+'')) = $2->>''group''';
  end if;
  if p_filters->>'delivery' = 'pending' then
    v_where := v_where || ' and p.data->>''receiptDeliveryStatus'' = ''pending''';
  elsif p_filters->>'delivery' = 'sent' then
    v_where := v_where || ' and p.data->>''receiptDeliveryStatus'' is distinct from ''pending''';
  end if;
  if coalesce(p_filters->>'dateFrom', '') <> '' then
    v_where := v_where || ' and p.data->>''dateApplied'' >= $2->>''dateFrom''';
  end if;
  if coalesce(p_filters->>'dateTo', '') <> '' then
    v_where := v_where || ' and p.data->>''dateApplied'' <= $2->>''dateTo''';
  end if;
  if p_filters->>'noCents' = 'true' then
    v_where := v_where || ' and p.data->>''dateApplied'' = $3::text
      and p.data->>''paymentMethod'' in (''ACH Express'', ''Deposito Bancario'', ''Transferencia Bancaria'')
      and mod(abs(round(coalesce((p.data->>''amountReceived'')::numeric, 0) * 100)), 100) = 0';
    v_where := v_where || case when p_filters->>'attention' = 'called' then ' and ' else ' and not ' end ||
      'exists (select 1 from public.daily_payment_attention_cloud a where a.user_id = $1 and a.work_date = $3 and p.id = any(a.payment_ids))';
  end if;
  -- User input is always bound as a parameter; only whitelisted SQL expressions
  -- enter the query. Only active filters format currency or compute installments.
  foreach v_field in array array['receipt','date','unit','client','amount','applied','savings','installments','method'] loop
    v_value := btrim(p_filters->'columns'->>v_field);
    if coalesce(v_value, '') = '' then continue; end if;
    v_column := case v_field
      when 'receipt' then 'p.data->>''receiptNumber'''
      when 'date' then 'p.data->>''dateApplied'''
      when 'unit' then 'p.data->>''clientUnit'''
      when 'client' then 'p.data->>''clientName'''
      when 'method' then 'p.data->>''paymentMethod'''
      when 'installments' then '(case when public.payment_history_installments(p.data) > 0 then ''-'' || public.payment_history_installments(p.data)::text else ''-'' end)'
      else 'p.data->>' || quote_literal(case v_field when 'amount' then 'amountReceived' when 'applied' then 'appliedToRent' else 'centavosAhorro' end) end;
    if v_field in ('amount','applied','savings') then
      v_column := format('(to_char((%s)::numeric, ''FM999999999999990.00'') || '' $'' || to_char((%s)::numeric, ''FM999,999,999,999,990.00''))', v_column, v_column);
    end if;
    if v_field in ('receipt','unit','client') then
      v_where := v_where || format(' and lower(%s) like public.payment_history_search_pattern($2->''columns''->>%L)', v_column, v_field);
    else
      v_where := v_where || format(' and strpos(lower(%s), lower(btrim($2->''columns''->>%L))) > 0', v_column, v_field);
    end if;
  end loop;
  v_order := case p_filters->>'sort'
    when 'receipt' then v_receipt || v_direction || ', p.data->>''createdAt''' || v_direction || ', p.id' || v_direction
    when 'unit' then 'p.data->>''clientUnit''' || v_direction || v_tie
    when 'client' then 'p.data->>''clientName''' || v_direction || v_tie
    when 'amount' then '(p.data->>''amountReceived'')::numeric' || v_direction || v_tie
    when 'applied' then '(p.data->>''appliedToRent'')::numeric' || v_direction || v_tie
    when 'savings' then '(p.data->>''centavosAhorro'')::numeric' || v_direction || v_tie
    when 'installments' then 'public.payment_history_installments(p.data)' || v_direction || v_tie
    when 'method' then 'p.data->>''paymentMethod''' || v_direction || v_tie
    else 'p.data->>''dateApplied''' || v_direction || v_tie end;
  execute 'select count(*) from public.payments_cloud p where ' || v_where
    into v_total using p_user_id, p_filters, p_today;
  execute 'select coalesce(jsonb_agg(page.data), ''[]''::jsonb) from
    (select p.data from public.payments_cloud p where ' || v_where || ' order by ' || v_order || ' limit $4 offset $5) page'
    into v_rows using p_user_id, p_filters, p_today, least(100, greatest(1, coalesce(p_limit,25))), greatest(0, coalesce(p_offset,0));
  return jsonb_build_object('payments', v_rows, 'total', v_total);
end
$$;


create or replace function public.read_payment_history_summary(p_user_id uuid, p_today date)
returns jsonb language sql stable security invoker
set search_path = public, pg_temp
as $$
  with totals as materialized (
    select count(*) n from public.payments_cloud where user_id = p_user_id
  ), pending as materialized (
    select count(*) n from public.payments_cloud where user_id = p_user_id and data->>'receiptDeliveryStatus' = 'pending'
  ), attention as materialized (
    select payment_ids from public.daily_payment_attention_cloud where user_id = p_user_id and work_date = p_today
  ), today as materialized (
    select id from public.payments_cloud where user_id = p_user_id and data->>'dateApplied' = p_today::text
      and data->>'paymentMethod' in ('ACH Express','Deposito Bancario','Transferencia Bancaria')
      and mod(abs(round(coalesce((data->>'amountReceived')::numeric,0)*100)),100) = 0
  )
  select jsonb_build_object(
    'pending', (select n from pending),
    'sent', (select n from totals) - (select n from pending),
    'noCentsTotal', (select count(*) from today),
    'noCentsCalled', (select count(*) from today where id = any(coalesce((select payment_ids from attention), '{}'::text[]))),
    'groups', (select coalesce(jsonb_agg(code order by code),'[]'::jsonb) from unnest(array['A','B','C','D','T']) g(code)
      where exists(select 1 from public.payments_cloud p where p.user_id = p_user_id
        and upper(substring(btrim(p.data->>'clientUnit') from '^[A-Za-z]+')) = g.code))
  )
$$;
notify pgrst, 'reload schema';
commit;
