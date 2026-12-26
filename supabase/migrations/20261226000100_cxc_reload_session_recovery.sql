-- Reloads start a new epoch before editing. Retired pre-protocol sessions cannot
-- renew, reclaim or reactivate their activity after the new screen takes over.
create table if not exists public.cxc_v21_session_lifecycle (
 user_id uuid not null references auth.users(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null, epoch bigint not null check(epoch>=0),
 retired boolean not null default false, updated_at timestamptz not null default clock_timestamp(),
 primary key(user_id,actor_id,session_id)
);
alter table public.cxc_v21_session_lifecycle enable row level security;
revoke all on public.cxc_v21_session_lifecycle from public,anon,authenticated;

create or replace function public.prepare_cxc_v21_management_session(p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_epoch bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare previous_epoch bigint;is_retired boolean;released integer;begin
 if auth.uid() is null or p_session_id is null or not coalesce(public._cxc_management_scope(p_user_id,p_portfolio_id),false) then
  raise exception 'No puedes preparar esta cartera' using errcode='42501';end if;
 if p_epoch is null or p_epoch<1 or p_epoch>9007199254740991 then raise exception 'Versión de sesión inválida' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));
 if exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and session_id=p_session_id and actor_id<>auth.uid())
  or exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_user_id and session_id=p_session_id and actor_id<>auth.uid())
  or exists(select 1 from public.cxc_sunday_unit_reservations where user_id=p_user_id and session_id=p_session_id and actor_id<>auth.uid()) then
  raise exception 'La sesión pertenece a otro usuario' using errcode='42501';end if;
 select epoch,retired into previous_epoch,is_retired from public.cxc_v21_session_lifecycle
  where user_id=p_user_id and actor_id=auth.uid() and session_id=p_session_id for update;
 if previous_epoch>p_epoch then raise exception 'Esta sesión se recuperó en otra pantalla. Recarga para continuar; tus cambios pendientes se conservan.' using errcode='55000';end if;
 if previous_epoch=p_epoch and not is_retired then return jsonb_build_object('prepared',true,'epoch',p_epoch,'released',0);end if;
 insert into public.cxc_v21_session_lifecycle(user_id,actor_id,session_id,epoch,retired,updated_at)
  values(p_user_id,auth.uid(),p_session_id,p_epoch,false,clock_timestamp())
  on conflict(user_id,actor_id,session_id) do update set epoch=excluded.epoch,retired=false,updated_at=excluded.updated_at;
 -- Mark only this user's unregistered, older-version sessions as retired. Other
 -- registered tabs/devices and other collectors retain their current reservations.
 insert into public.cxc_v21_session_lifecycle(user_id,actor_id,session_id,epoch,retired)
  select user_id,actor_id,session_id,0,true from (
   select user_id,actor_id,session_id from public.cxc_sunday_unit_reservations
   union select user_id,actor_id,session_id from public.cxc_v21_management_activity_cloud
  ) old where old.user_id=p_user_id and old.actor_id=auth.uid() and old.session_id<>p_session_id
   and not exists(select 1 from public.cxc_v21_session_lifecycle current where current.user_id=old.user_id and current.actor_id=old.actor_id and current.session_id=old.session_id)
  on conflict do nothing;
 delete from public.cxc_sunday_unit_reservations r where r.user_id=p_user_id and r.actor_id=auth.uid()
  and (r.session_id=p_session_id or exists(select 1 from public.cxc_v21_session_lifecycle s where s.user_id=r.user_id and s.actor_id=r.actor_id and s.session_id=r.session_id and s.retired));
 get diagnostics released=row_count;
 delete from public.cxc_v21_management_activity_cloud a where a.user_id=p_user_id and a.actor_id=auth.uid()
  and (a.session_id=p_session_id or exists(select 1 from public.cxc_v21_session_lifecycle s where s.user_id=a.user_id and s.actor_id=a.actor_id and s.session_id=a.session_id and s.retired));
 return jsonb_build_object('prepared',true,'epoch',p_epoch,'released',released);
end $$;

do $$begin
 if to_regprocedure('public._cxc_update_reservation_before_reload(uuid,uuid,text,text,text,uuid)') is null then
  alter function public.update_cxc_sunday_unit_reservation(uuid,uuid,text,text,text,uuid) rename to _cxc_update_reservation_before_reload;
 end if;
 if to_regprocedure('public._cxc_activity_before_reload(uuid,uuid,text,boolean,jsonb)') is null then
  alter function public.cxc_v21_management_activity(uuid,uuid,text,boolean,jsonb) rename to _cxc_activity_before_reload;
 end if;
