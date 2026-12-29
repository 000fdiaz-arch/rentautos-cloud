-- Only active administrators may change the concept of a client's existing installments.
-- The field lives in JSON data; no financial balance or installment is recalculated.
begin;
set local lock_timeout = '3s';

create or replace function public.guard_client_installment_concept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous text;
  v_next text := coalesce(new.data->>'installmentConcept', 'rent');
begin
  if v_next not in ('rent', 'parts') then
    raise exception 'Concepto de cuotas inválido.' using errcode = '22023';
  end if;

  if tg_op = 'UPDATE' then
    v_previous := coalesce(old.data->>'installmentConcept', 'rent');
  else
    -- INSERT also fires before an upsert's conflict check. Operators may keep
    -- an existing parts flag when saving unrelated fields or recording payments.
    select coalesce(c.data->>'installmentConcept', 'rent') into v_previous
    from public.clients_cloud c where c.user_id = new.user_id and c.id = new.id;
    v_previous := coalesce(v_previous, 'rent');
  end if;

  if v_next is distinct from v_previous
    and (auth.uid() is null or not coalesce(public.has_role('admin'), false)) then
    raise exception 'Solo el administrador puede cambiar el concepto de las cuotas.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_client_installment_concept() from public;
drop trigger if exists guard_client_installment_concept on public.clients_cloud;
create trigger guard_client_installment_concept
before insert or update on public.clients_cloud
for each row execute function public.guard_client_installment_concept();

create or replace function public.snapshot_payment_installment_concept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_concept text;
  v_existing jsonb;
begin
  if tg_op = 'UPDATE' then
    -- An invoice keeps its original concept even after the client changes.
    if coalesce(new.data->>'installmentConcept', 'rent')
      is distinct from coalesce(old.data->>'installmentConcept', 'rent') then
      raise exception 'El concepto histórico del recibo no se puede cambiar.' using errcode = '42501';
    end if;
    return new;
  end if;

  -- PostgREST also fires INSERT before resolving ON CONFLICT. Reusing an
  -- existing receipt must preserve its snapshot, including legacy omissions.
  select p.data into v_existing from public.payments_cloud p
  where p.user_id = new.user_id and p.id = new.id;
  if found then
    if v_existing ? 'installmentConcept' then
      new.data := new.data || jsonb_build_object('installmentConcept', v_existing->'installmentConcept');
    else
      new.data := new.data - 'installmentConcept';
    end if;
    return new;
  end if;

  if new.data->>'paymentContext' = 'provisional_rental' then
    v_concept := 'rent';
  else
    select c.data->>'installmentConcept' into v_concept
    from public.clients_cloud c where c.user_id = new.user_id and c.id = new.data->>'clientId';
  end if;
  -- Read the stored client rather than trusting a payment payload. This also
  -- covers bank, route and bulk RPCs that build their own payment JSON.
  new.data := new.data || jsonb_build_object('installmentConcept', case when v_concept = 'parts' then 'parts' else 'rent' end);
  return new;
end;
$$;

revoke all on function public.snapshot_payment_installment_concept() from public;
drop trigger if exists snapshot_payment_installment_concept on public.payments_cloud;
create trigger snapshot_payment_installment_concept
before insert or update on public.payments_cloud
for each row execute function public.snapshot_payment_installment_concept();
commit;
