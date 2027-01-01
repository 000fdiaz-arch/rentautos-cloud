-- Amplía altas, cambios de nomenclatura y reactivaciones a 1-999 por grupo.
-- Conserva las definiciones vigentes y sus controles de acceso e identidad.
begin;

alter table public.fleet_units_cloud
  drop constraint if exists fleet_units_cloud_unit_id_format_chk;
alter table public.fleet_units_cloud
  add constraint fleet_units_cloud_unit_id_format_chk
  check (unit_id ~ '^[A-Z](0?[1-9]|[1-9][0-9]{1,2})$') not valid;

do $range$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'public.save_fleet_unit(uuid,jsonb)',
    'public.rename_fleet_unit(uuid,uuid,text,text,text)',
    'public.restore_fleet_unit(uuid,uuid,text,text)'
  ] loop
    select pg_get_functiondef(signature::regprocedure) into definition;
    if position('v_number > 100' in definition) > 0 then
      execute replace(definition, 'v_number > 100', 'v_number > 999');
    elsif position('v_number > 999' in definition) = 0 then
      raise exception 'No se encontró la validación de rango esperada en %', signature;
    end if;
  end loop;
end;
$range$;

notify pgrst, 'reload schema';
commit;
