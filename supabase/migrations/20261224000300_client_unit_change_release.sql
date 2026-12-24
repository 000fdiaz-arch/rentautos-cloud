-- Libera la unidad anterior al reasignar un cliente, dentro de su transaccion.
-- Reemplaza la funcion de 44-fleet-unit-client-change-status-sync.sql.
-- Los cambios de otros datos conservan los estados operativos manuales.

create or replace function public.touch_fleet_unit_for_client_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_user_id uuid;
  v_new_user_id uuid;
  v_old_unit_id text;
  v_new_unit_id text;
  v_new_status text;
  v_now timestamptz := now();
begin
  v_old_user_id := case when tg_op in ('UPDATE', 'DELETE') then old.user_id else null end;
  v_new_user_id := case when tg_op in ('INSERT', 'UPDATE') then new.user_id else null end;
  v_old_unit_id := case when tg_op in ('UPDATE', 'DELETE') then upper(trim(coalesce(old.data->>'unitId', ''))) else '' end;
  v_new_unit_id := case when tg_op in ('INSERT', 'UPDATE') then upper(trim(coalesce(new.data->>'unitId', ''))) else '' end;
  v_new_status := lower(trim(coalesce(case when tg_op in ('INSERT', 'UPDATE') then new.data->>'status' else null end, 'activo')));

  if v_old_user_id is not null and v_old_unit_id <> '' then
    update public.fleet_units_cloud f
    set operational_status = case
          when (
              lower(coalesce(f.operational_status, 'activo')) = 'activo'
              or (
                tg_op = 'UPDATE'
                and (v_old_user_id is distinct from v_new_user_id or v_old_unit_id is distinct from v_new_unit_id)
              )
            )
            and not exists (
              select 1
              from public.clients_cloud c
              where c.user_id = v_old_user_id
                and upper(trim(coalesce(c.data->>'unitId', ''))) = v_old_unit_id
                and lower(coalesce(c.data->>'status', 'activo')) <> 'archivado'
            )
            and not exists (
              select 1
              from public.clients_cloud c
              where c.user_id = v_old_user_id
                and upper(trim(coalesce(c.data #>> '{activeProvisionalRental,unitId}', ''))) = v_old_unit_id
            )
          then 'libre'
          else f.operational_status
        end,
        updated_at = v_now
    where f.user_id = v_old_user_id
      and upper(trim(f.unit_id)) = v_old_unit_id
      and f.retired_at is null;
  end if;

  if v_new_user_id is not null
    and v_new_unit_id <> ''
    and v_new_status <> 'archivado'
  then
    update public.fleet_units_cloud
    set operational_status = case
          when v_new_status in ('activo', 'taller', 'chapisteria', 'custodia') then v_new_status
          else 'activo'
        end,
        updated_at = v_now
    where user_id = v_new_user_id
      and upper(trim(unit_id)) = v_new_unit_id
      and retired_at is null;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

grant execute on function public.touch_fleet_unit_for_client_change() to authenticated;

notify pgrst, 'reload schema';
