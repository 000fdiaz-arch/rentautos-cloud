-- Display confirmed receipts by Panama confirmation date. No change to events,
-- sourceKey, review acknowledgements, route targets, balances or payment records.
create or replace function public.cxc_v21_route_review_amounts(
 p_owner uuid,p_client text,p_publication text,p_events jsonb,p_seen jsonb,p_today text)
returns jsonb language sql stable security definer set search_path = '' as $$
 with details as (
  select e.key,e.value,(e.value->>'amount')::numeric as amount,
   to_char(timezone('America/Panama',(e.value->>'at')::timestamptz),'YYYY-MM-DD') as payment_date,
   case when e.value ? 'rent' then (e.value->>'rent')::numeric
    when allocation.rent is not null then allocation.rent
    when split_part(e.key,':',3)='bank' and report.bank_settled_payment_id is null
     and report.bank_confirmed_visually_at is not null then (e.value->>'amount')::numeric
    else null end as rent,
   case when e.value is distinct from coalesce(p_seen,'{}'::jsonb)->e.key
    then greatest(0,(e.value->>'amount')::numeric-coalesce((p_seen->e.key->>'amount')::numeric,0)) else 0 end as pending
  from jsonb_each(p_events) e
  left join public.route_payment_reports report on e.key like 'report:%'
   and report.id::text=split_part(e.key,':',2) and report.user_id=p_owner
   and report.client_id=p_client and report.published_at=p_publication
  left join lateral (
   select sum(greatest(0,coalesce((receipt.data->>'appliedToRent')::numeric,0))) as rent
   from (
    select link.payment_id from public.route_report_payment_links link where link.user_id=p_owner
     and link.report_id=report.id and link.method=split_part(e.key,':',3)
    union select report.bank_settled_payment_id where split_part(e.key,':',3)='bank'
    union select report.confirmed_payment_id where split_part(e.key,':',3)='cash' and report.bank_amount=0
   ) ids join public.payments_cloud receipt on receipt.user_id=p_owner and receipt.id=ids.payment_id
   where receipt.data->>'clientId'=p_client
  ) allocation on true
 ), previous as (
  select payment_date,round(sum(pending),2) as amount from details
   where payment_date<p_today and pending>0 group by payment_date
 )
 select jsonb_build_object('businessDate',p_today,
  'receivedToday',coalesce((select round(sum(amount),2)from details where payment_date=p_today),0),
  'rentFromTodayPayments',case when exists(select 1 from details where payment_date=p_today and rent is null)
   then null else coalesce((select round(sum(least(amount,greatest(0,rent))),2)from details where payment_date=p_today),0)end,
  'previousPendingAmount',coalesce((select sum(amount)from previous),0),
  'previousPayments',coalesce((select jsonb_agg(jsonb_build_object('date',payment_date,'amount',amount)order by payment_date)from previous),'[]'::jsonb));
$$;
revoke all on function public.cxc_v21_route_review_amounts(uuid,text,text,jsonb,jsonb,text) from public,anon,authenticated;

