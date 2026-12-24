-- Save the protected management change and publish its prepared route in the
-- same transaction. This removes one client/server round trip while keeping
-- the existing compare-and-set, session, reservation and publication checks.
create or replace function public.save_cxc_v21_management_and_publish_route(
  p_user_id uuid,
  p_portfolio_id text,
  p_session_id uuid,
  p_generation jsonb,
  p_changes jsonb,
  p_item jsonb,
  p_expected_updated_at text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform public.save_cxc_v21_management_protected(
    p_user_id, p_portfolio_id, p_session_id, p_generation, p_changes
  );
  return public.publish_prepared_route_item_with_confirmation(
    p_user_id, p_item, p_expected_updated_at
  );
end;
$$;

revoke all on function public.save_cxc_v21_management_and_publish_route(uuid,text,uuid,jsonb,jsonb,jsonb,text) from public, anon;
grant execute on function public.save_cxc_v21_management_and_publish_route(uuid,text,uuid,jsonb,jsonb,jsonb,text) to authenticated;

notify pgrst, 'reload schema';
