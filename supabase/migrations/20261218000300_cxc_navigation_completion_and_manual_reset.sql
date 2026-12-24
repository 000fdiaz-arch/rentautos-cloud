-- Navigation is a continuous workspace. Only an explicit management clear resets it.
-- Financial management RPCs retain their existing checks and run in the same transaction.
drop policy if exists cxc_navigation_own_read on public.cxc_v21_navigation_cloud;
drop policy if exists cxc_navigation_own_insert on public.cxc_v21_navigation_cloud;
drop policy if exists cxc_navigation_own_update on public.cxc_v21_navigation_cloud;
create policy cxc_navigation_own_read on public.cxc_v21_navigation_cloud for select to authenticated using
  (actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));
create policy cxc_navigation_own_insert on public.cxc_v21_navigation_cloud for insert to authenticated with check
  (actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));
create policy cxc_navigation_own_update on public.cxc_v21_navigation_cloud for update to authenticated using
  (actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables'))) with check
  (actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));

create or replace function public._cxc_navigation_format(p_owner uuid,p_scope text,p_key text,p_data jsonb,p_date date)
returns jsonb language plpgsql immutable set search_path=public as $$
declare k text; g text;
begin
  k:=regexp_replace(p_key,'^selection:'||p_owner||':[0-9]{4}-[0-9]{2}-[0-9]{2}:'||p_scope||':','selection:'||p_owner||':'||p_scope||':');
  if jsonb_typeof(p_data->'group')='string' then
    g:=regexp_replace(p_data->>'group','^'||p_owner||':[0-9]{4}-[0-9]{2}-[0-9]{2}:'||p_scope||':',p_owner||':'||p_scope||':');
  end if;
  -- Keep older clients readable during the rollout; new clients use the continuous epoch.
  if p_date is not null and p_date<>'1970-01-01'::date then
    k:=regexp_replace(k,'^selection:'||p_owner||':'||p_scope||':','selection:'||p_owner||':'||p_date||':'||p_scope||':');
    g:=regexp_replace(g,'^'||p_owner||':'||p_scope||':',p_owner||':'||p_date||':'||p_scope||':');
  end if;
  if g is not null then p_data:=jsonb_set(p_data,'{group}',to_jsonb(g));end if;
  return jsonb_build_object('key',k,'value',p_data);
end $$;
revoke all on function public._cxc_navigation_format(uuid,text,text,jsonb,date) from public,anon;
grant execute on function public._cxc_navigation_format(uuid,text,text,jsonb,date) to authenticated;

-- Preserve the most recent position of every existing account and turn once.
insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data,revision,updated_at)
select distinct on(user_id,actor_id,portfolio_id,formatted->>'key') user_id,actor_id,'1970-01-01'::date,portfolio_id,
  formatted->>'key',formatted->'value',revision+1000000,updated_at
from public.cxc_v21_navigation_cloud n
cross join lateral(select public._cxc_navigation_format(n.user_id,n.portfolio_id,n.state_key,n.data,'1970-01-01') formatted) f
where navigation_date<>'1970-01-01'::date
order by user_id,actor_id,portfolio_id,formatted->>'key',navigation_date desc,updated_at desc
on conflict do nothing;

create or replace function public.read_cxc_v21_navigation(p_user_id uuid,p_actor_id uuid,p_navigation_date date,p_portfolio_id text)
returns jsonb language plpgsql security invoker set search_path=public as $$
begin
  if auth.uid() is null or p_actor_id is distinct from auth.uid() or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a este recorrido' using errcode='42501';end if;
  return (select coalesce(jsonb_agg(public._cxc_navigation_format(user_id,portfolio_id,state_key,data,p_navigation_date)||jsonb_build_object('revision',revision) order by state_key),'[]'::jsonb)
    from public.cxc_v21_navigation_cloud where user_id=p_user_id and actor_id=p_actor_id and navigation_date='1970-01-01'::date and portfolio_id=p_portfolio_id);
end $$;

