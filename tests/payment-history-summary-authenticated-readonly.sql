-- Existing users, real RLS, a browser-sized 3-second timeout. No production writes.
-- supabase db query --remote=<verified-project> --yes --file tests/payment-history-summary-authenticated-readonly.sql
begin isolation level repeatable read read only;
set local statement_timeout = '45s';
do $setup$
declare
  owner_id uuid;
  expected jsonb;
  actors jsonb;
begin
  select user_id into owner_id from public.payments_cloud group by user_id order by count(*) desc limit 1;
  select jsonb_build_object(
    'pending',count(*) filter(where data->>'receiptDeliveryStatus'='pending'),
    'sent',count(*) filter(where data->>'receiptDeliveryStatus' is distinct from 'pending'),
    'noCentsTotal',count(*) filter(where no_cents),
    'noCentsCalled',count(*) filter(where no_cents and called),
    'groups',coalesce(jsonb_agg(distinct group_code) filter(where group_code in ('A','B','C','D','T')),'[]'::jsonb))
  into expected from (
    select p.data,upper(substring(btrim(p.data->>'clientUnit') from '^[A-Za-z]+')) group_code,
      p.data->>'dateApplied'=(now() at time zone 'America/Panama')::date::text
      and p.data->>'paymentMethod' in ('ACH Express','Deposito Bancario','Transferencia Bancaria')
      and mod(abs(round(coalesce((p.data->>'amountReceived')::numeric,0)*100)),100)=0 no_cents,
      exists(select 1 from public.daily_payment_attention_cloud a where a.user_id=owner_id
        and a.work_date=(now() at time zone 'America/Panama')::date and p.id=any(a.payment_ids)) called
    from public.payments_cloud p where p.user_id=owner_id
  ) source;
  select jsonb_agg(jsonb_build_object('id',id,'role',role,'active',is_active) order by role,id) into actors
    from public.user_profiles where role::text='admin' or (data_owner_user_id=owner_id and role::text='operador');
  perform set_config('history_test.owner',owner_id::text,true);
  perform set_config('history_test.expected',expected::text,true);
  perform set_config('history_test.actors',actors::text,true);
end
$setup$;
set local statement_timeout = '3s';
do $test$
declare
  actor jsonb;
  actual jsonb;
  expected jsonb := current_setting('history_test.expected')::jsonb;
  actor_expected jsonb;
  owner_id uuid := current_setting('history_test.owner')::uuid;
  can_view boolean;
  started timestamptz;
  results jsonb := '[]';
begin
  for actor in select value from jsonb_array_elements(current_setting('history_test.actors')::jsonb) loop
    perform set_config('request.jwt.claim.sub',actor->>'id',true);
    execute 'set local role authenticated';
    can_view := coalesce(public.can_view_owner_screen(owner_id,'payments'),false)
      or coalesce(public.can_view_owner_screen(owner_id,'receivables'),false)
      or coalesce(public.can_view_owner_screen(owner_id,'route_search'),false);
    started := clock_timestamp();
    actual := public.read_payment_history_summary(owner_id,(now() at time zone 'America/Panama')::date);
    if can_view then
      actor_expected := expected;
      if not coalesce(public.can_view_owner_screen(owner_id,'payments'),false) then
        actor_expected := jsonb_set(actor_expected,'{noCentsCalled}','0');
      end if;
    else
      actor_expected := '{"pending":0,"sent":0,"noCentsTotal":0,"noCentsCalled":0,"groups":[]}';
    end if;
    if actual <> actor_expected then raise exception 'Summary differs from authorized direct rows for role %',actor->>'role'; end if;
    results := results || jsonb_build_array(jsonb_build_object('role',actor->>'role','active',actor->'active',
      'ms',round(extract(epoch from(clock_timestamp()-started))*1000,2),'passed',true));
    execute 'reset role';
  end loop;
  perform set_config('request.jwt.claim.sub','',true);
  execute 'set local role authenticated';
  actual := public.read_payment_history_summary(owner_id,(now() at time zone 'America/Panama')::date);
  if actual <> '{"pending":0,"sent":0,"noCentsTotal":0,"noCentsCalled":0,"groups":[]}'::jsonb then raise exception 'Unauthenticated access'; end if;
  execute 'reset role';
  perform set_config('history_test.report',jsonb_build_object('passed',true,'readOnly',true,
    'statementTimeoutMs',3000,'summaryMatchesDirectRows',true,'actors',results,'missingActorDenied',true)::text,true);
end
$test$;
select current_setting('history_test.report')::jsonb result;
commit;
