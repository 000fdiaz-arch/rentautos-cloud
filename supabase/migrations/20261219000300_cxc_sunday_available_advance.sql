-- Release the completed vehicle and reserve the first available successor atomically.
-- Retrying a lost response returns the successor already held by this session.
create or replace function public.advance_cxc_sunday_unit_reservation(
 p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_previous_client_id text,
 p_previous_reservation_id uuid,p_candidate_client_ids text[]
) returns jsonb language plpgsql security definer set search_path=public as $$
declare stamp timestamptz;held public.cxc_sunday_unit_reservations;candidate text;
 previous_unit text;result jsonb;begin
 if auth.uid() is null or p_session_id is null or p_previous_reservation_id is null
  or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes permiso para avanzar esta gestión' using errcode='42501';end if;
 if p_candidate_client_ids is null or cardinality(p_candidate_client_ids)>1000 then
  raise exception 'Lista de autos inválida' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));stamp:=clock_timestamp();
 if extract(dow from timezone('America/Panama',stamp))<>0 or not public._cxc_management_scope(p_user_id,p_portfolio_id)
  or not (coalesce(public.has_role('admin'::public.app_role),false) or public._cxc_sunday_access(p_user_id)) then
  raise exception 'El avance compartido solo está disponible los domingos' using errcode='42501';end if;
 previous_unit:=public._cxc_sunday_unit_key(p_user_id,p_previous_client_id);
 select * into held from public.cxc_sunday_unit_reservations where user_id=p_user_id and actor_id=auth.uid()
  and session_id=p_session_id and expires_at>stamp for update;
 if held.lease_id is not null and held.lease_id<>p_previous_reservation_id then
  if held.client_id=any(p_candidate_client_ids) and held.unit_key<>previous_unit then
   result:=public.update_cxc_sunday_unit_reservation(p_user_id,p_session_id,p_portfolio_id,held.client_id,'renew',held.lease_id);
   if result->>'granted'='true' then
    return jsonb_build_object('status','moved','reservation',result->'reservation','serverNow',result->'serverNow');
   end if;
  else
   raise exception 'Esta sesión ya está trabajando otro auto. Actualiza el recorrido.' using errcode='55P03';
  end if;
 end if;
 -- Release is token-fenced: an old retry cannot release another collector's lease.
 perform public.update_cxc_sunday_unit_reservation(p_user_id,p_session_id,p_portfolio_id,
  p_previous_client_id,'release',p_previous_reservation_id);
 foreach candidate in array p_candidate_client_ids loop
  if candidate is null or candidate=p_previous_client_id then continue;end if;
  if public._cxc_sunday_unit_key(p_user_id,candidate)=previous_unit then continue;end if;
  result:=public.update_cxc_sunday_unit_reservation(p_user_id,p_session_id,p_portfolio_id,candidate,'claim',null);
  if result->>'granted'='true' then
   return jsonb_build_object('status','moved','reservation',result->'reservation','serverNow',result->'serverNow');
  end if;
 end loop;
 return jsonb_build_object('status','none','reservation',null,'serverNow',clock_timestamp());
end $$;
revoke all on function public.advance_cxc_sunday_unit_reservation(uuid,uuid,text,text,uuid,text[]) from public,anon;
grant execute on function public.advance_cxc_sunday_unit_reservation(uuid,uuid,text,text,uuid,text[]) to authenticated;
notify pgrst,'reload schema';
