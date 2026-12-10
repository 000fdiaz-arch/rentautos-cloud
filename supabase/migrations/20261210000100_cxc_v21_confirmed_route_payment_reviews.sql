-- CxC 2.1: revisión de pagos confirmados por cartera. Preparación local.
-- No confirma pagos ni cambia clientes, saldos, recibos o permisos de usuarios.
create or replace function public.can_review_cxc_v21_route(p_owner uuid, p_unit text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and coalesce(public.can_view_owner_screen(p_owner,'receivables'),false)
    and (public.has_role('admin'::public.app_role) or (
      public.current_user_role()::text <> 'buscador' and exists (
        select 1 from public.receivables_portfolios_cloud c,
          lateral jsonb_array_elements(c.data->'collectors') collector
        where c.user_id=p_owner and collector->>'userId'=auth.uid()::text
          and collector->'groups' ? upper(left(btrim(p_unit),1))
      )
    ));
$$;
revoke all on function public.can_review_cxc_v21_route(uuid,text) from public,anon;
grant execute on function public.can_review_cxc_v21_route(uuid,text) to authenticated;

create table if not exists public.cxc_v21_route_payment_decisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  published_at text not null,
  seen_events jsonb not null default '{}' check(jsonb_typeof(seen_events)='object'),
  history jsonb not null default '[]' check(jsonb_typeof(history)='array'),
  updated_at timestamptz not null default now(),
  primary key(user_id,client_id,published_at)
);
alter table public.cxc_v21_route_payment_decisions enable row level security;
revoke all on public.cxc_v21_route_payment_decisions from anon,authenticated;
grant select on public.cxc_v21_route_payment_decisions to authenticated;
drop policy if exists cxc_v21_route_decision_read on public.cxc_v21_route_payment_decisions;
create policy cxc_v21_route_decision_read on public.cxc_v21_route_payment_decisions
for select to authenticated using(exists (
  select 1 from public.active_route_items_cloud r where r.user_id=cxc_v21_route_payment_decisions.user_id
    and r.client_id=cxc_v21_route_payment_decisions.client_id
    and public.can_review_cxc_v21_route(r.user_id,r.data->>'unitId')
));

-- Internal snapshot: report components retain their identity when banking is
-- settled into a receipt. Linked receipts are not counted as new payments again.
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
    'routeAssignment',coalesce(r.data->>'routeAssignment',''),'zone',coalesce(r.data->>'zone',''));
end;
$$;
revoke all on function public.cxc_v21_route_payment_snapshot(uuid,text,text) from public,anon,authenticated;

