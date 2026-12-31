-- A collector starts each Panama business day with one explicitly confirmed
-- portfolio clear. Installing this migration never clears existing management.
create table if not exists public.cxc_v21_daily_start_policy (
 singleton boolean primary key default true check(singleton),
 starts_on date not null
);
insert into public.cxc_v21_daily_start_policy(singleton,starts_on)
 values(true,timezone('America/Panama',clock_timestamp())::date+1) on conflict do nothing;
create table if not exists public.cxc_v21_daily_management_clears (
 user_id uuid not null references auth.users(id) on delete cascade,
 portfolio_id text not null,cleared_date date not null,
 cleared_at timestamptz not null,cleared_by uuid references auth.users(id) on delete set null,
 primary key(user_id,portfolio_id)
);
alter table public.cxc_v21_daily_start_policy enable row level security;
alter table public.cxc_v21_daily_management_clears enable row level security;
revoke all on public.cxc_v21_daily_start_policy,public.cxc_v21_daily_management_clears from public,anon,authenticated;

create or replace function public._cxc_business_day()
returns date language sql volatile security definer set search_path='' as $$
 select timezone('America/Panama',clock_timestamp())::date;
$$;
create or replace function public._cxc_daily_start_status(p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=public._cxc_business_day();starts date;config jsonb;rev integer;collector jsonb;
 mark public.cxc_v21_daily_management_clears;exempt boolean;
begin
 select starts_on into starts from public.cxc_v21_daily_start_policy where singleton;
 if starts is null then raise exception 'No se pudo comprobar el inicio de gestión' using errcode='55000';end if;
 exempt:=coalesce(public.has_role('admin'::public.app_role),false)
   or not coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false);
 select data,revision into config,rev from public.receivables_portfolios_cloud where user_id=p_owner;
 select value into collector from jsonb_array_elements(config->'collectors')
   where value->>'userId'=auth.uid()::text order by value->>'id' limit 1;
 select * into mark from public.cxc_v21_daily_management_clears
   where user_id=p_owner and portfolio_id=collector->>'id';
 return jsonb_build_object('date',today,'startsOn',starts,'serverNow',clock_timestamp(),
   'exempt',exempt,'required',not exempt and today>=starts and (mark.cleared_date is distinct from today),
   'portfolioId',collector->>'id','portfolioName',collector->>'name','revision',coalesce(rev,0),
   'clearedDate',mark.cleared_date,'clearedAt',mark.cleared_at);
