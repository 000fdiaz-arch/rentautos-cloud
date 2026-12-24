-- Real client/date regression and filter matrix, under existing authenticated
-- users. Only SELECTs/session settings are executed in a READ ONLY transaction.
begin isolation level repeatable read read only;
set local statement_timeout='90s';
do $setup$
declare
  owner_id uuid;
  client_id text;
  sample jsonb;
  cases jsonb;
  item jsonb;
  cases_with_counts jsonb := '[]';
  n bigint;
  field text;
  direction text;
begin
  select user_id into owner_id from public.payments_cloud group by user_id order by count(*) desc limit 1;
  select id into client_id from public.clients_cloud where user_id=owner_id and data->>'unitId'='D04' limit 1;
  if client_id is null then raise exception 'D04 regression client is unavailable'; end if;
  select data into sample from public.payments_cloud where user_id=owner_id
    order by data->>'dateApplied' desc,public.payment_history_receipt_key(data->>'receiptNumber'),data->>'createdAt',id limit 1;
  cases := jsonb_build_array(
    jsonb_build_object('name','all','filters','{}'::jsonb,'where','true'),
    jsonb_build_object('name','D04_today','filters',jsonb_build_object('clientId',client_id,'dateFrom','2026-12-01','dateTo','2026-12-01'),
      'where',format('p.data->>''clientId''=%L and p.data->>''dateApplied''=''2026-12-01''',client_id)),
    jsonb_build_object('name','D04_history','filters',jsonb_build_object('clientId',client_id),'where',format('p.data->>''clientId''=%L',client_id)),
    jsonb_build_object('name','D04_today_pending','filters',jsonb_build_object('clientId',client_id,'dateFrom','2026-12-01','dateTo','2026-12-01','delivery','pending'),
      'where',format('p.data->>''clientId''=%L and p.data->>''dateApplied''=''2026-12-01'' and p.data->>''receiptDeliveryStatus''=''pending''',client_id)),
    jsonb_build_object('name','today','filters','{"dateFrom":"2026-12-01","dateTo":"2026-12-01"}'::jsonb,'where','p.data->>''dateApplied''=''2026-12-01'''),
    jsonb_build_object('name','pending','filters','{"delivery":"pending"}'::jsonb,'where','p.data->>''receiptDeliveryStatus''=''pending'''),
    jsonb_build_object('name','sent','filters','{"delivery":"sent"}'::jsonb,'where','p.data->>''receiptDeliveryStatus'' is distinct from ''pending'''),
    jsonb_build_object('name','group_D','filters','{"group":"D"}'::jsonb,'where','upper(substring(btrim(p.data->>''clientUnit'') from ''^[A-Za-z]+''))=''D'''),
    jsonb_build_object('name','search_D04','filters','{"search":"D04"}'::jsonb,'where','strpos(lower(p.data->>''clientUnit''),''d04'')>0 or strpos(lower(p.data->>''clientName''),''d04'')>0'),
    jsonb_build_object('name','receipt','filters',jsonb_build_object('columns',jsonb_build_object('receipt',sample->>'receiptNumber')),
      'where',format('strpos(lower(p.data->>''receiptNumber''),lower(%L))>0',sample->>'receiptNumber')),
    jsonb_build_object('name','no_match','filters','{"search":"__payment_history_no_match_907a9__"}'::jsonb,'where','false'),
    jsonb_build_object('name','oldest','filters','{"sort":"date","direction":"asc"}'::jsonb,'where','true')
  );
  foreach field in array array['receipt','date','unit','client','amount','applied','savings','installments','method'] loop
    foreach direction in array array['asc','desc'] loop
      cases := cases || jsonb_build_array(jsonb_build_object('name','D04_sort_'||field||'_'||direction,
        'filters',jsonb_build_object('clientId',client_id,'sort',field,'direction',direction),
        'where',format('p.data->>''clientId''=%L',client_id)));
    end loop;
  end loop;
  for item in select value from jsonb_array_elements(cases) loop
    execute 'select count(*) from public.payments_cloud p where p.user_id=$1 and ('||(item->>'where')||')'
      into n using owner_id;
    cases_with_counts := cases_with_counts || jsonb_build_array(item||jsonb_build_object('expected',n));
  end loop;
  perform set_config('history_filters.owner',owner_id::text,true);
  perform set_config('history_filters.cases',cases_with_counts::text,true);
  perform set_config('history_filters.actors',(select jsonb_agg(jsonb_build_object('id',id,'role',role,'active',is_active) order by role,id)::text
    from public.user_profiles where role::text='admin' or (data_owner_user_id=owner_id and role::text='operador')),true);
end
$setup$;
set local statement_timeout='90s';
do $tests$
declare
  owner_id uuid := current_setting('history_filters.owner')::uuid;
  actor jsonb;
  item jsonb;
  row jsonb;
  original jsonb;
  result jsonb;
  expected bigint;
  allowed boolean;
  started timestamptz;
  elapsed numeric;
  report jsonb := '[]';
begin
  for actor in select value from jsonb_array_elements(current_setting('history_filters.actors')::jsonb) loop
    for item in select value from jsonb_array_elements(current_setting('history_filters.cases')::jsonb) loop
      perform set_config('request.jwt.claim.sub',actor->>'id',true);
      execute 'set local role authenticated';
      allowed := coalesce(public.can_view_owner_screen(owner_id,'payments'),false)
        or coalesce(public.can_view_owner_screen(owner_id,'receivables'),false)
        or coalesce(public.can_view_owner_screen(owner_id,'route_search'),false);
      started := clock_timestamp();
      result := public.read_payment_history_page(owner_id,'2026-12-01',item->'filters',0,25);
      elapsed := extract(epoch from(clock_timestamp()-started))*1000;
      expected := case when allowed then (item->>'expected')::bigint else 0 end;
      if (result->>'total')::bigint<>expected then raise exception 'Wrong filtered count: case %, role %',item->>'name',actor->>'role'; end if;
      if jsonb_array_length(result->'payments')<>least(25,expected) then raise exception 'Wrong page size: %',item->>'name'; end if;
      if elapsed>=3000 then raise exception 'Filtered RPC exceeded 3s: case %, role %, ms %',item->>'name',actor->>'role',elapsed; end if;
      execute 'reset role';
      for row in select value from jsonb_array_elements(result->'payments') loop
        execute 'select p.data from public.payments_cloud p where p.user_id=$1 and p.id=$2 and ('||(item->>'where')||')'
          into original using owner_id,row->>'id';
        if row is distinct from original then raise exception 'Filtered receipt changed or failed its filter: %',item->>'name'; end if;
      end loop;
      report := report||jsonb_build_array(jsonb_build_object('case',item->>'name','role',actor->>'role','active',actor->'active',
        'total',expected,'ms',round(elapsed,2),'passed',true));
    end loop;
  end loop;
  perform set_config('history_filters.report',jsonb_build_object('passed',true,'readOnly',true,'maxRpcMs',3000,
    'casesPerActor',jsonb_array_length(current_setting('history_filters.cases')::jsonb),'checks',jsonb_array_length(report),
    'countsAndOriginalFieldsVerified',true,'results',report)::text,true);
end
$tests$;
select current_setting('history_filters.report')::jsonb result;
commit;
