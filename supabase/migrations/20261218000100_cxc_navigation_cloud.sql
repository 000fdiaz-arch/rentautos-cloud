-- Private daily navigation preferences. Collection records and payments are untouched.
create table if not exists public.cxc_v21_navigation_cloud (
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  navigation_date date not null,
  portfolio_id text not null check (portfolio_id ~ '^[a-zA-Z0-9_-]{1,80}$'),
  state_key text not null check (length(state_key) between 1 and 2048 and (state_key='view' or state_key like 'selection:%')),
  data jsonb not null check (jsonb_typeof(data)='object' and octet_length(data::text)<=262144),
  revision bigint not null default 1 check (revision>0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, actor_id, navigation_date, portfolio_id, state_key)
);
alter table public.cxc_v21_navigation_cloud enable row level security;
drop policy if exists cxc_navigation_own_read on public.cxc_v21_navigation_cloud;
create policy cxc_navigation_own_read on public.cxc_v21_navigation_cloud for select to authenticated
  using (actor_id=(select auth.uid()) and navigation_date=(now() at time zone 'America/Panama')::date
    and (select public.can_view_owner_screen(user_id,'receivables')));
drop policy if exists cxc_navigation_own_insert on public.cxc_v21_navigation_cloud;
create policy cxc_navigation_own_insert on public.cxc_v21_navigation_cloud for insert to authenticated
  with check (actor_id=(select auth.uid()) and navigation_date=(now() at time zone 'America/Panama')::date
    and (select public.can_view_owner_screen(user_id,'receivables')));
drop policy if exists cxc_navigation_own_update on public.cxc_v21_navigation_cloud;
create policy cxc_navigation_own_update on public.cxc_v21_navigation_cloud for update to authenticated
  using (actor_id=(select auth.uid()) and navigation_date=(now() at time zone 'America/Panama')::date
    and (select public.can_view_owner_screen(user_id,'receivables')))
  with check (actor_id=(select auth.uid()) and navigation_date=(now() at time zone 'America/Panama')::date
    and (select public.can_view_owner_screen(user_id,'receivables')));
revoke all on public.cxc_v21_navigation_cloud from anon,authenticated;
grant select,insert,update on public.cxc_v21_navigation_cloud to authenticated;

create or replace function public.read_cxc_v21_navigation(p_user_id uuid,p_actor_id uuid,p_navigation_date date,p_portfolio_id text)
returns jsonb language plpgsql security invoker set search_path=public as $$
begin
  if auth.uid() is null or p_actor_id is distinct from auth.uid() or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a este recorrido' using errcode='42501';
  end if;
  if p_navigation_date is distinct from (now() at time zone 'America/Panama')::date then
    raise exception 'El día del recorrido cambió. Actualiza la página.' using errcode='22023';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('key',state_key,'value',data,'revision',revision) order by state_key),'[]'::jsonb)
    from public.cxc_v21_navigation_cloud where user_id=p_user_id and actor_id=p_actor_id
      and navigation_date=p_navigation_date and portfolio_id=p_portfolio_id);
end $$;

create or replace function public.save_cxc_v21_navigation(p_user_id uuid,p_actor_id uuid,p_navigation_date date,p_portfolio_id text,
  p_state_key text,p_data jsonb,p_expected_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare saved public.cxc_v21_navigation_cloud%rowtype; applied boolean;
begin
  if auth.uid() is null or p_actor_id is distinct from auth.uid() or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a este recorrido' using errcode='42501';
  end if;
  if p_navigation_date is distinct from (now() at time zone 'America/Panama')::date then
    raise exception 'El día del recorrido cambió. Actualiza la página.' using errcode='22023';
  end if;
  if p_expected_revision is null or p_expected_revision<0 then raise exception 'Revisión inválida' using errcode='22023'; end if;
  if p_expected_revision=0 then
    insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data)
      values(p_user_id,p_actor_id,p_navigation_date,p_portfolio_id,p_state_key,p_data)
      on conflict do nothing returning * into saved;
  else
    update public.cxc_v21_navigation_cloud set data=p_data,revision=revision+1,updated_at=clock_timestamp()
      where user_id=p_user_id and actor_id=p_actor_id and navigation_date=p_navigation_date
        and portfolio_id=p_portfolio_id and state_key=p_state_key and revision=p_expected_revision returning * into saved;
  end if;
  applied:=found;
  if not applied then
    select * into saved from public.cxc_v21_navigation_cloud where user_id=p_user_id and actor_id=p_actor_id
      and navigation_date=p_navigation_date and portfolio_id=p_portfolio_id and state_key=p_state_key;
    if not found then raise exception 'No se encontró la revisión del recorrido. Actualiza la página.'; end if;
  end if;
  return jsonb_build_object('saved',applied,'row',jsonb_build_object('key',saved.state_key,'value',saved.data,'revision',saved.revision));
end $$;
revoke all on function public.read_cxc_v21_navigation(uuid,uuid,date,text) from public,anon;
revoke all on function public.save_cxc_v21_navigation(uuid,uuid,date,text,text,jsonb,bigint) from public,anon;
grant execute on function public.read_cxc_v21_navigation(uuid,uuid,date,text) to authenticated;
grant execute on function public.save_cxc_v21_navigation(uuid,uuid,date,text,text,jsonb,bigint) to authenticated;
notify pgrst,'reload schema';
