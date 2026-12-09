-- Agenda compartida de siniestros. Las fechas judiciales se leen de su expediente;
-- esta tabla guarda únicamente citas y recordatorios manuales.
create table if not exists public.incident_agenda_cloud (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists incident_agenda_pending_date_idx
  on public.incident_agenda_cloud (user_id, (data->>'status'), (data->>'date'));
alter table public.incident_agenda_cloud enable row level security;
drop policy if exists incident_agenda_read on public.incident_agenda_cloud;
create policy incident_agenda_read on public.incident_agenda_cloud
  for select to authenticated using ((select public.can_view_owner_screen(user_id, 'incidents')));
revoke all on public.incident_agenda_cloud from anon, authenticated;
grant select on public.incident_agenda_cloud to authenticated;

create or replace function public.save_incident_agenda_item(
  p_owner_user_id uuid, p_item jsonb, p_expected_version integer default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := nullif(btrim(p_item->>'id'), '');
  v_old jsonb;
  v_data jsonb;
  v_now timestamptz := clock_timestamp();
  v_date text := p_item->>'date';
  v_time text := coalesce(p_item->>'time', '');
  v_kind text := nullif(p_item->>'targetKind', '');
  v_target text := nullif(btrim(p_item->>'targetId'), '');
  v_status text := coalesce(p_item->>'status', 'pending');
  v_action text;
begin
  if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_owner_user_id, 'incidents'), false) then
    raise exception 'No tienes permiso para modificar la agenda de siniestros.';
  end if;
  if v_id is null or length(v_id) > 100 then raise exception 'Identificador de recordatorio inválido.'; end if;
  -- El bloqueo también protege dos creaciones simultáneas con el mismo id.
  perform pg_advisory_xact_lock(hashtextextended(p_owner_user_id::text || ':agenda:' || v_id, 0));
  select data into v_old from public.incident_agenda_cloud where user_id = p_owner_user_id and id = v_id for update;
  if v_old is null and p_expected_version is not null then raise exception 'El recordatorio ya no existe. Actualiza la agenda.'; end if;
  if v_old is not null and (p_expected_version is null or p_expected_version <> (v_old->>'version')::integer) then
    raise exception 'Otra persona modificó este recordatorio. Actualiza la agenda antes de guardar.';
  end if;
  if v_old is not null and v_old->>'status' <> 'pending' then raise exception 'Este recordatorio ya está completado o cancelado.'; end if;
  if coalesce(length(btrim(p_item->>'title')), 0) not between 1 and 180 then raise exception 'Escribe un título de hasta 180 caracteres.'; end if;
  if coalesce(p_item->>'type', '') not in ('Cita con aseguradora', 'Inspección', 'Entrega de documentos', 'Llamada', 'Taller', 'Otro') then raise exception 'Selecciona un tipo de gestión válido.'; end if;
  if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Indica una fecha válida.'; end if;
  if to_char(v_date::date, 'YYYY-MM-DD') <> v_date then raise exception 'Indica una fecha válida.'; end if;
  if v_time <> '' and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Indica una hora válida.'; end if;
  if v_status not in ('pending', 'completed', 'cancelled') or (v_old is null and v_status <> 'pending') then raise exception 'Estado de recordatorio inválido.'; end if;
  if coalesce(p_item->>'reminderDays', '') not in ('0', '1', '2') then raise exception 'Selecciona cuándo avisar.'; end if;
  if length(coalesce(p_item->>'notes', '')) > 4000 or length(coalesce(p_item->>'responsible', '')) > 160 or length(coalesce(p_item->>'location', '')) > 250 then raise exception 'Las notas, responsable o lugar exceden el tamaño permitido.'; end if;
  if (v_kind is null) <> (v_target is null) then raise exception 'Selecciona un expediente válido o una gestión general.'; end if;
  if v_kind is not null then
    if v_kind = 'insurance' then
      if not exists(select 1 from public.insurance_claims_cloud where user_id = p_owner_user_id and id = v_target) then raise exception 'El reclamo de seguro ya no está disponible.'; end if;
    elsif v_kind = 'judicial' then
      if not exists(select 1 from public.collision_cases_cloud where user_id = p_owner_user_id and id = v_target) then raise exception 'El expediente judicial ya no está disponible.'; end if;
    elsif v_kind = 'pending' then
      if not exists(select 1 from public.pending_incidents_cloud where user_id = p_owner_user_id and id = v_target) then raise exception 'El siniestro ya no está disponible.'; end if;
    else raise exception 'Tipo de expediente inválido.';
    end if;
  end if;
  v_action := case when v_old is null then 'created' when v_status = 'completed' then 'completed' when v_status = 'cancelled' then 'cancelled'
    when v_old->>'date' is distinct from v_date or v_old->>'time' is distinct from v_time then 'rescheduled' else 'updated' end;
  v_data := jsonb_build_object(
    'id', v_id, 'title', btrim(p_item->>'title'), 'type', p_item->>'type', 'date', v_date, 'time', v_time,
    'responsible', btrim(coalesce(p_item->>'responsible', '')), 'location', btrim(coalesce(p_item->>'location', '')),
    'notes', btrim(coalesce(p_item->>'notes', '')), 'reminderDays', (p_item->>'reminderDays')::integer,
    'targetKind', v_kind, 'targetId', v_target, 'status', v_status,
    'version', coalesce((v_old->>'version')::integer, 0) + 1,
    'createdAt', coalesce(v_old->>'createdAt', v_now::text), 'updatedAt', v_now,
    'history', coalesce(v_old->'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'action', v_action, 'at', v_now, 'by', auth.uid(), 'date', v_date, 'time', v_time,
      'previousDate', v_old->>'date', 'previousTime', v_old->>'time'
    ))
  );
  insert into public.incident_agenda_cloud(user_id,id,data) values(p_owner_user_id,v_id,v_data)
    on conflict(user_id,id) do update set data = excluded.data, updated_at = v_now;
  return v_data;
end $$;
revoke all on function public.save_incident_agenda_item(uuid,jsonb,integer) from public, anon;
grant execute on function public.save_incident_agenda_item(uuid,jsonb,integer) to authenticated;
do $$ begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime') and not exists(
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'incident_agenda_cloud'
  ) then alter publication supabase_realtime add table public.incident_agenda_cloud; end if;
end $$;