create or replace function public.read_cxc_v21_route_payment_reviews(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; snapshot jsonb; result jsonb:='[]';
begin
  if auth.uid() is null or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a la revisión de cobranza' using errcode='42501'; end if;
  for r in select client_id,data->>'publishedAt' as publication from public.active_route_items_cloud
    where user_id=p_user_id and coalesce(data->>'removedAt','')='' and not in_custody
      and public.can_review_cxc_v21_route(p_user_id,data->>'unitId') order by data->>'unitId',client_id loop
    snapshot:=public.cxc_v21_route_payment_snapshot(p_user_id,r.client_id,r.publication);
    if snapshot is not null then result:=result||jsonb_build_array(snapshot-'events'); end if;
  end loop;
  return result;
end;
$$;
revoke all on function public.read_cxc_v21_route_payment_reviews(uuid) from public,anon;
grant execute on function public.read_cxc_v21_route_payment_reviews(uuid) to authenticated;

create or replace function public.resolve_cxc_v21_route_payment_review(p_user_id uuid,p_client_id text,p_published_at text,
  p_source_key text,p_route_version text,p_action text,p_note text,p_remaining_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.active_route_items_cloud; snapshot jsonb; next_data jsonb; management jsonb; audit jsonb;
  stamp timestamptz:=clock_timestamp(); note text:=regexp_replace(coalesce(p_note,''),'^[[:space:]]+|[[:space:]]+$','','g'); release numeric;
begin
  if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes permiso para atender estos pagos' using errcode='42501'; end if;
  -- Align lock order with report confirmation and route withdrawal.
  perform 1 from public.receivables_portfolios_cloud where user_id=p_user_id for share;
  perform 1 from public.route_payment_reports where user_id=p_user_id and client_id=p_client_id and published_at=p_published_at for update;
  select data into management from public.street_management_items_cloud where user_id=p_user_id and client_id=p_client_id for update;
  select * into r from public.active_route_items_cloud where user_id=p_user_id and client_id=p_client_id for update;
  if not found or not public.can_review_cxc_v21_route(p_user_id,r.data->>'unitId') then
    raise exception 'Esta unidad no pertenece a tu cartera' using errcode='42501'; end if;
  snapshot:=public.cxc_v21_route_payment_snapshot(p_user_id,p_client_id,p_published_at);
  if snapshot is null or snapshot->>'sourceKey' is distinct from p_source_key
    or snapshot->>'routeVersion' is distinct from p_route_version then
    raise exception 'El pago o la ruta cambió. Actualiza la revisión antes de guardar' using errcode='40001'; end if;
  if p_action is null or p_action not in ('keep','edit','remove') or length(note) not between 1 and 2000 then
    raise exception 'Selecciona una decisión y escribe las instrucciones o lo acordado'; end if;
  if p_action='edit' and (p_remaining_amount is null or p_remaining_amount<=0 or p_remaining_amount>999999999.99
    or p_remaining_amount<>round(p_remaining_amount,2) or (snapshot->>'hasUnconfirmedPart')::boolean) then
    raise exception 'El monto debe ser positivo, con dos decimales, y el pago debe estar completamente confirmado'; end if;
  if p_action='keep' and (snapshot->>'remainingAmount')::numeric<=0 then
    raise exception 'Ya se cubrió el monto de ruta. Retira la unidad o edita lo que falta cobrar'; end if;
  next_data:=r.data; release:=(snapshot->>'releaseAmount')::numeric;
  if p_action='edit' then release:=round((snapshot->>'rentPaidToday')::numeric+p_remaining_amount,2); end if;
  audit:=jsonb_build_object('action',p_action,'at',stamp,'by',auth.uid(),'sourceKey',p_source_key,
    'previousAmount',r.data->'releaseAmount','amount',release,'note',note,'unitId',r.data->>'unitId');
  next_data:=next_data||jsonb_build_object('comment',note,'releaseAmount',release,
    'partialDecisionRentAmount',(snapshot->>'rentPaidToday')::numeric,'partialDecisionAt',stamp,
    'paymentReviewHistory',coalesce(next_data->'paymentReviewHistory','[]'::jsonb)||jsonb_build_array(audit));
  if p_action='remove' then next_data:=next_data||jsonb_build_object('removedAt',stamp,'removedBy',auth.uid(),'removedReason','manual_management'); end if;
  update public.active_route_items_cloud set data=next_data,updated_at=stamp
    where user_id=p_user_id and client_id=p_client_id;
  management:=coalesce(management,'{}'::jsonb)||jsonb_build_object('supportNote',
    concat_ws(E'\n',nullif(btrim(management->>'supportNote'),''),note),'updatedAt',stamp::text);
  if p_action='remove' then
    management:=(management-'routeTaggedAt'-'managementType'-'managementAmount'-'managementUpdatedAt'
      -'routeReleaseAmount'-'routeReleaseUpdatedAt'-'routeAssignment'-'routeAssignmentUpdatedAt'-'routeUrgency'-'routeUrgencyUpdatedAt')
      ||jsonb_build_object('isRouteTagged',false,'managementComment','','status','contacted');
  else
    management:=management||jsonb_build_object('managementComment',note,'routeReleaseAmount',release,'routeReleaseUpdatedAt',stamp::text);
  end if;
  insert into public.street_management_items_cloud(user_id,client_id,data,updated_at) values(p_user_id,p_client_id,management,stamp)
    on conflict(user_id,client_id) do update set data=excluded.data,updated_at=excluded.updated_at;
  insert into public.cxc_v21_route_payment_decisions(user_id,client_id,published_at,seen_events,history,updated_at)
    values(p_user_id,p_client_id,p_published_at,snapshot->'events',jsonb_build_array(audit),stamp)
    on conflict(user_id,client_id,published_at) do update set seen_events=excluded.seen_events,
      history=cxc_v21_route_payment_decisions.history||excluded.history,updated_at=excluded.updated_at;
  return jsonb_build_object('action',p_action,'clientId',p_client_id,'publishedAt',p_published_at,'savedAt',stamp);
end;
$$;
revoke all on function public.resolve_cxc_v21_route_payment_review(uuid,text,text,text,text,text,text,numeric) from public,anon;
grant execute on function public.resolve_cxc_v21_route_payment_review(uuid,text,text,text,text,text,text,numeric) to authenticated;
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.cxc_v21_route_payment_decisions;
  end if;
exception when duplicate_object then null;
end $$;
notify pgrst,'reload schema';
