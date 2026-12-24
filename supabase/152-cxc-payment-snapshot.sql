-- A single, bounded snapshot for the contact counters and period commitments.
-- Payment history, balances, table policies and write permissions are unchanged.
begin;
set local lock_timeout = '3s';

create or replace function public.read_cxc_v21_payment_snapshot(
  p_user_id uuid, p_date_from date, p_today date, p_commitments jsonb default '[]'
)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_payments jsonb;
begin
  -- Same owner/profile/screen authorization as read_payment_history_page.
  -- A denied read is an error, never a successful empty payment snapshot.
  if not coalesce(auth.role() = 'service_role', false) and not coalesce(
    public.can_access_owner_data(auth.uid())
    and (p_user_id = auth.uid() or public.has_role('admin'::public.app_role)
      or p_user_id = public.current_data_owner_user_id())
    and (public.current_user_can_view_screen('payments')
      or public.current_user_can_view_screen('receivables')
      or public.current_user_can_view_screen('route_search')), false) then
    raise exception 'Payment snapshot access denied' using errcode = '42501';
  end if;
  if p_user_id is null or p_date_from is null or p_today is null
    or p_date_from > p_today or p_today - p_date_from > 6
    or jsonb_typeof(p_commitments) is distinct from 'array' then
    raise exception 'Invalid payment snapshot range' using errcode = '22023';
  end if;
  if jsonb_array_length(p_commitments) > 500 then
    raise exception 'Too many commitment ranges' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_commitments) as r("clientId" text, "from" date, "to" date)
    where nullif(btrim(r."clientId"), '') is null or r."from" is null or r."to" is null
      or r."from" > r."to" or r."to" >= p_date_from or p_today - r."from" > 63)
    or (select count(*) <> count(distinct r->>'clientId') from jsonb_array_elements(p_commitments) r) then
    raise exception 'Invalid commitment ranges' using errcode = '22023';
  end if;

  -- UNION keeps both date and client index predicates usable, without sorting
  -- receipts or counting the owner's full history once per page/client.
  with selected as (
    select p.data from public.payments_cloud p
    where p.user_id = p_user_id and p.data->>'dateApplied' >= p_date_from::text and p.data->>'dateApplied' <= p_today::text
    union all
    select p.data from jsonb_to_recordset(p_commitments) as r("clientId" text, "from" date, "to" date)
    join public.payments_cloud p on p.user_id = p_user_id and p.data->>'clientId' = r."clientId"
      and nullif(p.data->>'clientId', '') is not null
      and p.data->>'dateApplied' >= r."from"::text and p.data->>'dateApplied' <= r."to"::text
  )
  select coalesce(jsonb_agg((select jsonb_object_agg(k, s.data->k)
    from unnest(array['id','clientId','clientUnit','clientName','clientCedula','dateApplied',
      'amountReceived','paymentMethod','paymentContext','provisionalRentalId','appliedToRent',
      'centavosAhorro','otherChargesApplied','otherChargesRetentionEvent','finesApplied','ticketsApplied']) k
    where s.data ? k)), '[]'::jsonb) into v_payments from selected s;

  return jsonb_build_object('version', 1, 'owner', p_user_id, 'dateFrom', p_date_from, 'dateTo', p_today,
    'commitments', p_commitments, 'total', jsonb_array_length(v_payments), 'payments', v_payments);
end
$$;
revoke all on function public.read_cxc_v21_payment_snapshot(uuid,date,date,jsonb) from public, anon;
grant execute on function public.read_cxc_v21_payment_snapshot(uuid,date,date,jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