create or replace function public.save_cxc_v21_navigation(p_user_id uuid,p_actor_id uuid,p_navigation_date date,p_portfolio_id text,p_state_key text,p_data jsonb,p_expected_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare saved public.cxc_v21_navigation_cloud%rowtype; applied boolean; formatted jsonb;
begin
  if auth.uid() is null or p_actor_id is distinct from auth.uid() or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a este recorrido' using errcode='42501';end if;
  if p_expected_revision is null or p_expected_revision<0 then raise exception 'Revisión inválida' using errcode='22023';end if;
  formatted:=public._cxc_navigation_format(p_user_id,p_portfolio_id,p_state_key,p_data,'1970-01-01');
  if p_expected_revision=0 then
    insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data)
      values(p_user_id,p_actor_id,'1970-01-01',p_portfolio_id,formatted->>'key',formatted->'value') on conflict do nothing returning * into saved;
  else
    update public.cxc_v21_navigation_cloud set data=(formatted->'value')||case when state_key='view' and data?'resetId' then jsonb_build_object('resetId',data->'resetId') else '{}'::jsonb end,revision=revision+1,updated_at=clock_timestamp()
      where user_id=p_user_id and actor_id=p_actor_id and navigation_date='1970-01-01'::date and portfolio_id=p_portfolio_id
        and state_key=formatted->>'key' and revision=p_expected_revision returning * into saved;
  end if;
  applied:=found;
  if not applied then
    select * into saved from public.cxc_v21_navigation_cloud where user_id=p_user_id and actor_id=p_actor_id
      and navigation_date='1970-01-01'::date and portfolio_id=p_portfolio_id and state_key=formatted->>'key';
    if not found then raise exception 'No se encontró la revisión del recorrido. Actualiza la página.';end if;
  end if;
  return jsonb_build_object('saved',applied,'row',public._cxc_navigation_format(saved.user_id,saved.portfolio_id,saved.state_key,saved.data,p_navigation_date)||jsonb_build_object('revision',saved.revision));
end $$;

create table if not exists public.cxc_v21_navigation_completions(
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  portfolio_id text not null,
  completion_id uuid not null,
  completed_at timestamptz not null default clock_timestamp(),
  primary key(user_id,actor_id,portfolio_id,completion_id)
);
alter table public.cxc_v21_navigation_completions enable row level security;
revoke all on public.cxc_v21_navigation_completions from anon,authenticated;
grant select,insert on public.cxc_v21_navigation_completions to authenticated;
drop policy if exists cxc_completion_own_read on public.cxc_v21_navigation_completions;
create policy cxc_completion_own_read on public.cxc_v21_navigation_completions for select to authenticated using(actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));
drop policy if exists cxc_completion_own_insert on public.cxc_v21_navigation_completions;
create policy cxc_completion_own_insert on public.cxc_v21_navigation_completions for insert to authenticated with check(actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));

create or replace function public.complete_cxc_v21_navigation(p_user_id uuid,p_actor_id uuid,p_navigation_date date,p_portfolio_id text,p_completion_id uuid,p_state_key text,p_view jsonb,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare inserted boolean; formatted jsonb;
begin
  if auth.uid() is null or p_actor_id is distinct from auth.uid() or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
    raise exception 'No tienes acceso a este recorrido' using errcode='42501';end if;
  if p_state_key not like 'selection:%' or jsonb_typeof(p_view) is distinct from 'object' or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Posición de gestión inválida';end if;
  insert into public.cxc_v21_navigation_completions(user_id,actor_id,portfolio_id,completion_id)
    values(p_user_id,p_actor_id,p_portfolio_id,p_completion_id) on conflict do nothing;
  inserted:=found;
  if inserted then
    -- Every finish locks the shared view first. Concurrent finishes are ordered by the server.
    insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data)
      values(p_user_id,p_actor_id,'1970-01-01',p_portfolio_id,'view',p_view)
      on conflict(user_id,actor_id,navigation_date,portfolio_id,state_key) do update set data=excluded.data||case when cxc_v21_navigation_cloud.data?'resetId' then jsonb_build_object('resetId',cxc_v21_navigation_cloud.data->'resetId') else '{}'::jsonb end,revision=cxc_v21_navigation_cloud.revision+1,updated_at=clock_timestamp();
    formatted:=public._cxc_navigation_format(p_user_id,p_portfolio_id,p_state_key,p_data,'1970-01-01');
    insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data)
      values(p_user_id,p_actor_id,'1970-01-01',p_portfolio_id,formatted->>'key',formatted->'value')
      on conflict(user_id,actor_id,navigation_date,portfolio_id,state_key) do update set data=excluded.data,revision=cxc_v21_navigation_cloud.revision+1,updated_at=clock_timestamp();
  end if;
  -- A delayed retry returns the current workspace and cannot reclaim an older finish.
  return jsonb_build_object('applied',inserted,'rows',public.read_cxc_v21_navigation(p_user_id,p_actor_id,p_navigation_date,p_portfolio_id));
