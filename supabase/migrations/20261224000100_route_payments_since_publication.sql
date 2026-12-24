-- Operational payments must not disappear when they fall outside the recent
-- startup window. This read is scoped to the owner's current publications.
begin;
set local lock_timeout = '3s';

create or replace function public.read_active_route_payments(p_user_id uuid, p_through_date date)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user_id is null or p_through_date is null then
    raise exception 'Owner y fecha son obligatorios.' using errcode = '22004';
  end if;
  if auth.uid() is null or not (
    coalesce(public.can_view_owner_screen(p_user_id, 'payments'), false)
    or coalesce(public.can_view_owner_screen(p_user_id, 'receivables'), false)
    or coalesce(public.can_view_owner_screen(p_user_id, 'route_search'), false)
  ) then
    raise exception 'No tienes permiso para ver los pagos de ruta.' using errcode = '42501';
  end if;

  return query
  select payment.data || jsonb_build_object('id', payment.id,
    'createdAt', coalesce(nullif(payment.data->>'createdAt', ''), payment.created_at::text))
  from public.active_route_items_cloud route
  join public.payments_cloud payment on payment.user_id = route.user_id
    and payment.data->>'clientId' = route.client_id
    and nullif(payment.data->>'clientId', '') is not null
  where route.user_id = p_user_id and coalesce(route.data->>'removedAt', '') = ''
    and coalesce(payment.data->>'clientUnit', route.data->>'unitId') = route.data->>'unitId'
    and coalesce(payment.data->>'paymentMethod', '') <> 'Descuento'
    and coalesce(payment.data->>'paymentContext', '') <> 'provisional_rental'
    and payment.data->>'dateApplied' <= p_through_date::text
    and coalesce(nullif(payment.data->>'createdAt', '')::timestamptz, payment.created_at)
      >= coalesce(nullif(route.data->>'routeStartedAt', '')::timestamptz,
        nullif(route.data->>'publishedAt', '')::timestamptz)
    and coalesce(nullif(payment.data->>'createdAt', '')::timestamptz, payment.created_at)
      <= least(clock_timestamp(), (p_through_date + 1)::timestamp at time zone 'America/Panama')
  order by payment.id;
end;
$$;
revoke all on function public.read_active_route_payments(uuid, date) from public, anon;
grant execute on function public.read_active_route_payments(uuid, date) to authenticated;

notify pgrst, 'reload schema';
commit;
