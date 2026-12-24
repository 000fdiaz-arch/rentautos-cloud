-- Keep the existing publication validations, row locks and audit triggers.
-- The canonical read runs as the caller and retains the existing SELECT RLS.
create or replace function public.publish_prepared_route_item_with_confirmation(
  p_user_id uuid,
  p_item jsonb,
  p_expected_updated_at text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_snapshot jsonb;
begin
  perform public.publish_prepared_route_item(p_user_id, p_item, p_expected_updated_at);

  select jsonb_build_object(
    'client_id', r.client_id,
    'data', r.data,
    'in_custody', coalesce(r.in_custody, false),
    'custody_since', r.custody_since,
    'custody_changed_at', r.custody_changed_at
  ) into v_snapshot
  from public.active_route_items_cloud r
  where r.user_id = p_user_id
    and r.client_id = p_item ->> 'clientId';

  if v_snapshot is null then
    -- A missing or unreadable confirmation rolls back the publication too.
    raise exception 'No se pudo comprobar la unidad enviada a ruta.';
  end if;
  return v_snapshot;
end;
$$;

revoke all on function public.publish_prepared_route_item_with_confirmation(uuid, jsonb, text) from public, anon;
grant execute on function public.publish_prepared_route_item_with_confirmation(uuid, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
