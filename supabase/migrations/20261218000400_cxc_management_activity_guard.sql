-- Shared activity leases and clear operations serialize on the same owner lock.
-- A generation fences out saves from suspended/offline workspaces after a clear.
create table if not exists public.cxc_v21_management_activity_cloud(
 user_id uuid not null references auth.users(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,portfolio_id text not null,
 active boolean not null default false,expires_at timestamptz not null,
 primary key(user_id,session_id)
);
create index if not exists cxc_management_activity_scope on public.cxc_v21_management_activity_cloud(user_id,portfolio_id,expires_at) where active;
create table if not exists public.cxc_v21_management_generations(
 user_id uuid not null references auth.users(id) on delete cascade,portfolio_id text not null,
 generation bigint not null default 0,primary key(user_id,portfolio_id)
);
alter table public.cxc_v21_management_activity_cloud enable row level security;
alter table public.cxc_v21_management_generations enable row level security;
revoke all on public.cxc_v21_management_activity_cloud,public.cxc_v21_management_generations from anon,authenticated;
grant select on public.cxc_v21_management_activity_cloud to authenticated;
drop policy if exists cxc_activity_read on public.cxc_v21_management_activity_cloud;
create policy cxc_activity_read on public.cxc_v21_management_activity_cloud for select to authenticated using
 ((select public.can_view_owner_screen(user_id,'receivables')));

create or replace function public._cxc_management_scope(p_owner uuid,p_scope text)
returns boolean language sql stable security definer set search_path=public as $$
 select auth.uid() is not null and coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false)
 and (coalesce(public.has_role('admin'::public.app_role),false) or p_scope<>'all' and exists(
 select 1 from public.receivables_portfolios_cloud p cross join lateral jsonb_array_elements(p.data->'collectors') c
 where p.user_id=p_owner and c->>'id'=p_scope and c->>'userId'=auth.uid()::text));
$$;
create or replace function public._cxc_management_generation(p_owner uuid,p_scope text)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('all',coalesce((select generation from public.cxc_v21_management_generations where user_id=p_owner and portfolio_id='all'),0),
 'scope',case when p_scope='all' then coalesce((select sum(generation) from public.cxc_v21_management_generations where user_id=p_owner and portfolio_id<>'all'),0)
 else coalesce((select generation from public.cxc_v21_management_generations where user_id=p_owner and portfolio_id=p_scope),0) end);
$$;
create or replace function public.cxc_v21_management_activity(p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_active boolean,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare current_generation jsonb; blocked boolean;deadline timestamptz;
begin
 if not public._cxc_management_scope(p_user_id,p_portfolio_id) or p_session_id is null then raise exception 'No puedes gestionar esta cartera' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));
 current_generation:=public._cxc_management_generation(p_user_id,p_portfolio_id);
 if p_active is true and p_expected is distinct from current_generation then
  raise exception 'La gestión se reinició en otro equipo. Tus cambios permanecen en esta pantalla; no se han sobrescrito.' using errcode='40001';end if;
 if exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_user_id and session_id=p_session_id and actor_id<>auth.uid()) then
  raise exception 'La sesión pertenece a otro usuario' using errcode='42501';end if;
 if p_active is not null then
  deadline:=clock_timestamp()+interval '2 minutes';
  insert into public.cxc_v21_management_activity_cloud(user_id,actor_id,session_id,portfolio_id,active,expires_at)
   values(p_user_id,auth.uid(),p_session_id,p_portfolio_id,p_active,deadline)
   on conflict(user_id,session_id) do update set portfolio_id=excluded.portfolio_id,active=excluded.active,expires_at=excluded.expires_at;
 end if;
 select exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_user_id and active and expires_at>clock_timestamp()
  and (p_portfolio_id='all' or portfolio_id='all' or portfolio_id=p_portfolio_id)
  and not(session_id=p_session_id and actor_id=auth.uid())) into blocked;
 return jsonb_build_object('generation',current_generation,'blocked',blocked,'expiresAt',deadline);
end $$;

