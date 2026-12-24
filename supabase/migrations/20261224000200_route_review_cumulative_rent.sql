-- Route release and editing use rent accumulated since this publication.
-- Keep rentPaidToday as a compatibility field for existing clients; daily
-- presentation remains in amounts.receivedToday / rentFromTodayPayments.
begin;
set local lock_timeout = '3s';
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
      and p.data->>'dateApplied'<=today and coalesce(p.data->>'paymentMethod','')<>'Descuento'
      and coalesce(p.data->>'paymentContext','')<>'provisional_rental'
      and coalesce(p.data->>'clientUnit',r.data->>'unitId')=r.data->>'unitId'
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)
        >=coalesce(nullif(r.data->>'routeStartedAt','')::timestamptz,p_publication::timestamptz)
      and coalesce(nullif(p.data->>'createdAt','')::timestamptz,p.created_at)<=snapshot_at;
  select coalesce(sum(report.confirmed_bank_amount),0) into visual_today
    from public.route_payment_reports report where report.user_id=p_owner and report.client_id=p_client
      and report.published_at=p_publication and report.status<>'cancelled'
      and report.bank_settled_payment_id is null and report.bank_confirmed_visually_at is not null
      and report.bank_confirmed_visually_at>=coalesce(nullif(r.data->>'routeStartedAt','')::timestamptz,p_publication::timestamptz)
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

commit;
