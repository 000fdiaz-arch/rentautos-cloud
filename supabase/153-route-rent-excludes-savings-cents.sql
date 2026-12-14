-- Savings cents in visually confirmed transfers never reduce rent.
-- Keep gross bank amounts, receipt allocations, balances, reconciliation and permissions intact.
-- No business records are updated by this migration.
begin;

CREATE OR REPLACE FUNCTION public.confirm_route_bank_report(p_report_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_report public.route_payment_reports;
  v_route public.active_route_items_cloud;
  v_pending_bank numeric(12,2);
  v_release_amount numeric(12,2);
  v_report_confirmed_amount numeric(12,2);
  v_previous_decision_amount numeric(12,2);
  v_confirmed_amount numeric(12,2);
  v_pending_bank_rent numeric(12,2);
  v_complete boolean;
  v_now timestamptz := clock_timestamp();
  v_outcome text := 'decision';
begin
  select * into v_report
  from public.route_payment_reports
  where id = p_report_id
  for update;

  if not found or not coalesce(public.can_confirm_route_bank_payment(v_report.user_id), false) then
    raise exception 'Solo el administrador con acceso a Pagos y Ruta puede confirmar banca.';
  end if;

  v_pending_bank := round(v_report.bank_amount - v_report.confirmed_bank_amount, 2);
  if v_report.status <> 'review' or v_pending_bank <= 0 then
    raise exception 'Este pago bancario ya fue confirmado o cambio. Actualiza la ruta.';
  end if;

  select * into v_route
  from public.active_route_items_cloud
  where user_id = v_report.user_id and client_id = v_report.client_id
  for update;

  if not found
    or coalesce(v_route.data->>'removedAt', '') <> ''
    or (v_route.data->>'publishedAt') is distinct from v_report.published_at then
    raise exception 'La unidad cambio o ya no esta activa. Actualiza la ruta.';
  end if;

  v_complete := v_report.cash_amount = 0 or v_report.confirmed_cash_amount >= v_report.cash_amount;
  update public.route_payment_reports set
    confirmed_bank_amount = bank_amount,
    confirmed_bank_received_amount = bank_amount,
    confirmed_bank_savings_amount = 0,
    bank_confirmed_visually_at = v_now,
    bank_confirmed_visually_by = auth.uid(),
    status = case when v_complete then 'confirmed' else 'review' end,
    confirmed_at = case when v_complete then v_now else null end,
    confirmed_payment_id = null
  where id = v_report.id;

  select round(coalesce(sum(
    trunc(report.confirmed_cash_amount)
    + case when report.bank_confirmed_visually_at is not null then case when receipt.id is not null then greatest(0,coalesce((receipt.data->>'appliedToRent')::numeric,0)) else trunc(report.confirmed_bank_amount) end else 0 end
  ),0),2), greatest(0,coalesce(max(case when report.id=v_report.id then case when receipt.id is not null then greatest(0,coalesce((receipt.data->>'appliedToRent')::numeric,0)) else trunc(report.confirmed_bank_amount) end end),0)-trunc(v_report.confirmed_bank_amount))
  into v_report_confirmed_amount,v_pending_bank_rent
  from public.route_payment_reports report
  left join public.payments_cloud receipt
    on receipt.user_id=report.user_id and receipt.id=report.bank_settled_payment_id
  where report.user_id = v_report.user_id
    and report.client_id = v_report.client_id
    and report.published_at = v_report.published_at
    and report.status <> 'cancelled';

  v_release_amount := round(coalesce((v_route.data->>'releaseAmount')::numeric, 0), 2);
  v_previous_decision_amount := round(coalesce((v_route.data->>'partialDecisionRentAmount')::numeric, 0), 2);
  v_confirmed_amount := greatest(
    coalesce(v_report_confirmed_amount, 0),
    v_previous_decision_amount + v_pending_bank_rent
  );

  if v_release_amount > 0 and v_confirmed_amount >= v_release_amount then
    update public.active_route_items_cloud
    set
      data = jsonb_set(
        jsonb_set(data, '{removedAt}', to_jsonb(v_now), true),
        '{removedReason}',
        to_jsonb('bank_confirmed_amount_met'::text),
        true
      ),
      in_custody = false,
      custody_since = null,
      custody_changed_at = case when in_custody then v_now else custody_changed_at end,
      custody_changed_by = case when in_custody then auth.uid() else custody_changed_by end,
      custody_history = case
        when in_custody then custody_history || jsonb_build_array(jsonb_build_object(
          'inCustody', false,
          'at', v_now,
          'by', auth.uid(),
          'unitId', data->>'unitId',
          'publishedAt', data->>'publishedAt',
          'reason', 'bank_confirmed_amount_met'
        ))
        else custody_history
      end,
      updated_at = v_now
    where user_id = v_report.user_id and client_id = v_report.client_id;
    v_outcome := 'removed';
  end if;

  return jsonb_build_object(
    'outcome', v_outcome,
    'confirmedAmount', v_confirmed_amount,
    'releaseAmount', v_release_amount
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.cxc_v21_route_payment_snapshot(p_owner uuid, p_client text, p_publication text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select coalesce(sum(trunc(greatest(0,report.confirmed_bank_amount))),0) into visual_today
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
$function$;

CREATE OR REPLACE FUNCTION public.cxc_v21_route_review_amounts(p_owner uuid, p_client text, p_publication text, p_events jsonb, p_seen jsonb, p_today text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with details as (
  select e.key,e.value,(e.value->>'amount')::numeric as amount,
   to_char(timezone('America/Panama',(e.value->>'at')::timestamptz),'YYYY-MM-DD') as payment_date,
   case when e.value ? 'rent' then (e.value->>'rent')::numeric
    when allocation.rent is not null then allocation.rent
    when split_part(e.key,':',3)='bank' and report.bank_settled_payment_id is null
     and report.bank_confirmed_visually_at is not null then trunc(greatest(0,(e.value->>'amount')::numeric))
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
$function$;

notify pgrst,'reload schema';
commit;
