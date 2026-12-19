-- One renewable lease per physical vehicle. Calendar and exclusivity are enforced server-side.
create table if not exists public.cxc_sunday_unit_reservations (
 user_id uuid not null references auth.users(id) on delete cascade,
 unit_key text not null, actor_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null, lease_id uuid not null, client_id text not null,
 collector_name text not null, expires_at timestamptz not null, updated_at timestamptz not null,
 primary key(user_id,unit_key), unique(user_id,lease_id)
);
alter table public.cxc_sunday_unit_reservations enable row level security;
revoke all on public.cxc_sunday_unit_reservations from anon,authenticated;
grant select on public.cxc_sunday_unit_reservations to authenticated;
drop policy if exists cxc_sunday_reservations_read on public.cxc_sunday_unit_reservations;
create policy cxc_sunday_reservations_read on public.cxc_sunday_unit_reservations for select to authenticated
 using ((select public.can_view_owner_screen(user_id,'receivables')));

create or replace function public._cxc_sunday_unit_key(p_owner uuid,p_client text)
returns text language plpgsql stable security definer set search_path=public as $$
declare unit text;begin
 select coalesce(nullif(btrim(data#>>'{activeProvisionalRental,unitId}'),''),data->>'unitId') into unit
 from public.clients_cloud where user_id=p_owner and id=p_client;
 if nullif(btrim(unit),'') is null then
  select unit_id into unit from public.fleet_units_cloud where user_id=p_owner and retired_at is null
   and 'fleet-'||lower(regexp_replace(unit_id,'[^a-zA-Z0-9]','','g'))=p_client limit 1;
 end if;
 unit:=upper(regexp_replace(coalesce(unit,''),'[^a-zA-Z0-9]','','g'));
 if length(unit) not between 1 and 80 then raise exception 'No se pudo identificar el auto de esta gestión' using errcode='22023';end if;
 return unit;
end $$;

create or replace function public.read_cxc_sunday_unit_reservations(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare stamp timestamptz:=clock_timestamp();begin
 if auth.uid() is null or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes acceso a estas reservas' using errcode='42501';end if;
 return jsonb_build_object('serverNow',stamp,'reservations',coalesce((select jsonb_agg(to_jsonb(r))
  from public.cxc_sunday_unit_reservations r where user_id=p_user_id and expires_at>stamp
   and extract(dow from timezone('America/Panama',stamp))=0),'[]'::jsonb));
end $$;

create or replace function public.update_cxc_sunday_unit_reservation(
 p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_client_id text,p_action text,p_reservation_id uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare stamp timestamptz;unit text;held public.cxc_sunday_unit_reservations;collector text;begin
 if auth.uid() is null or p_session_id is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes permiso para reservar este auto' using errcode='42501';end if;
 if p_action not in ('claim','renew','release') or p_action is null then raise exception 'Acción de reserva inválida' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));stamp:=clock_timestamp();
 if p_action='release' then
  delete from public.cxc_sunday_unit_reservations where user_id=p_user_id and actor_id=auth.uid()
   and session_id=p_session_id and lease_id=p_reservation_id;
  return jsonb_build_object('granted',false,'reservation',null,'serverNow',stamp);
 end if;
 if extract(dow from timezone('America/Panama',stamp))<>0 or not public._cxc_management_scope(p_user_id,p_portfolio_id)
  or not (coalesce(public.has_role('admin'::public.app_role),false) or public._cxc_sunday_access(p_user_id)) then
  raise exception 'Las reservas de cobranza solo están disponibles los domingos' using errcode='42501';end if;
 unit:=public._cxc_sunday_unit_key(p_user_id,p_client_id);
 select * into held from public.cxc_sunday_unit_reservations where user_id=p_user_id and unit_key=unit for update;
 if p_action='renew' then
  if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session_id
   or held.lease_id is distinct from p_reservation_id or held.expires_at<=stamp then
   return jsonb_build_object('granted',false,'reservation',case when held.expires_at>stamp then to_jsonb(held) else null end,'serverNow',stamp);end if;
 elsif held.expires_at>stamp then
  if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session_id then
   return jsonb_build_object('granted',false,'reservation',to_jsonb(held),'serverNow',stamp);end if;
 else
  -- A session works on one vehicle at a time. Other sessions may work on other vehicles.
  if exists(select 1 from public.cxc_sunday_unit_reservations where user_id=p_user_id and actor_id=auth.uid()
    and session_id=p_session_id and expires_at>stamp and unit_key<>unit) then
   raise exception 'Libera el auto anterior antes de reservar otro' using errcode='55P03';end if;
  select c->>'name' into collector from public.receivables_portfolios_cloud p,
   lateral jsonb_array_elements(p.data->'collectors') c where p.user_id=p_user_id and c->>'userId'=auth.uid()::text;
  insert into public.cxc_sunday_unit_reservations(user_id,unit_key,actor_id,session_id,lease_id,client_id,collector_name,expires_at,updated_at)
   values(p_user_id,unit,auth.uid(),p_session_id,gen_random_uuid(),p_client_id,coalesce(collector,'ADMIN'),stamp+interval '5 minutes',stamp)
   on conflict(user_id,unit_key) do update set actor_id=excluded.actor_id,session_id=excluded.session_id,lease_id=excluded.lease_id,
    client_id=excluded.client_id,collector_name=excluded.collector_name,expires_at=excluded.expires_at,updated_at=excluded.updated_at
   returning * into held;
 end if;
 update public.cxc_sunday_unit_reservations set expires_at=stamp+interval '5 minutes',updated_at=stamp
  where user_id=p_user_id and unit_key=unit returning * into held;
 return jsonb_build_object('granted',true,'reservation',to_jsonb(held),'serverNow',stamp);
end $$;

create or replace function public._cxc_sunday_assert_reservation(p_owner uuid,p_scope text,p_session uuid,p_client text,p_reservation uuid)
returns void language plpgsql security definer set search_path=public as $$
declare unit text;held public.cxc_sunday_unit_reservations;begin
 if extract(dow from timezone('America/Panama',clock_timestamp()))<>0 then return;end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_owner,0));
 unit:=public._cxc_sunday_unit_key(p_owner,p_client);
 select * into held from public.cxc_sunday_unit_reservations where user_id=p_owner and unit_key=unit for update;
 if held.actor_id is distinct from auth.uid() or held.session_id is distinct from p_session
  or held.lease_id is distinct from p_reservation or held.expires_at<=clock_timestamp() or p_reservation is null then
  raise exception 'Reserva el auto antes de guardar. Si lo tiene otro cobrador, espera a que lo libere.' using errcode='55P03';end if;
end $$;

revoke all on function public._cxc_sunday_unit_key(uuid,text),public._cxc_sunday_assert_reservation(uuid,text,uuid,text,uuid) from public,anon,authenticated;
revoke all on function public.read_cxc_sunday_unit_reservations(uuid),public.update_cxc_sunday_unit_reservation(uuid,uuid,text,text,text,uuid) from public,anon;
grant execute on function public.read_cxc_sunday_unit_reservations(uuid),public.update_cxc_sunday_unit_reservation(uuid,uuid,text,text,text,uuid) to authenticated;

create or replace function public.save_cxc_v21_management_protected(p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_changes jsonb)
returns void language plpgsql security invoker set search_path=public as $$
declare item jsonb;current_data jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 if jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'Cambios de gestión inválidos';end if;
 for item in select value from jsonb_array_elements(p_changes) order by value->>'id' loop
  perform public._cxc_sunday_assert_reservation(p_user_id,p_portfolio_id,p_session_id,item->>'id',(item->>'reservationId')::uuid);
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

create or replace function public.save_cxc_v21_contact_protected(p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_client_id text,p_date date,p_shift text,p_result text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 perform public._cxc_sunday_assert_reservation(p_user_id,p_portfolio_id,p_session_id,p_client_id,null);
 if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=p_client_id) then raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
 insert into public.daily_contact_attempts_cloud(user_id,client_id,contact_date,shift,result) values(p_user_id,p_client_id,p_date,p_shift,p_result)
  on conflict(user_id,client_id,contact_date,shift) do update set result=excluded.result,updated_at=clock_timestamp()
  returning to_jsonb(daily_contact_attempts_cloud.*) into result;
 return result;
end $$;

create or replace function public.save_cxc_v21_contact_protected(p_user_id uuid,p_portfolio_id text,p_session_id uuid,p_generation jsonb,p_client_id text,p_date date,p_shift text,p_result text,p_reservation_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;begin
 perform public._cxc_management_assert_session(p_user_id,p_portfolio_id,p_session_id,p_generation);
 perform public._cxc_sunday_assert_reservation(p_user_id,p_portfolio_id,p_session_id,p_client_id,p_reservation_id);
 if p_portfolio_id<>'all' and not exists(select 1 from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio_id) id where id=p_client_id) then raise exception 'La unidad no pertenece a tu cartera' using errcode='42501';end if;
 insert into public.daily_contact_attempts_cloud(user_id,client_id,contact_date,shift,result) values(p_user_id,p_client_id,p_date,p_shift,p_result)
  on conflict(user_id,client_id,contact_date,shift) do update set result=excluded.result,updated_at=clock_timestamp()
  returning to_jsonb(daily_contact_attempts_cloud.*) into result;
 return result;
end $$;

alter function public.save_cxc_v21_management_protected(uuid,text,uuid,jsonb,jsonb) security definer;
revoke all on function public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text,uuid) from public,anon;
grant execute on function public.save_cxc_v21_contact_protected(uuid,text,uuid,jsonb,text,date,text,text,uuid) to authenticated;

do $$begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='cxc_sunday_unit_reservations') then
  alter publication supabase_realtime add table public.cxc_sunday_unit_reservations;
 end if;
end $$;
notify pgrst,'reload schema';
