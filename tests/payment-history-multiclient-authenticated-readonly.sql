-- Stratified production sample: recent, high-volume, old-history and empty
-- clients from every operational group. All work is READ ONLY, including RPCs.
begin isolation level repeatable read read only;
set local statement_timeout='90s';
do $setup$
declare
  owner_id uuid;
  anchor date := '2026-12-01';
  pool jsonb;
  selected jsonb := '[]';
  selected_ids text[] := '{}';
  candidate jsonb;
  group_code text;
  strategy integer;
  windows jsonb;
  window_item jsonb;
  item jsonb;
  state text;
  filters jsonb;
  predicate text;
  cases jsonb := '[]';
  expected bigint;
  status_coverage jsonb := '{"all":0,"pending":0,"sent":0}';
  empty_cases integer := 0;
  only_group text := coalesce(nullif(current_setting('history_multi.group_filter',true),''),'all');
begin
  select user_id into owner_id from public.payments_cloud group by user_id order by count(*) desc limit 1;
  with stats as materialized (
    select data->>'clientId' client_id,count(*) total,
      count(*) filter(where data->>'dateApplied'=anchor::text) today_count,
      count(*) filter(where data->>'receiptDeliveryStatus'='pending') pending_count,
      min(data->>'dateApplied') first_date,max(data->>'dateApplied') last_date
    from public.payments_cloud where user_id=owner_id group by data->>'clientId'
  )
  select jsonb_agg(jsonb_build_object('id',c.id,'unit',c.data->>'unitId',
    'group',upper(substring(btrim(c.data->>'unitId') from '^[A-Za-z]+')),
    'total',coalesce(s.total,0),'today',coalesce(s.today_count,0),'pending',coalesce(s.pending_count,0),
    'firstDate',s.first_date,'lastDate',s.last_date)) into pool
  from public.clients_cloud c left join stats s on s.client_id=c.id
  where c.user_id=owner_id and upper(substring(btrim(c.data->>'unitId') from '^[A-Za-z]+')) in ('A','B','C','D','T');
  foreach group_code in array array['A','B','C','D','T'] loop
    continue when only_group<>'all' and only_group<>group_code;
    for strategy in 1..4 loop
      select value into candidate from jsonb_array_elements(pool)
      where value->>'group'=group_code and not(value->>'id'=any(selected_ids))
      order by
        case when strategy=1 then (value->>'today')::integer end desc nulls last,
        case when strategy=2 then (value->>'total')::integer end desc nulls last,
        case when strategy=3 then value->>'firstDate' end asc nulls last,
        case when strategy=4 then (value->>'total')::integer end asc nulls last,
        value->>'id' limit 1;
      if candidate is not null then
        selected := selected||jsonb_build_array(candidate);
        selected_ids := array_append(selected_ids,candidate->>'id');
      end if;
    end loop;
  end loop;
  -- Retain the reported regression and any existing pending-payment client.
  for candidate in select value from jsonb_array_elements(pool)
    where (value->>'unit'='D04' or (value->>'pending')::integer>0)
      and (only_group='all' or value->>'group'=only_group)
      and not(value->>'id'=any(selected_ids)) order by value->>'unit' limit 5 loop
    selected := selected||jsonb_build_array(candidate);
    selected_ids := array_append(selected_ids,candidate->>'id');
  end loop;
  if jsonb_array_length(selected)<(case when only_group='all' then 15 else 4 end) then raise exception 'Insufficient client diversity'; end if;
  for candidate in select value from jsonb_array_elements(selected) loop
    windows := jsonb_build_array(
      jsonb_build_object('name','all_dates','from','','to',''),
      jsonb_build_object('name','today','from',anchor,'to',anchor),
      jsonb_build_object('name','yesterday','from',anchor-1,'to',anchor-1),
      jsonb_build_object('name','last_7_days','from',anchor-6,'to',anchor),
      jsonb_build_object('name','last_30_days','from',anchor-29,'to',anchor),
      jsonb_build_object('name','first_payment_day','from',coalesce(candidate->>'firstDate','2020-01-01'),'to',coalesce(candidate->>'firstDate','2020-01-01')),
      jsonb_build_object('name','before_history','from','1900-01-01','to',coalesce((candidate->>'firstDate')::date-1,'2019-12-31'::date)),
      jsonb_build_object('name','future','from',anchor+366,'to',anchor+396),
      jsonb_build_object('name','only_from','from',anchor-6,'to',''),
      jsonb_build_object('name','only_to','from','','to',anchor-1),
      jsonb_build_object('name','inverted_range','from',anchor,'to',anchor-1)
    );
    for window_item in select value from jsonb_array_elements(windows) loop
      foreach state in array array['all','pending','sent'] loop
        filters := jsonb_build_object('clientId',candidate->>'id','dateFrom',window_item->>'from',
          'dateTo',window_item->>'to','delivery',state,'sort','date','direction','desc');
        predicate := format('p.data->>''clientId''=%L and nullif(p.data->>''clientId'','''') is not null',candidate->>'id');
        if window_item->>'from'<>'' then predicate := predicate||format(' and p.data->>''dateApplied'' >= %L',window_item->>'from'); end if;
        if window_item->>'to'<>'' then predicate := predicate||format(' and p.data->>''dateApplied'' <= %L',window_item->>'to'); end if;
        if state='pending' then predicate := predicate||' and p.data->>''receiptDeliveryStatus''=''pending'''; end if;
        if state='sent' then predicate := predicate||' and p.data->>''receiptDeliveryStatus'' is distinct from ''pending'''; end if;
        execute 'select count(*) from public.payments_cloud p where p.user_id=$1 and ('||predicate||')' into expected using owner_id;
        if expected=0 then empty_cases := empty_cases+1;
        else status_coverage := jsonb_set(status_coverage,array[state],to_jsonb((status_coverage->>state)::integer+1)); end if;
        cases := cases||jsonb_build_array(jsonb_build_object('client',candidate->>'unit','window',window_item->>'name',
          'state',state,'filters',filters,'predicate',predicate,'expected',expected));
      end loop;
    end loop;
  end loop;
  perform set_config('history_multi.owner',owner_id::text,true);
  perform set_config('history_multi.cases',cases::text,true);
  perform set_config('history_multi.clients',(select jsonb_agg(value-'id')::text from jsonb_array_elements(selected)),true);
  perform set_config('history_multi.client_refs',(select jsonb_agg(jsonb_build_object('id',value->>'id','unit',value->>'unit','group',value->>'group'))::text from jsonb_array_elements(selected)),true);
  perform set_config('history_multi.empty_cases',empty_cases::text,true);
  perform set_config('history_multi.positive_status_cases',status_coverage::text,true);
  perform set_config('history_multi.actors',(select jsonb_agg(jsonb_build_object('id',id,'role',role,'active',is_active) order by role,id)::text
    from public.user_profiles where role::text='admin' or (data_owner_user_id=owner_id and role::text='operador')),true);
end
$setup$;
set local statement_timeout='120s';
do $tests$
declare
  owner_id uuid := current_setting('history_multi.owner')::uuid;
  actor jsonb;
  item jsonb;
  page jsonb;
  first_page jsonb;
  expected bigint;
  expected_rows integer;
  allowed boolean;
  started timestamptz;
  elapsed numeric;
  max_ms numeric := 0;
  actor_max numeric;
  offset_value integer;
  checks integer := 0;
  page_checks integer := 0;
  positive_checks integer := 0;
  empty_checks integer := 0;
  denied_checks integer := 0;
  identical boolean;
  report jsonb := '[]';
  slowest jsonb := '[]';
begin
  for actor in select value from jsonb_array_elements(current_setting('history_multi.actors')::jsonb) loop
    actor_max := 0;
    for item in select value from jsonb_array_elements(current_setting('history_multi.cases')::jsonb) loop
      perform set_config('request.jwt.claim.sub',actor->>'id',true);
      execute 'set local role authenticated';
      allowed := coalesce(public.can_view_owner_screen(owner_id,'payments'),false)
        or coalesce(public.can_view_owner_screen(owner_id,'receivables'),false)
        or coalesce(public.can_view_owner_screen(owner_id,'route_search'),false);
      expected := case when allowed then (item->>'expected')::bigint else 0 end;
      foreach offset_value in array case when expected>25 then array[0,25] else array[0] end loop
        started := clock_timestamp();
        page := public.read_payment_history_page(owner_id,'2026-12-01',item->'filters',offset_value,25);
        elapsed := extract(epoch from(clock_timestamp()-started))*1000;
        actor_max := greatest(actor_max,elapsed);
        expected_rows := least(25,greatest(0,expected-offset_value));
        if (page->>'total')::bigint<>expected or jsonb_array_length(page->'payments')<>expected_rows then
          raise exception 'Count/page mismatch: client %, window %, state %, role %',item->>'client',item->>'window',item->>'state',actor->>'role';
        end if;
        if elapsed>=3000 then raise exception 'RPC exceeded 3s: client %, window %, state %, ms %',item->>'client',item->>'window',item->>'state',elapsed; end if;
        execute 'reset role';
        execute 'select count(*)=$3 and coalesce(bool_and(p.data=r.value),true) from jsonb_array_elements($2) r(value)
          join public.payments_cloud p on p.user_id=$1 and p.id=r.value->>''id'' where ('||(item->>'predicate')||')'
          into identical using owner_id,page->'payments',expected_rows;
        if not identical then raise exception 'Original fields/filter mismatch: client %, window %, state %',item->>'client',item->>'window',item->>'state'; end if;
        if offset_value=0 then first_page := page;
        elsif exists(select 1 from jsonb_array_elements(first_page->'payments') a,jsonb_array_elements(page->'payments') b where a->>'id'=b->>'id') then
          raise exception 'Duplicate receipts across pages: client %',item->>'client';
        end if;
        page_checks := page_checks+1;
        if elapsed>max_ms then
          max_ms := elapsed;
          slowest := jsonb_build_object('client',item->>'client','window',item->>'window','state',item->>'state','role',actor->>'role','offset',offset_value,'ms',round(elapsed,2));
        end if;
        execute 'set local role authenticated';
      end loop;
      execute 'reset role';
      checks := checks+1;
      if not allowed then denied_checks := denied_checks+1;
      elsif expected=0 then empty_checks := empty_checks+1;
      else positive_checks := positive_checks+1; end if;
    end loop;
    report := report||jsonb_build_array(jsonb_build_object('role',actor->>'role','active',actor->'active','maxMs',round(actor_max,2),'passed',true));
  end loop;
  perform set_config('history_multi.report',jsonb_build_object('passed',true,'readOnly',true,
    'clients',current_setting('history_multi.clients')::jsonb,'clientRefs',current_setting('history_multi.client_refs')::jsonb,
    'clientCount',jsonb_array_length(current_setting('history_multi.clients')::jsonb),
    'dateWindows',11,'states',jsonb_build_array('all','pending','sent'),'casesPerActor',jsonb_array_length(current_setting('history_multi.cases')::jsonb),
    'checks',checks,'pageChecks',page_checks,'positiveChecks',positive_checks,'emptyChecks',empty_checks,'deniedChecks',denied_checks,
    'maxRpcMs',round(max_ms,2),'slowest',slowest,'actors',report,'originalFieldsVerified',true,'paginationVerified',true,
    'emptyReferenceCases',current_setting('history_multi.empty_cases')::integer,
    'positiveReferenceCasesByState',current_setting('history_multi.positive_status_cases')::jsonb)::text,true);
end
$tests$;
select current_setting('history_multi.report')::jsonb result;
commit;