create or replace function public._cxc_management_assert_session(p_owner uuid,p_scope text,p_session uuid,p_generation jsonb)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public._cxc_management_scope(p_owner,p_scope) then raise exception 'No puedes gestionar esta cartera' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_owner,0));
 if p_generation is distinct from public._cxc_management_generation(p_owner,p_scope) then
  raise exception 'La gestión se reinició en otro equipo. Tus cambios permanecen en esta pantalla; no se han sobrescrito.' using errcode='40001';end if;
 if not exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_owner and actor_id=auth.uid() and session_id=p_session
  and portfolio_id=p_scope and active and expires_at>clock_timestamp()) then
  raise exception 'No se pudo confirmar la gestión en curso. Reintenta sin cerrar esta pantalla.' using errcode='55000';end if;
end $$;
create or replace function public._cxc_management_assert_clear(p_owner uuid,p_scope text,p_session uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public._cxc_management_scope(p_owner,p_scope) then raise exception 'No puedes limpiar esta cartera' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_owner,0));
 if exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_owner and active and expires_at>clock_timestamp()
  and (p_scope='all' or portfolio_id='all' or portfolio_id=p_scope)
  and not(coalesce(session_id=p_session,false) and actor_id=auth.uid())) then
  raise exception 'No puedes limpiar: hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios.' using errcode='55P03';end if;
end $$;
create or replace function public._cxc_management_did_clear(p_owner uuid,p_scope text)
returns void language plpgsql security definer set search_path=public as $$
begin
 insert into public.cxc_v21_management_generations(user_id,portfolio_id,generation) values(p_owner,p_scope,1)
 on conflict(user_id,portfolio_id) do update set generation=cxc_v21_management_generations.generation+1;
 perform public.reset_cxc_v21_navigation(p_owner,p_scope);
end $$;

-- Preserve existing financial logic and authorization; every public clear entry point
-- must use the activity guard, including clients using an older release.
do $$begin
 if to_regprocedure('public._cxc_clear_all_internal(uuid,date,jsonb,jsonb)') is null then
  alter function public.clear_cxc_v21_management(uuid,date,jsonb,jsonb) rename to _cxc_clear_all_internal;
 end if;
 if to_regprocedure('public._cxc_clear_portfolio_internal(uuid,date,text,integer,jsonb)') is null then
  alter function public.clear_cxc_v21_portfolio_management(uuid,date,text,integer,jsonb) rename to _cxc_clear_portfolio_internal;
 end if;
