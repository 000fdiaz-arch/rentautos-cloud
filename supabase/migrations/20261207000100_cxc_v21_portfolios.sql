-- CxC 2.1: coordinación de carteras. Preparada para el despliegue; no ejecutar
-- contra producción durante la revisión local.
create or replace function public.is_valid_cxc_v21_portfolios(payload jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  collector jsonb; group_value jsonb; collector_id text; account_id text; letter text;
  ids text[] := '{}'; accounts text[] := '{}'; letters text[] := '{}';
begin
  if jsonb_typeof(payload) is distinct from 'object' or payload->'version' is distinct from '1'::jsonb
    or jsonb_typeof(payload->'collectors') is distinct from 'array' then return false; end if;
  if jsonb_array_length(payload->'collectors') not between 1 and 26 then return false; end if;
  for collector in select value from jsonb_array_elements(payload->'collectors') loop
    collector_id := collector->>'id'; account_id := lower(collector->>'userId');
    if jsonb_typeof(collector) is distinct from 'object'
      or jsonb_typeof(collector->'id') is distinct from 'string'
      or jsonb_typeof(collector->'name') is distinct from 'string'
      or coalesce(jsonb_typeof(collector->'userId'),'missing') not in ('null','string')
      or coalesce(collector_id,'') !~ '^[a-zA-Z0-9_-]{1,80}$' or collector_id = 'all' or collector_id = any(ids)
      or coalesce(length(btrim(collector->>'name')),0) not between 1 and 60
      or jsonb_typeof(collector->'groups') is distinct from 'array' or jsonb_typeof(collector->'emails') is distinct from 'array' then return false; end if;
    ids := array_append(ids, collector_id);
    if account_id is not null then
      if account_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or account_id = any(accounts) then return false; end if;
      accounts := array_append(accounts, account_id);
    end if;
    for group_value in select value from jsonb_array_elements(collector->'groups') loop
      letter := group_value #>> '{}';
      if jsonb_typeof(group_value) is distinct from 'string' or letter !~ '^[A-Z]$' or letter = any(letters) then return false; end if;
      letters := array_append(letters, letter);
    end loop;
    if exists (select 1 from jsonb_array_elements(collector->'emails') email where jsonb_typeof(email) <> 'string') then return false; end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;

create table if not exists public.receivables_portfolios_cloud (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check (public.is_valid_cxc_v21_portfolios(data)),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
alter table public.receivables_portfolios_cloud enable row level security;
drop policy if exists cxc_v21_portfolios_read on public.receivables_portfolios_cloud;
create policy cxc_v21_portfolios_read on public.receivables_portfolios_cloud
  for select to authenticated using ((select public.can_view_owner_screen(user_id, 'receivables')));
drop policy if exists cxc_v21_portfolios_insert on public.receivables_portfolios_cloud;
create policy cxc_v21_portfolios_insert on public.receivables_portfolios_cloud
  for insert to authenticated with check ((select public.has_role('admin'::public.app_role))
    and (select public.can_edit_owner_screen(user_id, 'receivables')));
drop policy if exists cxc_v21_portfolios_update on public.receivables_portfolios_cloud;
create policy cxc_v21_portfolios_update on public.receivables_portfolios_cloud
  for update to authenticated using ((select public.has_role('admin'::public.app_role))
    and (select public.can_edit_owner_screen(user_id, 'receivables')))
  with check ((select public.has_role('admin'::public.app_role))
    and (select public.can_edit_owner_screen(user_id, 'receivables')));
grant select, insert, update on public.receivables_portfolios_cloud to authenticated;

create or replace function public.check_cxc_v21_portfolios_revision()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.revision <> 1 then raise exception 'La revisión inicial debe ser 1'; end if;
  if tg_op = 'UPDATE' and (new.user_id <> old.user_id or new.revision <> old.revision + 1) then
    raise exception 'La distribución cambió; recarga antes de guardar';
  end if;
  new.updated_at := now(); return new;
end;
$$;
drop trigger if exists cxc_v21_portfolios_revision on public.receivables_portfolios_cloud;
create trigger cxc_v21_portfolios_revision before insert or update on public.receivables_portfolios_cloud
  for each row execute function public.check_cxc_v21_portfolios_revision();
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.receivables_portfolios_cloud;
  end if;
exception when duplicate_object then null;
end $$;
notify pgrst, 'reload schema';
