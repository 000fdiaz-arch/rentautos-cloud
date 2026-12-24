-- Preparación local de CxC 2.1. No aplicar a producción sin autorización.
-- Conserva el alcance existente: solo ADMIN, toda la cartera, notas y rutas.
create or replace function public.clear_cxc_v21_management(
  p_user_id uuid, p_date date, p_expected jsonb, p_next jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  current_row record; entry record; updated_data jsonb; attempts jsonb;
  result jsonb := '{}'::jsonb;
begin
  if not coalesce(public.has_role('admin'::public.app_role),false)
    or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'Solo ADMIN con permiso de edición puede limpiar la gestión' using errcode='42501';
  end if;
  if p_date is distinct from timezone('America/Panama',now())::date then
    raise exception 'La fecha cambió; recarga antes de limpiar la gestión';
  end if;
  if jsonb_typeof(p_expected) is distinct from 'object' or jsonb_typeof(p_next) is distinct from 'object' then
    raise exception 'La gestión enviada no es válida';
  end if;
  -- Lock existing rows and reject a stale screen before changing either table.
  for current_row in select client_id,data from public.street_management_items_cloud
    where user_id=p_user_id and client_id<>'__clearedAt' for update loop
    if not (p_expected ? current_row.client_id)
      or (p_expected->current_row.client_id->>'updatedAt') is distinct from (current_row.data->>'updatedAt') then
      raise exception 'La gestión cambió en otra sesión. Recarga antes de limpiar';
    end if;
    if nullif(btrim(current_row.data->>'supportNote'),'') is not null
      and (p_next->current_row.client_id->>'supportNote') is distinct from (current_row.data->>'supportNote') then
      raise exception 'La limpieza debe conservar las notas';
    end if;
    if current_row.data->>'isRouteTagged'='true'
      and (p_next->current_row.client_id->>'isRouteTagged') is distinct from 'true' then
      raise exception 'La limpieza debe conservar las unidades en ruta';
    end if;
  end loop;
  for entry in select key,value from jsonb_each(p_next) loop
    if entry.key='__clearedAt' or length(entry.key) not between 1 and 200 or jsonb_typeof(entry.value) is distinct from 'object' then
      raise exception 'Un registro de gestión no es válido';
    end if;
    updated_data:=entry.value;
    -- Removing modern checks must not resurrect today's legacy check fallback.
    if jsonb_typeof(updated_data->'dailyContactAttemptsByDate')='object' then
      attempts:=(updated_data->'dailyContactAttemptsByDate')-p_date::text;
      updated_data:=updated_data-'dailyContactAttemptsByDate';
      if attempts<>'{}'::jsonb then updated_data:=jsonb_set(updated_data,'{dailyContactAttemptsByDate}',attempts); end if;
    end if;
    result:=result||jsonb_build_object(entry.key,updated_data);
  end loop;
  delete from public.daily_contact_attempts_cloud where user_id=p_user_id and contact_date=p_date;
  -- Do not remove a new client inserted after the screen snapshot was checked.
  delete from public.street_management_items_cloud where user_id=p_user_id and client_id<>'__clearedAt'
    and p_expected ? client_id and not (result ? client_id);
  insert into public.street_management_items_cloud(user_id,client_id,data,updated_at)
    select p_user_id,key,value,now() from jsonb_each(result)
    on conflict(user_id,client_id) do update set data=excluded.data,updated_at=excluded.updated_at;
  return jsonb_build_object('date',p_date,'records',result);
end;
$$;
revoke all on function public.clear_cxc_v21_management(uuid,date,jsonb,jsonb) from public;
grant execute on function public.clear_cxc_v21_management(uuid,date,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
