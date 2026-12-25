-- Reject automatic allocations made with an incomplete or stale payment history.
-- The client row lock also serializes simultaneous payments for the same client.
create or replace function public.guard_payment_retention_checkpoint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event jsonb := new.data->'otherChargesRetentionEvent';
  v_client_id text := new.data->>'clientId';
  v_date text := new.data->>'dateApplied';
  v_checkpoint_id text;
  v_checkpoint_date text;
begin
  if coalesce(v_event->>'mode', '') <> 'automatic'
     or v_event->>'cycle' = 'when_payment' then
    return new;
  end if;

  perform 1 from public.clients_cloud
  where user_id = new.user_id and id = v_client_id
  for update;

  -- Upsert/retry of an existing receipt must keep its original idempotency.
  if exists (select 1 from public.payments_cloud where user_id = new.user_id and id = new.id) then
    return new;
  end if;

  select payment_id, date_applied into v_checkpoint_id, v_checkpoint_date
  from public.other_charges_retention_checkpoints_cloud
  where user_id = new.user_id and client_id = v_client_id;

  -- A backdated receipt needs the last applicable historical checkpoint.
  if v_checkpoint_date > v_date then
    select p.id into v_checkpoint_id
    from public.payments_cloud p
    where p.user_id = new.user_id
      and p.data->>'clientId' = v_client_id
      and p.data->>'dateApplied' <= v_date
      and public.payment_has_other_charges_retention(p.data)
    order by p.data->>'dateApplied' desc, p.data->>'createdAt' desc, p.id desc
    limit 1;
  end if;

  -- Explicit JSON null means the client checked and there was no prior abono.
  -- Older open tabs lack this field and must refresh before saving.
  if not (v_event ? 'checkpointPaymentId')
     or nullif(v_event->>'checkpointPaymentId', '') is distinct from v_checkpoint_id then
    raise exception using
      errcode = 'P0001',
      message = 'OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED: El ultimo abono de Otros cargos cambio o no se cargo completo. Actualiza la pantalla y vuelve a registrar el pago.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_payment_retention_checkpoint() from public, anon, authenticated;

drop trigger if exists guard_payment_retention_checkpoint on public.payments_cloud;
create trigger guard_payment_retention_checkpoint
before insert on public.payments_cloud
for each row execute function public.guard_payment_retention_checkpoint();