end $$;
create or replace function public.clear_cxc_v21_management_protected(p_user_id uuid,p_date date,p_expected jsonb,p_next jsonb,p_session_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;begin
 perform public._cxc_management_assert_clear(p_user_id,'all',p_session_id);
 result:=public._cxc_clear_all_internal(p_user_id,p_date,p_expected,p_next);
 perform public._cxc_management_did_clear(p_user_id,'all');return result;
end $$;
create or replace function public.clear_cxc_v21_portfolio_management_protected(p_user_id uuid,p_date date,p_portfolio text,p_revision integer,p_expected jsonb,p_session_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;begin
 perform public._cxc_management_assert_clear(p_user_id,p_portfolio,p_session_id);
 result:=public._cxc_clear_portfolio_internal(p_user_id,p_date,p_portfolio,p_revision,p_expected);
 perform public._cxc_management_did_clear(p_user_id,p_portfolio);return result;
end $$;
create or replace function public.clear_cxc_v21_management(p_user_id uuid,p_date date,p_expected jsonb,p_next jsonb)
returns jsonb language sql security invoker set search_path=public as $$select public.clear_cxc_v21_management_protected(p_user_id,p_date,p_expected,p_next,null);$$;
create or replace function public.clear_cxc_v21_portfolio_management(p_user_id uuid,p_date date,p_portfolio text,p_revision integer,p_expected jsonb)
returns jsonb language sql security invoker set search_path=public as $$select public.clear_cxc_v21_portfolio_management_protected(p_user_id,p_date,p_portfolio,p_revision,p_expected,null);$$;
create or replace function public.clear_cxc_v21_management_with_navigation(p_user_id uuid,p_date date,p_expected jsonb,p_next jsonb)
returns jsonb language sql security invoker set search_path=public as $$select public.clear_cxc_v21_management(p_user_id,p_date,p_expected,p_next);$$;
create or replace function public.clear_cxc_v21_portfolio_management_with_navigation(p_user_id uuid,p_date date,p_portfolio text,p_revision integer,p_expected jsonb)
returns jsonb language sql security invoker set search_path=public as $$select public.clear_cxc_v21_portfolio_management(p_user_id,p_date,p_portfolio,p_revision,p_expected);$$;

-- Atomic compare-and-set batch: the client keeps the existing merge rules, while
-- this transaction validates the lease and generation and serializes with clears.
create or replace function public.save_cxc_v21_management_protected(p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_changes jsonb)
returns void language plpgsql security invoker set search_path=public as $$
declare item jsonb;current_data jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 if jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'Cambios de gestión inválidos';end if;
 for item in select value from jsonb_array_elements(p_changes) order by value->>'id' loop
  if item->>'id'='__clearedAt' or length(item->>'id') not between 1 and 200 then raise exception 'Unidad de gestión inválida';end if;
  if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=item->>'id') then raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
  select data into current_data from public.street_management_items_cloud where user_id=p_user_id and client_id=item->>'id' for update;
  if coalesce(current_data,'null'::jsonb) is distinct from item->'expected' then raise exception 'La gestión cambió; reintenta el guardado.' using errcode='40001';end if;
  if item->'data'='null'::jsonb then delete from public.street_management_items_cloud where user_id=p_user_id and client_id=item->>'id';
  else
   if jsonb_typeof(item->'data') is distinct from 'object' then raise exception 'Registro de gestión inválido';end if;
   insert into public.street_management_items_cloud(user_id,client_id,data,updated_at) values(p_user_id,item->>'id',item->'data',clock_timestamp())
    on conflict(user_id,client_id) do update set data=excluded.data,updated_at=excluded.updated_at;
  end if;
 end loop;
end $$;
-- This helper is definer-only because the canonical portfolio reader is private.
alter function public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb) security definer;
create or replace function public.save_cxc_v21_contact_protected(p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_client_id text,p_date date,p_shift text,p_result text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=p_client_id) then raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
 insert into public.daily_contact_attempts_cloud(user_id,client_id,contact_date,shift,result) values(p_user_id,p_client_id,p_date,p_shift,p_result)
  on conflict(user_id,client_id,contact_date,shift) do update set result=excluded.result,updated_at=clock_timestamp()
  returning to_jsonb(daily_contact_attempts_cloud.*) into result;
 return result;
end $$;

revoke all on function public._cxc_clear_all_internal(uuid,date,jsonb,jsonb),public._cxc_clear_portfolio_internal(uuid,date,text,integer,jsonb) from public,anon,authenticated;
revoke all on function public._cxc_management_scope(uuid,text),public._cxc_management_generation(uuid,text),public._cxc_management_assert_session(uuid,text,uuid,jsonb),public._cxc_management_assert_clear(uuid,text,uuid),public._cxc_management_did_clear(uuid,text) from public,anon,authenticated;
revoke all on function public.cxc_v21_management_activity(uuid,uuid,text,boolean,jsonb),public.clear_cxc_v21_management_protected(uuid,date,jsonb,jsonb,uuid),public.clear_cxc_v21_portfolio_management_protected(uuid,date,text,integer,jsonb,uuid),public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb),public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text) from public,anon;
grant execute on function public.cxc_v21_management_activity(uuid,uuid,text,boolean,jsonb),public.clear_cxc_v21_management_protected(uuid,date,jsonb,jsonb,uuid),public.clear_cxc_v21_portfolio_management_protected(uuid,date,text,integer,jsonb,uuid),public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb),public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text) to authenticated;
revoke all on function public.clear_cxc_v21_management(uuid,date,jsonb,jsonb),public.clear_cxc_v21_portfolio_management(uuid,date,text,integer,jsonb) from public,anon;
grant execute on function public.clear_cxc_v21_management(uuid,date,jsonb,jsonb),public.clear_cxc_v21_portfolio_management(uuid,date,text,integer,jsonb) to authenticated;
do $$begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='cxc_v21_management_activity_cloud') then alter publication supabase_realtime add table public.cxc_v21_management_activity_cloud;end if;
end $$;
notify pgrst,'reload schema';
