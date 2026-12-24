-- La nota es opcional al decidir sobre pagos confirmados de ruta.
-- Sin nota se conservan los comentarios e instrucciones existentes.
-- Mantiene autorización por cartera, control de versión y guardado atómico.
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
  if p_action is null or p_action not in ('keep','edit','remove') then
    raise exception 'Selecciona una decisión para continuar'; end if;
  if length(note)>2000 then raise exception 'La nota puede tener hasta 2.000 caracteres'; end if;
  if p_action='edit' and (p_remaining_amount is null or p_remaining_amount<=0 or p_remaining_amount>999999999.99
    or p_remaining_amount<>round(p_remaining_amount,2) or (snapshot->>'hasUnconfirmedPart')::boolean) then
    raise exception 'El monto debe ser positivo, con dos decimales, y el pago debe estar completamente confirmado'; end if;
  if p_action='keep' and (snapshot->>'remainingAmount')::numeric<=0 then
    raise exception 'Ya se cubrió el monto de ruta. Retira la unidad o edita lo que falta cobrar'; end if;
  next_data:=r.data; release:=(snapshot->>'releaseAmount')::numeric;
  if p_action='edit' then release:=round((snapshot->>'rentPaidToday')::numeric+p_remaining_amount,2); end if;
  audit:=jsonb_build_object('action',p_action,'at',stamp,'by',auth.uid(),'sourceKey',p_source_key,
    'previousAmount',r.data->'releaseAmount','amount',release,'note',note,'unitId',r.data->>'unitId');
  next_data:=next_data||jsonb_build_object('releaseAmount',release,
    'partialDecisionRentAmount',(snapshot->>'rentPaidToday')::numeric,'partialDecisionAt',stamp,
    'paymentReviewHistory',coalesce(next_data->'paymentReviewHistory','[]'::jsonb)||jsonb_build_array(audit));
  if note<>'' then next_data:=next_data||jsonb_build_object('comment',note); end if;
  if p_action='remove' then next_data:=next_data||jsonb_build_object('removedAt',stamp,'removedBy',auth.uid(),'removedReason','manual_management'); end if;
  update public.active_route_items_cloud set data=next_data,updated_at=stamp
    where user_id=p_user_id and client_id=p_client_id;
  management:=coalesce(management,'{}'::jsonb)||jsonb_build_object('updatedAt',stamp::text);
  if note<>'' then
    management:=management||jsonb_build_object('supportNote',concat_ws(E'\n',nullif(btrim(management->>'supportNote'),''),note));
  end if;
  if p_action='remove' then
    management:=(management-'routeTaggedAt'-'managementType'-'managementAmount'-'managementUpdatedAt'
      -'routeReleaseAmount'-'routeReleaseUpdatedAt'-'routeAssignment'-'routeAssignmentUpdatedAt'-'routeUrgency'-'routeUrgencyUpdatedAt')
      ||jsonb_build_object('isRouteTagged',false,'managementComment','','status','contacted');
  else
    management:=management||jsonb_build_object('routeReleaseAmount',release,'routeReleaseUpdatedAt',stamp::text);
    if note<>'' then management:=management||jsonb_build_object('managementComment',note); end if;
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
notify pgrst,'reload schema';