end $$;
create or replace function public.read_cxc_v21_daily_start(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes permiso para consultar el inicio de gestión' using errcode='42501';end if;
 return public._cxc_daily_start_status(p_user_id);
end $$;
create or replace function public._cxc_assert_daily_start(p_owner uuid)
returns void language plpgsql security definer set search_path='' as $$
declare status jsonb;begin
 status:=public._cxc_daily_start_status(p_owner);
 if (status->>'required')::boolean then
  raise exception 'Antes de comenzar, limpia la gestión de tu cartera para hoy.' using errcode='P0001',hint='CXC_DAILY_CLEAR_REQUIRED';end if;
end $$;

-- Preserve the existing session, generation and concurrency checks. Only a
-- successful clear records today's start, in the same transaction as the reset.
create or replace function public._cxc_management_did_clear(p_owner uuid,p_scope text)
returns void language plpgsql security definer set search_path=public as $$
begin
 insert into public.cxc_v21_management_generations(user_id,portfolio_id,generation) values(p_owner,p_scope,1)
 on conflict(user_id,portfolio_id) do update set generation=cxc_v21_management_generations.generation+1;
 perform public.reset_cxc_v21_navigation(p_owner,p_scope);
 insert into public.cxc_v21_daily_management_clears(user_id,portfolio_id,cleared_date,cleared_at,cleared_by)
 select p_owner,c->>'id',timezone('America/Panama',transaction_timestamp())::date,clock_timestamp(),auth.uid()
 from public.receivables_portfolios_cloud p cross join lateral jsonb_array_elements(p.data->'collectors') c
 where p.user_id=p_owner and (p_scope='all' or c->>'id'=p_scope)
 on conflict(user_id,portfolio_id) do update set cleared_date=excluded.cleared_date,
   cleared_at=excluded.cleared_at,cleared_by=excluded.cleared_by;
end $$;
-- Keep the installed HTTP conflict translation and every existing session
-- check. Replacing an older source copy would undo the PostgREST retry repair.
do $daily_guard$
declare fn record;definition text;patched text;
 marker constant text:='perform pg_advisory_xact_lock(hashtextextended(''cxc-management:''||p_owner,0));';
 addition constant text:='perform public._cxc_assert_daily_start(p_owner);';
begin
 select p.oid,p.prosrc into fn from pg_proc p
  where p.oid='public._cxc_management_assert_session(uuid,text,uuid,jsonb)'::regprocedure;
 if position(addition in fn.prosrc)>0 then return;end if;
 if (length(fn.prosrc)-length(replace(fn.prosrc,marker,'')))/length(marker)<>1 then
  raise exception 'No se pudo localizar la protección de sesión instalada; no se modificó' using errcode='55000';end if;
 definition:=pg_get_functiondef(fn.oid);
 patched:=replace(fn.prosrc,marker,marker||E'\n '||addition);
 execute replace(definition,fn.prosrc,patched);
end $daily_guard$;

create or replace function public.start_cxc_v21_collection_day(p_user_id uuid,p_date date,p_portfolio text,
 p_revision integer,p_session_id uuid,p_confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare status jsonb;expected jsonb;ignored jsonb;
begin
 if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false)
  or coalesce(public.has_role('admin'::public.app_role),false) then
  raise exception 'Este inicio de gestión corresponde a los cobradores' using errcode='42501';end if;
 if upper(btrim(coalesce(p_confirmation,'')))<>'LIMPIAR GESTION' then
  raise exception 'Escribe LIMPIAR GESTION para confirmar la limpieza' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));
 status:=public._cxc_daily_start_status(p_user_id);
 if p_date is distinct from (status->>'date')::date then
  raise exception 'La fecha cambió. Comprueba el inicio del día antes de limpiar.' using errcode='22023';end if;
 if p_portfolio is null or p_portfolio='all' or p_portfolio is distinct from status->>'portfolioId' then
  raise exception 'Solo puedes iniciar la gestión de tu cartera asignada' using errcode='42501';end if;
 -- A second click/device or retry after a lost acknowledgement must never
 -- clear work that was saved after today's first successful start.
 if not (status->>'required')::boolean then return status;end if;
 if p_revision is distinct from (status->>'revision')::integer then
  raise sqlstate 'PGRST' using message='{"code":"40001","message":"La distribución cambió. Comprueba tu cartera antes de limpiar.","details":null,"hint":null}',
    detail='{"status":409,"headers":{}}';end if;
 perform public._cxc_management_assert_clear(p_user_id,p_portfolio,p_session_id);
 select coalesce(jsonb_object_agg(m.client_id,m.data),'{}'::jsonb) into expected
 from public.street_management_items_cloud m where m.user_id=p_user_id
  and m.client_id in(select * from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio));
 ignored:=public.clear_cxc_v21_portfolio_management_protected(p_user_id,p_date,p_portfolio,p_revision,expected,p_session_id);
 status:=public._cxc_daily_start_status(p_user_id);
 if (status->>'date')::date is distinct from p_date or (status->>'required')::boolean then
  raise exception 'La fecha cambió durante la limpieza. Comprueba el día y vuelve a confirmar.' using errcode='22023';end if;
 return status;
end $$;
revoke all on function public._cxc_business_day(),public._cxc_daily_start_status(uuid),public._cxc_assert_daily_start(uuid),
 public._cxc_management_did_clear(uuid,text),public._cxc_management_assert_session(uuid,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.read_cxc_v21_daily_start(uuid),public.start_cxc_v21_collection_day(uuid,date,text,integer,uuid,text) from public,anon;
grant execute on function public.read_cxc_v21_daily_start(uuid),public.start_cxc_v21_collection_day(uuid,date,text,integer,uuid,text) to authenticated;
notify pgrst,'reload schema';
