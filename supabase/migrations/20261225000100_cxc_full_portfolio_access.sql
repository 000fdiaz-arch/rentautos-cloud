-- Full-portfolio collection is available every day to any receivables editor.
-- Existing leases protect both assigned and shared workspaces every day.
-- Keep the existing internal RPC name for compatibility with deployed clients.
create or replace function public._cxc_sunday_access(p_owner uuid)
returns boolean language sql volatile security definer set search_path='' as $$
  select auth.uid() is not null
    and coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false);
$$;
revoke all on function public._cxc_sunday_access(uuid) from public,anon,authenticated;

create or replace function public._cxc_management_scope(p_owner uuid,p_scope text)
returns boolean language sql volatile security definer set search_path=public as $$
  select auth.uid() is not null and coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false)
    and (coalesce(public.has_role('admin'::public.app_role),false)
      or p_scope='all' and public._cxc_sunday_access(p_owner)
      or p_scope<>'all' and exists(
        select 1 from public.receivables_portfolios_cloud p,
          lateral jsonb_array_elements(p.data->'collectors') c
        where p.user_id=p_owner and c->>'id'=p_scope and c->>'userId'=auth.uid()::text));
$$;
revoke all on function public._cxc_management_scope(uuid,text) from public,anon,authenticated;

create or replace function public.can_review_cxc_v21_route(p_owner uuid,p_unit text)
returns boolean language sql volatile security definer set search_path='' as $$
  select auth.uid() is not null
    and coalesce(public.can_view_owner_screen(p_owner,'receivables'),false)
    and (public.has_role('admin'::public.app_role)
      or public._cxc_sunday_access(p_owner)
      or public.current_user_role()::text<>'buscador' and exists(
        select 1 from public.receivables_portfolios_cloud c,
          lateral jsonb_array_elements(c.data->'collectors') collector
        where c.user_id=p_owner and collector->>'userId'=auth.uid()::text
          and collector->'groups' ? upper(left(btrim(p_unit),1))));
$$;
revoke all on function public.can_review_cxc_v21_route(uuid,text) from public,anon;
grant execute on function public.can_review_cxc_v21_route(uuid,text) to authenticated;
notify pgrst,'reload schema';

create or replace function public.read_cxc_sunday_unit_reservations(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare stamp timestamptz:=clock_timestamp();begin
 if auth.uid() is null or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes acceso a estas reservas' using errcode='42501';end if;
 return jsonb_build_object('serverNow',stamp,'reservations',coalesce((select jsonb_agg(to_jsonb(r))
  from public.cxc_sunday_unit_reservations r where user_id=p_user_id and expires_at>stamp),'[]'::jsonb));
end $$;

create or replace function public.update_cxc_sunday_unit_reservation(
 p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_client_id text,p_action text,p_reservation_id uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare stamp timestamptz;unit text;held public.cxc_sunday_unit_reservations;collector text;begin
 if auth.uid() is null or p_session_id is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes permiso para reservar este auto' using errcode='42501';end if;
 if p_action not in ('claim','renew','release') or p_action is null then raise exception 'Acción de reserva inválida' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));stamp:=clock_timestamp();
 if p_action='release' then
  delete from public.cxc_sunday_unit_reservations where user_id=p_user_id and actor_id=auth.uid()
   and session_id=p_session_id and lease_id=p_reservation_id;
  return jsonb_build_object('granted',false,'reservation',null,'serverNow',stamp);
 end if;
 if not public._cxc_management_scope(p_user_id,p_portfolio_id)
  or not (coalesce(public.has_role('admin'::public.app_role),false) or public._cxc_sunday_access(p_user_id)) then
  raise exception 'No tienes permiso para reservar en esta cartera' using errcode='42501';end if;
 unit:=public._cxc_sunday_unit_key(p_user_id,p_client_id);
 select * into held from public.cxc_sunday_unit_reservations where user_id=p_user_id and unit_key=unit for update;
 if p_action='renew' then
  if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session_id
   or held.lease_id is distinct from p_reservation_id or held.expires_at<=stamp then
   return jsonb_build_object('granted',false,'reservation',case when held.expires_at>stamp then to_jsonb(held) else null end,'serverNow',stamp);end if;
 elsif held.expires_at>stamp then
  if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session_id then
   return jsonb_build_object('granted',false,'reservation',to_jsonb(held),'serverNow',stamp);end if;
 else
  -- A session works on one vehicle at a time. Other sessions may work on other vehicles.
  if exists(select 1 from public.cxc_sunday_unit_reservations where user_id=p_user_id and actor_id=auth.uid()
    and session_id=p_session_id and expires_at>stamp and unit_key<>unit) then
   raise exception 'Libera el auto anterior antes de reservar otro' using errcode='55P03';end if;
  select c->>'name' into collector from public.receivables_portfolios_cloud p,
   lateral jsonb_array_elements(p.data->'collectors') c where p.user_id=p_user_id and c->>'userId'=auth.uid()::text;
  insert into public.cxc_sunday_unit_reservations(user_id,unit_key,actor_id,session_id,lease_id,client_id,collector_name,expires_at,updated_at)
   values(p_user_id,unit,auth.uid(),p_session_id,gen_random_uuid(),p_client_id,coalesce(collector,nullif(auth.jwt()->>'email',''),'Usuario'),stamp+interval '5 minutes',stamp)
   on conflict(user_id,unit_key) do update set actor_id=excluded.actor_id,session_id=excluded.session_id,lease_id=excluded.lease_id,
    client_id=excluded.client_id,collector_name=excluded.collector_name,expires_at=excluded.expires_at,updated_at=excluded.updated_at
   returning * into held;
 end if;
 update public.cxc_sunday_unit_reservations set expires_at=stamp+interval '5 minutes',updated_at=stamp
  where user_id=p_user_id and unit_key=unit returning * into held;
 return jsonb_build_object('granted',true,'reservation',to_jsonb(held),'serverNow',stamp);
end $$;

create or replace function public._cxc_sunday_assert_reservation(p_owner uuid,p_scope text,p_session uuid,p_client text,p_reservation uuid)
returns void language plpgsql security definer set search_path=public as $$
declare unit text;held public.cxc_sunday_unit_reservations;begin
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_owner,0));
 unit:=public._cxc_sunday_unit_key(p_owner,p_client);
 select * into held from public.cxc_sunday_unit_reservations where user_id=p_owner and unit_key=unit for update;
 if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session
  or held.lease_id is distinct from p_reservation or held.expires_at<=clock_timestamp() or p_reservation is null then
  raise exception 'Reserva el auto antes de guardar. Si lo tiene otro cobrador, espera a que lo libere.' using errcode='55P03';end if;
end $$;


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
 if not public._cxc_management_scope(p_user_id,p_portfolio_id)
  or not (coalesce(public.has_role('admin'::public.app_role),false) or public._cxc_sunday_access(p_user_id)) then
  raise exception 'No tienes permiso para avanzar en esta cartera' using errcode='42501';end if;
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
