-- All route counters use the same PostgreSQL clock. No business data is read.
create or replace function public.read_route_server_time()
returns timestamptz language sql volatile security invoker set search_path = ''
as $$ select clock_timestamp(); $$;
revoke all on function public.read_route_server_time() from public, anon;
grant execute on function public.read_route_server_time() to authenticated;

-- A queued save can contain several complete preparations. Confirm every route
-- in that same transaction before acknowledging any of the management changes.
create or replace function public.save_cxc_v21_management_and_publish_routes(
  p_user_id uuid, p_portfolio_id text, p_session_id uuid, p_generation jsonb,
  p_changes jsonb, p_routes jsonb
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare preparation jsonb; confirmations jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_routes) is distinct from 'array' or jsonb_array_length(p_routes) not between 1 and 100 then
    raise exception 'Preparaciones de ruta inválidas.';
  end if;
  perform public.save_cxc_v21_management_protected(p_user_id,p_portfolio_id,p_session_id,p_generation,p_changes);
  for preparation in select value from jsonb_array_elements(p_routes) order by value#>>'{item,clientId}' loop
    if not exists (select 1 from jsonb_array_elements(p_changes) change
      where change->>'id'=preparation#>>'{item,clientId}' and change->'data' is not null and change->'data'<>'null'::jsonb) then
      raise exception 'La preparación no pertenece a este guardado.';
    end if;
    confirmations := confirmations || jsonb_build_array(public.publish_prepared_route_item_with_confirmation(
      p_user_id, preparation->'item', preparation->>'expectedUpdatedAt'));
  end loop;
  return confirmations;
end;
$$;
revoke all on function public.save_cxc_v21_management_and_publish_routes(uuid,text,uuid,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.save_cxc_v21_management_and_publish_routes(uuid,text,uuid,jsonb,jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
