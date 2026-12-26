-- Viewing a unit never reserves it. Serialize only the write transaction and
-- retain exact CAS, portfolio authorization and the generation fence for clears.
create or replace function public.save_cxc_v21_management_protected(
 p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_changes jsonb
) returns void language plpgsql security definer set search_path=public as $$
declare item jsonb;current_data jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 if jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'Cambios de gestión inválidos';end if;
 for item in select value from jsonb_array_elements(p_changes) order by value->>'id' loop
  if item->>'id' is null or item->>'id'='__clearedAt' or length(item->>'id') not between 1 and 200
   or not (item ? 'expected') or not (item ? 'data') then raise exception 'Unidad de gestión inválida';end if;
  if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=item->>'id') then
   raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
  select data into current_data from public.street_management_items_cloud where user_id=p_user_id and client_id=item->>'id' for update;
  if coalesce(current_data,'null'::jsonb) is distinct from item->'expected' then
   raise exception 'La gestión cambió; reintenta el guardado.' using errcode='40001';end if;
  if item->'data'='null'::jsonb then delete from public.street_management_items_cloud where user_id=p_user_id and client_id=item->>'id';
  else
   if jsonb_typeof(item->'data') is distinct from 'object' then raise exception 'Registro de gestión inválido';end if;
   insert into public.street_management_items_cloud(user_id,client_id,data,updated_at) values(p_user_id,item->>'id',item->'data',clock_timestamp())
    on conflict(user_id,client_id) do update set data=excluded.data,updated_at=excluded.updated_at;
  end if;
 end loop;
end $$;

-- A check uses the version displayed when the edit began, not a fresh read that
-- could silently authorize overwriting another tab. Identical results are exact
-- no-ops, so retries after a lost acknowledgement cannot erase a newer check.
create or replace function public.save_cxc_v21_contact_checked(
 p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,
 p_client_id text,p_date date,p_shift text,p_result text,p_expected jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare held public.daily_contact_attempts_cloud;result jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 if p_client_id is null or p_client_id='__clearedAt' or length(p_client_id) not between 1 and 200
  or p_date is null or p_shift is null or p_shift not in ('morning','afternoon','night')
  or p_result is null or p_result not in ('contacted','pending') then raise exception 'Contacto inválido' using errcode='22023';end if;
 if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=p_client_id) then
  raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
 select * into held from public.daily_contact_attempts_cloud where user_id=p_user_id and client_id=p_client_id
  and contact_date=p_date and shift=p_shift for update;
 if found then
  if held.result=p_result then return to_jsonb(held);end if;
  if p_expected is null or jsonb_typeof(p_expected) is distinct from 'object'
   or held.result is distinct from p_expected->>'result'
   or held.updated_at is distinct from (p_expected->>'updatedAt')::timestamptz then
   raise exception 'El check cambió en otra pestaña. Revisa lo guardado antes de reemplazarlo.' using errcode='40001';end if;
 elsif p_expected is not null and p_expected<>'null'::jsonb then
  raise exception 'El check cambió en otra pestaña. Revisa lo guardado antes de reemplazarlo.' using errcode='40001';
 end if;
 insert into public.daily_contact_attempts_cloud(user_id,client_id,contact_date,shift,result,updated_at)
  values(p_user_id,p_client_id,p_date,p_shift,p_result,greatest(clock_timestamp(),held.updated_at+interval '1 microsecond'))
  on conflict(user_id,client_id,contact_date,shift) do update set result=excluded.result,updated_at=excluded.updated_at
  returning to_jsonb(daily_contact_attempts_cloud.*) into result;
 return result;
end $$;

-- Old screens can add an absent check or confirm the same value. A destructive
-- change without an expected version must be reviewed in the updated screen.
create or replace function public.save_cxc_v21_contact_protected(
 p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_client_id text,p_date date,p_shift text,p_result text
) returns jsonb language sql security invoker set search_path=public as $$
 select public.save_cxc_v21_contact_checked(p_user_id,p_portfolio_id,p_session_id,p_generation,p_client_id,p_date,p_shift,p_result,null);
$$;
create or replace function public.save_cxc_v21_contact_protected(
 p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_client_id text,p_date date,p_shift text,p_result text,p_reservation_id uuid
) returns jsonb language sql security invoker set search_path=public as $$
 select public.save_cxc_v21_contact_checked(p_user_id,p_portfolio_id,p_session_id,p_generation,p_client_id,p_date,p_shift,p_result,null);
$$;
revoke all on function public.save_cxc_v21_contact_checked(uuid,text,uuid,jsonb,text,date,text,text,jsonb),
 public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb),
 public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text),
 public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text,uuid) from public,anon;
grant execute on function public.save_cxc_v21_contact_checked(uuid,text,uuid,jsonb,text,date,text,text,jsonb),
 public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb),
 public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text),
 public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
