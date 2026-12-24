-- Capture the authenticated publisher on every route entry, including direct
-- upserts and both CxC publication RPCs. Existing entries remain unattributed.
create table if not exists public.route_publication_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  client_id text not null,
  unit_id text,
  route_assignment text,
  published_at text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  published_by uuid,
  publisher_name text,
  source_table text not null
);

create index if not exists route_publication_events_client_idx
  on public.route_publication_events(user_id, client_id, recorded_at desc);

alter table public.route_publication_events enable row level security;
revoke all on public.route_publication_events from public, anon, authenticated;
grant select on public.route_publication_events to authenticated;
drop policy if exists route_publication_events_admin_read on public.route_publication_events;
create policy route_publication_events_admin_read on public.route_publication_events
  for select to authenticated using (exists (
    select 1 from public.user_profiles p where p.id = auth.uid()
      and p.is_active and p.role::text = 'admin'
      and coalesce(p.data_owner_user_id, p.id) = user_id
  ));

create or replace function public.stamp_route_publication_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new_publication boolean;
  v_actor uuid := auth.uid();
  v_name text;
  v_field text;
begin
  v_new_publication := coalesce(new.data->>'removedAt', '') = ''
    and nullif(new.data->>'publishedAt', '') is not null;
  if tg_op = 'UPDATE' then
    v_new_publication := v_new_publication and (
      new.data->>'publishedAt' is distinct from old.data->>'publishedAt'
      or coalesce(old.data->>'removedAt', '') <> ''
    );
  end if;

  if v_new_publication then
    select nullif(btrim(p.email), '') into v_name
      from public.user_profiles p where p.id = v_actor;
    new.data := (new.data - 'publishedBy' - 'publishedByName' - 'publishedRecordedAt')
      || jsonb_build_object('publishedBy', v_actor, 'publishedByName', v_name,
        'publishedRecordedAt', clock_timestamp());
  elsif tg_op = 'UPDATE' then
    -- A stale browser, removal or edit cannot replace the original attribution.
    foreach v_field in array array['publishedBy', 'publishedByName', 'publishedRecordedAt'] loop
      new.data := new.data - v_field;
      if old.data ? v_field then
        new.data := jsonb_set(new.data, array[v_field], old.data->v_field, true);
      end if;
    end loop;
  else
    new.data := new.data - 'publishedBy' - 'publishedByName' - 'publishedRecordedAt';
  end if;
  return new;
end;
$$;

create or replace function public.audit_route_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.data->>'removedAt', '') <> ''
    or nullif(new.data->>'publishedRecordedAt', '') is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.data->>'publishedRecordedAt' is not distinct from old.data->>'publishedRecordedAt'
      then return new; end if;
  end if;
  -- AFTER avoids phantom events from the INSERT branch of ON CONFLICT UPDATE.
  insert into public.route_publication_events(user_id, client_id, unit_id,
    route_assignment, published_at, recorded_at, published_by, publisher_name, source_table)
  values (new.user_id, new.client_id, new.data->>'unitId', new.data->>'routeAssignment',
    new.data->>'publishedAt', (new.data->>'publishedRecordedAt')::timestamptz,
    (new.data->>'publishedBy')::uuid, new.data->>'publishedByName', tg_table_name);
  return new;
end;
$$;

revoke all on function public.stamp_route_publication_actor() from public, anon, authenticated;
revoke all on function public.audit_route_publication() from public, anon, authenticated;

do $$
declare v_table text;
begin
  foreach v_table in array array['active_route_items_cloud', 'cxc_v2_active_route_items_cloud'] loop
    if to_regclass('public.' || v_table) is null then continue; end if;
    execute format('drop trigger if exists zz_route_publication_actor on public.%I', v_table);
    execute format('create trigger zz_route_publication_actor before insert or update on public.%I
      for each row execute function public.stamp_route_publication_actor()', v_table);
    execute format('drop trigger if exists route_publication_audit on public.%I', v_table);
    execute format('create trigger route_publication_audit after insert or update on public.%I
      for each row execute function public.audit_route_publication()', v_table);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