end $$;
revoke all on function public.complete_cxc_v21_navigation(uuid,uuid,date,text,uuid,text,jsonb,jsonb) from public,anon;
grant execute on function public.complete_cxc_v21_navigation(uuid,uuid,date,text,uuid,text,jsonb,jsonb) to authenticated;

create or replace function public.reset_cxc_v21_navigation(p_user_id uuid,p_portfolio_id text)
returns void language plpgsql security definer set search_path=public as $$
declare target record; reset_id text:=gen_random_uuid()::text;
begin
  if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false)
    or not(public.has_role('admin'::public.app_role) or p_portfolio_id<>'all' and exists(
      select 1 from public.receivables_portfolios_cloud p cross join lateral jsonb_array_elements(p.data->'collectors') c
      where p.user_id=p_user_id and c->>'id'=p_portfolio_id and c->>'userId'=auth.uid()::text)) then
    raise exception 'No puedes reiniciar esta cartera' using errcode='42501';end if;
  for target in select distinct actor_id,portfolio_id from public.cxc_v21_navigation_cloud
    where user_id=p_user_id and navigation_date='1970-01-01'::date and (p_portfolio_id='all' or portfolio_id=p_portfolio_id)
    order by actor_id,portfolio_id loop
    insert into public.cxc_v21_navigation_cloud(user_id,actor_id,navigation_date,portfolio_id,state_key,data)
      values(p_user_id,target.actor_id,'1970-01-01',target.portfolio_id,'view',jsonb_build_object('search','','contactFilter','morning','resetId',reset_id))
      on conflict(user_id,actor_id,navigation_date,portfolio_id,state_key) do update set data=excluded.data,revision=cxc_v21_navigation_cloud.revision+1,updated_at=clock_timestamp();
    update public.cxc_v21_navigation_cloud set data=jsonb_set(jsonb_set(data,'{rowId}','null'::jsonb),'{rowIds}','[]'::jsonb),revision=revision+1,updated_at=clock_timestamp()
      where user_id=p_user_id and actor_id=target.actor_id and navigation_date='1970-01-01'::date and portfolio_id=target.portfolio_id and state_key like 'selection:%';
  end loop;
end $$;
revoke all on function public.reset_cxc_v21_navigation(uuid,text) from public,anon;
grant execute on function public.reset_cxc_v21_navigation(uuid,text) to authenticated;

create or replace function public.clear_cxc_v21_management_with_navigation(p_user_id uuid,p_date date,p_expected jsonb,p_next jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb;
begin
  result:=public.clear_cxc_v21_management(p_user_id,p_date,p_expected,p_next);
  perform public.reset_cxc_v21_navigation(p_user_id,'all');return result;
end $$;
create or replace function public.clear_cxc_v21_portfolio_management_with_navigation(p_user_id uuid,p_date date,p_portfolio text,p_revision integer,p_expected jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb;
begin
  result:=public.clear_cxc_v21_portfolio_management(p_user_id,p_date,p_portfolio,p_revision,p_expected);
  perform public.reset_cxc_v21_navigation(p_user_id,p_portfolio);return result;
end $$;
revoke all on function public.clear_cxc_v21_management_with_navigation(uuid,date,jsonb,jsonb) from public,anon;
revoke all on function public.clear_cxc_v21_portfolio_management_with_navigation(uuid,date,text,integer,jsonb) from public,anon;
grant execute on function public.clear_cxc_v21_management_with_navigation(uuid,date,jsonb,jsonb) to authenticated;
grant execute on function public.clear_cxc_v21_portfolio_management_with_navigation(uuid,date,text,integer,jsonb) to authenticated;
notify pgrst,'reload schema';