create or replace function public.cxc_v21_route_payment_snapshot(p_owner uuid,p_client text,p_publication text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.active_route_items_cloud; seen jsonb; events jsonb; payment_key text;
  rent_today numeric; visual_today numeric; changed_amount numeric; latest_at timestamptz; unconfirmed boolean;
  snapshot_at timestamptz:=clock_timestamp();
  today text:=to_char(timezone('America/Panama',clock_timestamp()),'YYYY-MM-DD');
begin
  select * into r from public.active_route_items_cloud where user_id=p_owner and client_id=p_client;
  if not found or r.data->>'publishedAt' is distinct from p_publication
    or coalesce(r.data->>'removedAt','')<>'' or r.in_custody
    or coalesce(r.data->>'routeInactiveAt','')<>'' then return null; end if;
  select seen_events into seen from public.cxc_v21_route_payment_decisions
    where user_id=p_owner and client_id=p_client and published_at=p_publication;
  with sources as (
    select 'payment:'||p.id as id,
      jsonb_build_object('amount',round((p.data->>'amountReceived')::numeric,2),
        'rent',coalesce((p.data->>'appliedToRent')::numeric,0),
        'at',coalesce(p.data->>'createdAt',p.created_at::text)) as value
    from public.payments_cloud p
    where p.user_id=p_owner and p.data->>'clientId'=p_client
      and coalesce(p.data->>'paymentMethod','')<>'Descuento'
      and coalesce((p.data->>'amountReceived')::numeric,0)>0
      and coalesce(p.data->>'clientUnit',r.data->>'unitId')=r.data->>'unitId'
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)
        >=coalesce(nullif(r.data->>'routeStartedAt','')::timestamptz,p_publication::timestamptz)
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)<=snapshot_at
      and not exists(select 1 from public.route_payment_reports report
        where report.user_id=p_owner and report.client_id=p_client and report.published_at=p_publication
          and report.status<>'cancelled' and (report.bank_settled_payment_id=p.id or report.confirmed_payment_id=p.id
            or exists(select 1 from public.route_report_payment_links l where l.report_id=report.id and l.user_id=p_owner and l.payment_id=p.id)))
    union all
    select 'report:'||report.id::text||':'||part.method,
      jsonb_build_object('amount',part.amount,'at',part.at)
    from public.route_payment_reports report
    cross join lateral (values
      ('cash',report.confirmed_cash_amount,coalesce((select min(p.created_at) from public.route_report_payment_links l
        join public.payments_cloud p on p.user_id=l.user_id and p.id=l.payment_id
        where l.report_id=report.id and l.method='cash'),report.reported_at)),
      ('bank',report.confirmed_bank_amount,coalesce(report.bank_confirmed_visually_at,report.confirmed_at,report.reported_at))
    ) part(method,amount,at)
    where report.user_id=p_owner and report.client_id=p_client and report.published_at=p_publication
      and report.status<>'cancelled' and part.amount>0 and part.at<=snapshot_at
      and (part.method='cash' or report.bank_confirmed_visually_at is not null or report.status='confirmed')
  ) select coalesce(jsonb_object_agg(id,value order by id),'{}'::jsonb),max((value->>'at')::timestamptz)
    into events,latest_at from sources;
  if events='{}'::jsonb then return null; end if;
  -- Preserve decisions made in the existing Route screen before this feature.
  if seen is null and nullif(r.data->>'partialDecisionAt','')::timestamptz>=latest_at then return null; end if;
  select coalesce(sum(case when value is distinct from coalesce(seen,'{}'::jsonb)->key
    then greatest(0,(value->>'amount')::numeric-coalesce((seen->key->>'amount')::numeric,0)) else 0 end),0)
    into changed_amount from jsonb_each(events);
  if not exists(select 1 from jsonb_each(events) where value is distinct from coalesce(seen,'{}'::jsonb)->key) then return null; end if;
  select coalesce(sum(greatest(0,coalesce((p.data->>'appliedToRent')::numeric,0))),0) into rent_today
    from public.payments_cloud p where p.user_id=p_owner and p.data->>'clientId'=p_client
      and p.data->>'dateApplied'=today and coalesce(p.data->>'paymentMethod','')<>'Descuento'
      and coalesce(p.data->>'clientUnit',r.data->>'unitId')=r.data->>'unitId'
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)
        >=coalesce(nullif(r.data->>'routeStartedAt','')::timestamptz,p_publication::timestamptz)
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)<=snapshot_at;
  select coalesce(sum(report.confirmed_bank_amount),0) into visual_today
    from public.route_payment_reports report where report.user_id=p_owner and report.client_id=p_client
      and report.published_at=p_publication and report.status<>'cancelled'
      and report.bank_settled_payment_id is null and report.bank_confirmed_visually_at is not null
      and to_char(timezone('America/Panama',report.bank_confirmed_visually_at),'YYYY-MM-DD')=today
      and report.bank_confirmed_visually_at<=snapshot_at;
  select exists(select 1 from public.route_payment_reports report
      where report.user_id=p_owner and report.client_id=p_client and report.published_at=p_publication and report.status='review'
        and (report.cash_amount>report.confirmed_cash_amount or report.bank_amount>report.confirmed_bank_amount)) into unconfirmed;
  payment_key:=md5(jsonb_build_object('events',events,'businessDate',today,'rentPaidToday',rent_today+visual_today,'unconfirmed',unconfirmed)::text);
  return jsonb_build_object('clientId',p_client,'unitId',r.data->>'unitId','name',r.data->>'clientName',
    'publishedAt',p_publication,'routeVersion',r.updated_at::text,'sourceKey',payment_key,'events',events,
    'confirmedAmount',round(changed_amount,2),'lastConfirmedAt',latest_at,
    'rentPaidToday',round(rent_today+visual_today,2),'releaseAmount',coalesce((r.data->>'releaseAmount')::numeric,0),
    'remainingAmount',greatest(0,round(coalesce((r.data->>'releaseAmount')::numeric,0)-rent_today-visual_today,2)),
    'instructions',coalesce(r.data->>'comment',''),'hasUnconfirmedPart',unconfirmed,
    'routeAssignment',coalesce(r.data->>'routeAssignment',''),'zone',coalesce(r.data->>'zone',''),
    'amounts',public.cxc_v21_route_review_amounts(p_owner,p_client,p_publication,events,seen,today));
end;
$$;
revoke all on function public.cxc_v21_route_payment_snapshot(uuid,text,text) from public,anon,authenticated;

notify pgrst,'reload schema';