end $$;
create or replace function public.update_cxc_sunday_unit_reservation(p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_client_id text,p_action text,p_reservation_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or p_session_id is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes permiso para reservar este auto' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));
 if p_action is distinct from 'release' and exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and actor_id=auth.uid() and session_id=p_session_id and retired) then
  raise exception 'Esta sesión se recuperó al recargar. Recarga esta pantalla para continuar; tus cambios pendientes se conservan.' using errcode='55000';end if;
 if p_action is distinct from 'release'
  and exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and actor_id=auth.uid() and epoch>0)
  and not exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and actor_id=auth.uid() and session_id=p_session_id and epoch>0 and not retired) then
  raise exception 'Recarga esta pantalla para actualizar la sesión de gestión; tus cambios pendientes se conservan.' using errcode='55000';end if;
 return public._cxc_update_reservation_before_reload(p_user_id,p_session_id,p_portfolio_id,p_client_id,p_action,p_reservation_id);
end $$;
create or replace function public.cxc_v21_management_activity(p_user_id uuid,p_session_id uuid,p_portfolio_id text,p_active boolean,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 if p_session_id is null or not coalesce(public._cxc_management_scope(p_user_id,p_portfolio_id),false) then
  raise exception 'No puedes gestionar esta cartera' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_user_id,0));
 if p_active is distinct from false and exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and actor_id=auth.uid() and session_id=p_session_id and retired) then
  raise exception 'Esta sesión se recuperó al recargar. Recarga esta pantalla para continuar; tus cambios pendientes se conservan.' using errcode='55000';end if;
 if p_active=false and exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_user_id and actor_id=auth.uid() and session_id=p_session_id and retired) then
  return jsonb_build_object('generation',public._cxc_management_generation(p_user_id,p_portfolio_id),'blocked',false,'expiresAt',null);end if;
 return public._cxc_activity_before_reload(p_user_id,p_session_id,p_portfolio_id,p_active,p_expected);
end $$;
create or replace function public._cxc_management_assert_clear(p_owner uuid,p_scope text,p_session uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public._cxc_management_scope(p_owner,p_scope) then raise exception 'No puedes limpiar esta cartera' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('cxc-management:'||p_owner,0));
 if exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_owner and actor_id=auth.uid() and epoch>0)
  and not exists(select 1 from public.cxc_v21_session_lifecycle where user_id=p_owner and actor_id=auth.uid() and session_id=p_session and epoch>0 and not retired) then
  raise exception 'Esta sesión se recuperó al recargar. Recarga esta pantalla para continuar; tus cambios pendientes se conservan.' using errcode='55000';end if;
 if exists(select 1 from public.cxc_v21_management_activity_cloud where user_id=p_owner and active and expires_at>clock_timestamp()
  and (p_scope='all' or portfolio_id='all' or portfolio_id=p_scope)
  and not(coalesce(session_id=p_session,false) and actor_id=auth.uid())) then
  raise exception 'No puedes limpiar: hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios.' using errcode='55P03';end if;
end $$;
revoke all on function public._cxc_management_assert_clear(uuid,text,uuid),public._cxc_update_reservation_before_reload(uuid,uuid,text,text,text,uuid),public._cxc_activity_before_reload(uuid,uuid,text,boolean,jsonb) from public,anon,authenticated;
-- Also fence cached calls and the pre-existing internal advance function at the
-- row boundary, so no older execution plan can resurrect a retired session.
create or replace function public._cxc_reject_retired_session_row()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from public.cxc_v21_session_lifecycle where user_id=new.user_id and actor_id=new.actor_id and session_id=new.session_id and retired) then
  raise exception 'Esta sesión se recuperó al recargar. Recarga esta pantalla para continuar; tus cambios pendientes se conservan.' using errcode='55000';end if;
 if exists(select 1 from public.cxc_v21_session_lifecycle where user_id=new.user_id and actor_id=new.actor_id and epoch>0)
  and not exists(select 1 from public.cxc_v21_session_lifecycle where user_id=new.user_id and actor_id=new.actor_id and session_id=new.session_id and epoch>0 and not retired) then
  raise exception 'Recarga esta pantalla para actualizar la sesión de gestión; tus cambios pendientes se conservan.' using errcode='55000';end if;
 return new;
end $$;
revoke all on function public._cxc_reject_retired_session_row() from public,anon,authenticated;
drop trigger if exists cxc_lifecycle_reservation_guard on public.cxc_sunday_unit_reservations;
create trigger cxc_lifecycle_reservation_guard before insert or update on public.cxc_sunday_unit_reservations for each row execute function public._cxc_reject_retired_session_row();
drop trigger if exists cxc_lifecycle_activity_guard on public.cxc_v21_management_activity_cloud;
create trigger cxc_lifecycle_activity_guard before insert or update on public.cxc_v21_management_activity_cloud for each row when(new.active) execute function public._cxc_reject_retired_session_row();
revoke all on function public.prepare_cxc_v21_management_session(uuid,uuid,text,bigint),public.update_cxc_sunday_unit_reservation(uuid,uuid,text,text,text,uuid),public.cxc_v21_management_activity(uuid,uuid,text,boolean,jsonb) from public,anon;
grant execute on function public.prepare_cxc_v21_management_session(uuid,uuid,text,bigint),public.update_cxc_sunday_unit_reservation(uuid,uuid,text,text,text,uuid),public.cxc_v21_management_activity(uuid,uuid,text,boolean,jsonb) to authenticated;
notify pgrst,'reload schema';
