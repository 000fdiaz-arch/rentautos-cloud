-- Buscar coincidencias solo entre los pagos bancarios del mismo cliente.
-- Se conserva el comparador, las lápidas y el bloqueo de restauraciones.
create index if not exists payments_cloud_route_bank_settlement_candidates_idx
  on public.payments_cloud(user_id, (data->>'clientId'))
  where coalesce(data->>'paymentContext', 'regular') = 'regular'
    and data->>'paymentMethod' in ('ACH Express', 'Deposito Bancario', 'Transferencia Bancaria');

create or replace function public.block_consumed_notified_payment_restore()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_id text;
  v_claimed integer;
begin
  if exists (
    select 1
    from public.notified_payment_tombstones t
    where t.user_id = new.user_id and t.notice_id = new.id
  ) then return null; end if;

  if tg_op = 'INSERT' then
    select p.id into v_payment_id
    from public.payments_cloud p
    where p.user_id = new.user_id
      and p.data->>'clientId' = new.data->>'clientId'
      and coalesce(p.data->>'paymentContext', 'regular') = 'regular'
      and p.data->>'paymentMethod' in ('ACH Express', 'Deposito Bancario', 'Transferencia Bancaria')
      and public.notified_payment_matches_bank_payment(new.data, p.data)
      and not exists (
        select 1
        from public.notified_payment_tombstones t
        where t.user_id = p.user_id
          and t.consumed_by_payment_id = p.id
      )
    order by (p.data->>'createdAt')::timestamptz, p.id
    limit 1
    for update;

    if v_payment_id is not null then
      insert into public.notified_payment_tombstones(
        user_id,
        notice_id,
        consumed_by_payment_id,
        reason
      ) values (
        new.user_id,
        new.id,
        v_payment_id,
        'bank_payment_already_applied'
      )
      on conflict do nothing;
      get diagnostics v_claimed = row_count;
      if v_claimed > 0 then return null; end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.block_consumed_notified_payment_restore() from public, anon, authenticated;
notify pgrst, 'reload schema';
