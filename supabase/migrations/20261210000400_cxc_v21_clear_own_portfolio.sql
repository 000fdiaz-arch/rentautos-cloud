-- Allow collectors to reset today's management only for their assigned portfolio.
-- Canonical client/unit ownership is read from the database, never from the payload.
create or replace function public.cxc_v21_portfolio_client_ids(p_owner uuid,p_portfolio text)
returns setof text language sql stable security definer set search_path = '' as $$
 with letters as (
  select jsonb_array_elements_text(collector->'groups') as letter
  from public.receivables_portfolios_cloud config,
   lateral jsonb_array_elements(config.data->'collectors') collector
  where config.user_id=p_owner and collector->>'id'=p_portfolio
 ), identities as (
  select c.id as client_id,coalesce(nullif(c.data->'activeProvisionalRental'->>'unitId',''),c.data->>'unitId') as unit_id,0 as priority
   from public.clients_cloud c where c.user_id=p_owner and coalesce(c.data->>'archivedAt','')=''
  union
  select 'fleet-'||regexp_replace(lower(f.unit_id),'[^a-z0-9]','','g'),f.unit_id,1
   from public.fleet_units_cloud f where f.user_id=p_owner and f.retired_at is null
 ), canonical as (
  select distinct on(client_id)client_id,unit_id from identities order by client_id,priority
 )
 select client_id from canonical where upper(left(btrim(unit_id),1))in(select letter from letters);
$$;
revoke all on function public.cxc_v21_portfolio_client_ids(uuid,text) from public,anon,authenticated;

create or replace function public.clear_cxc_v21_portfolio_management(
 p_user_id uuid,p_date date,p_portfolio text,p_revision integer,p_expected jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 config jsonb; config_revision integer; collector jsonb; client_ids text[]; current_row record;
 updated_data jsonb; preserved jsonb; attempts jsonb; route_data jsonb;
 stamp timestamptz:=clock_timestamp(); result jsonb;
begin
 if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false)
  or public.current_user_role()::text='buscador' then
  raise exception 'No tienes permiso para limpiar la gestión de esta cartera' using errcode='42501';
 end if;
 if p_date is distinct from timezone('America/Panama',stamp)::date then
  raise exception 'La fecha cambió; recarga antes de limpiar la gestión';
 end if;
 if jsonb_typeof(p_expected)is distinct from 'object' then raise exception 'La gestión enviada no es válida';end if;
 -- Shared lock also prevents a portfolio reassignment while this transaction runs.
 select data,revision into config,config_revision from public.receivables_portfolios_cloud where user_id=p_user_id for share;
 if config_revision is distinct from p_revision then
  raise exception 'La distribución cambió. Recarga antes de limpiar tu cartera' using errcode='40001';
 end if;
 select value into collector from jsonb_array_elements(config->'collectors')
  where value->>'id'=p_portfolio;
 if p_portfolio is null or p_portfolio='all' or collector is null
  or (not coalesce(public.has_role('admin'::public.app_role),false)and collector->>'userId'is distinct from auth.uid()::text) then
  raise exception 'Solo puedes limpiar tu cartera asignada. Actualiza la distribución' using errcode='42501';
 end if;
 select coalesce(array_agg(id),'{}'::text[])into client_ids from public.cxc_v21_portfolio_client_ids(p_user_id,p_portfolio)id;
 -- Only scoped records participate in conflict detection. Another collector's
 -- changes neither block this reset nor become part of the mutation.
 for current_row in select client_id,data from public.street_management_items_cloud
  where user_id=p_user_id and client_id=any(client_ids) order by client_id for update loop
  if not(p_expected?current_row.client_id)
   or (p_expected->current_row.client_id->>'updatedAt')is distinct from(current_row.data->>'updatedAt')then
   raise exception 'La gestión cambió en otra sesión. Recarga antes de limpiar' using errcode='40001';
  end if;
  select data into route_data from public.active_route_items_cloud
   where user_id=p_user_id and client_id=current_row.client_id
    and coalesce(data->>'removedAt','')='' and coalesce(data->>'routeInactiveAt','')='' for share;
  if current_row.data->>'isRouteTagged'='true' or current_row.data->>'status'in('route','route_collection','route_not_sent')or route_data is not null then
   updated_data:=current_row.data||jsonb_build_object('status','pending','isRouteTagged',true,'updatedAt',stamp);
  else
   select coalesce(jsonb_object_agg(key,value),'{}')into preserved from jsonb_each(current_row.data)
    where key in('supportNote','supportNoteUpdatedAt','priorityDebtCap','priorityDebtCapUpdatedAt','dailyContactAttemptsByDate');
   updated_data:=preserved||jsonb_build_object('status','unassigned','comment','','updatedAt',stamp);
  end if;
  if jsonb_typeof(updated_data->'dailyContactAttemptsByDate')='object'then
   attempts:=(updated_data->'dailyContactAttemptsByDate')-p_date::text;
   updated_data:=updated_data-'dailyContactAttemptsByDate';
   if attempts<>'{}'::jsonb then updated_data:=jsonb_set(updated_data,'{dailyContactAttemptsByDate}',attempts);end if;
  end if;
  if updated_data-ARRAY['status','comment','updatedAt']='{}'::jsonb then
   delete from public.street_management_items_cloud where user_id=p_user_id and client_id=current_row.client_id;
  else
   update public.street_management_items_cloud set data=updated_data,updated_at=stamp
    where user_id=p_user_id and client_id=current_row.client_id;
  end if;
 end loop;
 delete from public.daily_contact_attempts_cloud
  where user_id=p_user_id and contact_date=p_date and client_id=any(client_ids);
 -- Return the complete fresh owner snapshot so UI caches keep other portfolios.
 select coalesce(jsonb_object_agg(client_id,data),'{}')into result
  from public.street_management_items_cloud where user_id=p_user_id and client_id<>'__clearedAt';
 return jsonb_build_object('date',p_date,'scope',p_portfolio,'revision',config_revision,'records',result);
end;
$$;
revoke all on function public.clear_cxc_v21_portfolio_management(uuid,date,text,integer,jsonb) from public,anon;
grant execute on function public.clear_cxc_v21_portfolio_management(uuid,date,text,integer,jsonb) to authenticated;
notify pgrst,'reload schema';
