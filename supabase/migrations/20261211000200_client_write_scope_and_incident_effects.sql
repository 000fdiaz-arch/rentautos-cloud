-- Scoped client writes; authorized incident effects use an atomic dedicated RPC.
begin;
set local lock_timeout='3s';
-- Rentautos: evita que una sesion desactualizada reemplace saldos o datos de clientes.
-- Todas las filas se validan y bloquean antes de escribir; el lote es atomico.

create or replace function public.client_write_guard_state(p_client jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(p_client, '{}'::jsonb)
    - 'installmentsIssued'
    - 'installmentsIssuedEstimateNeedsReview';
$$;

create or replace function public.sync_client_deltas_guarded(
  p_owner_user_id uuid,
  p_changes jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_change jsonb;
  v_client_id text;
  v_previous_client jsonb;
  v_next_client jsonb;
  v_current_client jsonb;
  v_count integer := 0;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not coalesce(public.can_access_owner_data(p_owner_user_id), false)
    or not (coalesce(public.can_edit_owner_screen(p_owner_user_id, 'clients'), false)
      or coalesce(public.can_edit_owner_screen(p_owner_user_id, 'payments'), false)) then
    raise exception 'No tienes permiso para editar Clientes.' using errcode = '42501';
  end if;

  if jsonb_typeof(p_changes) <> 'array' then
    raise exception 'Los cambios de clientes deben ser un arreglo';
  end if;

  -- Lock every existing row in a stable order and validate the complete client
  -- state before changing anything. Any conflict rolls back the whole batch.
  for v_change in
    select value
    from jsonb_array_elements(p_changes) item(value)
    order by value->>'clientId'
  loop
    v_client_id := coalesce(v_change->>'clientId', '');
    v_previous_client := v_change->'previousClient';
    v_next_client := v_change->'nextClient';

    if v_client_id = '' or v_next_client is null then
      raise exception 'Cada cambio requiere cliente y payload actualizado';
    end if;
    if coalesce(v_next_client->>'id', '') <> v_client_id then
      raise exception 'El cliente actualizado no coincide con el cambio solicitado';
    end if;

    v_current_client := null;
    select data
      into v_current_client
    from public.clients_cloud
    where user_id = p_owner_user_id
      and id = v_client_id
    for update;

    if v_previous_client is null or jsonb_typeof(v_previous_client) = 'null' then
      if v_current_client is not null then
        raise exception 'Cliente desactualizado para %. Actualiza y vuelve a intentar.',
          coalesce(v_current_client->>'unitId', v_client_id);
      end if;
    elsif v_current_client is null then
      raise exception 'El cliente % ya no existe. Actualiza y vuelve a intentar.', v_client_id;
    elsif public.client_write_guard_state(v_current_client)
          is distinct from public.client_write_guard_state(v_previous_client) then
      raise exception 'Cliente desactualizado para %. Actualiza y vuelve a intentar.',
        coalesce(v_current_client->>'unitId', v_client_id);
    end if;
  end loop;

  for v_change in
    select value
    from jsonb_array_elements(p_changes) item(value)
    order by value->>'clientId'
  loop
    v_client_id := v_change->>'clientId';
    v_previous_client := v_change->'previousClient';
    v_next_client := v_change->'nextClient';

    if v_previous_client is null or jsonb_typeof(v_previous_client) = 'null' then
      insert into public.clients_cloud (user_id, id, data, updated_at)
      values (p_owner_user_id, v_client_id, v_next_client, v_now);
    else
      update public.clients_cloud
      set data = v_next_client,
          updated_at = v_now
      where user_id = p_owner_user_id
        and id = v_client_id;
    end if;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('updated', v_count);
end;
$$;

revoke all on function public.sync_client_deltas_guarded(uuid, jsonb) from public;
grant execute on function public.sync_client_deltas_guarded(uuid, jsonb) to authenticated;

-- Incident editors can apply only the financial effects of their own cases.
-- Client identity, contract terms and unrelated charges never come from input.
create table if not exists public.collision_client_credit_releases (
  user_id uuid not null,
  case_id text not null,
  credited_amount numeric not null,
  released_at timestamptz not null default now(),
  primary key (user_id, case_id)
);
alter table public.collision_client_credit_releases enable row level security;
revoke all on public.collision_client_credit_releases from public, anon, authenticated;

-- Existing releases must not become available for a second credit.
insert into public.collision_client_credit_releases(user_id, case_id, credited_amount)
select user_id, id, coalesce(nullif(data #>> '{expenseInvoice,creditedToRentAmount}', '')::numeric, 0)
from public.collision_cases_cloud
where nullif(data #>> '{expenseInvoice,creditedToRentAt}', '') is not null
on conflict (user_id, case_id) do nothing;

create or replace function public.save_collision_case_client_effect(
  p_owner_user_id uuid, p_case_id text, p_expected_updated_at text,
  p_next_case jsonb, p_client_id text, p_expected_client jsonb, p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_case jsonb;
  v_client jsonb;
  v_next_client jsonb;
  v_next_case jsonb;
  v_invoice jsonb;
  v_charge_id text := 'collision-expense-' || p_case_id;
  v_label text;
  v_charges jsonb;
  v_amount numeric;
  v_paid numeric;
  v_pending numeric;
  v_credit numeric;
  v_balance numeric;
  v_advance numeric;
  v_rent numeric;
  v_after numeric;
  v_covered integer;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or not coalesce(public.can_edit_owner_screen(p_owner_user_id, 'incidents'), false) then
    raise exception 'No tienes permiso para editar Incidentes.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('set_balance', 'release_balance')
    or jsonb_typeof(p_next_case) is distinct from 'object'
    or (p_next_case ->> 'id') is distinct from p_case_id then
    raise exception 'Operación de incidente inválida.' using errcode = '22023';
  end if;
  select data into v_case from public.collision_cases_cloud
  where user_id = p_owner_user_id and id = p_case_id for update;
  if v_case is null then raise exception 'No se encontró el expediente.'; end if;
  if (v_case ->> 'updatedAt') is distinct from p_expected_updated_at then
    raise exception 'Expediente desactualizado. Actualiza y vuelve a intentar.' using errcode = '40001';
  end if;
  if nullif(v_case ->> 'clientId', '') is not null
    and (v_case ->> 'clientId') is distinct from p_client_id then
    raise exception 'El cliente no corresponde al expediente.' using errcode = '42501';
  end if;
  select data into v_client from public.clients_cloud
  where user_id = p_owner_user_id and id = p_client_id for update;
  if v_client is null then raise exception 'No se encontró el cliente del expediente.'; end if;
  if p_expected_client is null or public.client_write_guard_state(v_client)
    is distinct from public.client_write_guard_state(p_expected_client) then
    raise exception 'Cliente desactualizado. Actualiza y vuelve a intentar.' using errcode = '40001';
  end if;
  if nullif(v_case #>> '{expenseInvoice,creditedToRentAt}', '') is not null
    or exists (select 1 from public.collision_client_credit_releases where user_id=p_owner_user_id and case_id=p_case_id) then
    raise exception 'El saldo de colisión ya fue liberado.' using errcode = '23514';
  end if;
  if nullif(v_case #>> '{expenseInvoice,chargeId}', '') is not null
    and (v_case #>> '{expenseInvoice,chargeId}') is distinct from v_charge_id then
    raise exception 'El cargo no corresponde al expediente.' using errcode = '23514';
  end if;
  select round(coalesce(sum(greatest(0, (charge ->> 'amount')::numeric)), 0), 2)
  into v_paid from public.payments_cloud p
  cross join lateral jsonb_array_elements(coalesce(p.data -> 'otherChargesApplied', '[]'::jsonb)) charge
  where p.user_id = p_owner_user_id and p.data ->> 'clientId' = p_client_id
    and charge ->> 'id' = v_charge_id;
  select coalesce(jsonb_agg(charge order by ordinal), '[]'::jsonb) into v_charges
  from jsonb_array_elements(coalesce(v_client -> 'otherCharges', '[]'::jsonb)) with ordinality x(charge, ordinal)
  where (charge ->> 'id') is distinct from v_charge_id;
  v_next_client := v_client;
  v_next_case := p_next_case || jsonb_build_object('clientId', p_client_id, 'clientName', v_client ->> 'name');
  v_label := 'SALDO DE COLISIÓN - ' || coalesce(v_case ->> 'unit', '');

  if p_action = 'set_balance' then
    if nullif(v_case ->> 'vehicleInspectedAt', '') is null then
      raise exception 'Confirma primero la inspección del vehículo.' using errcode = '23514';
    end if;
    v_invoice := p_next_case -> 'expenseInvoice';
    if jsonb_typeof(v_invoice) is distinct from 'object' or jsonb_typeof(v_invoice -> 'amount') is distinct from 'number' then
      raise exception 'Saldo de colisión inválido.' using errcode = '22023';
    end if;
    v_amount := round((v_invoice ->> 'amount')::numeric, 2);
    if v_amount <= 0 or v_amount > 999999999.99 or v_amount < v_paid
      or btrim(coalesce(v_invoice ->> 'description', '')) = ''
      or coalesce(v_invoice ->> 'evaluatedAt', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Revisa el monto, la descripción y la fecha del saldo de colisión.' using errcode = '23514';
    end if;
    if jsonb_typeof(v_case -> 'expenseInvoice') = 'object'
      and (v_invoice ->> 'createdAt') is distinct from (v_case #>> '{expenseInvoice,createdAt}') then
      raise exception 'No puedes cambiar la fecha original del cargo.' using errcode = '23514';
    end if;
    if nullif(v_invoice ->> 'createdAt', '') is null then raise exception 'Falta la fecha original del cargo.'; end if;
    v_pending := greatest(0, v_amount - v_paid);
    if v_pending > 0 then
      v_charges := v_charges || jsonb_build_array(jsonb_build_object('id',v_charge_id,'label',v_label,'amount',v_pending,'createdAt',v_invoice ->> 'createdAt'));
    end if;
    v_invoice := v_invoice || jsonb_build_object('chargeId',v_charge_id,'label',v_label,'amount',v_amount,'creditedToRentAt',null,'creditedToRentAmount',0);
  else
    if (v_case ->> 'status') is distinct from 'ABSUELTO' or (p_next_case ->> 'status') is distinct from 'ABSUELTO'
      or nullif(p_next_case #>> '{judicialResolutionEvidence,path}', '') is null
      or jsonb_typeof(v_case -> 'expenseInvoice') is distinct from 'object' then
      raise exception 'La liberación requiere expediente absuelto y resolución judicial.' using errcode = '23514';
    end if;
    -- Amounts and credits are computed from stored invoice and real payments.
    v_invoice := v_case -> 'expenseInvoice';
    if jsonb_typeof(v_invoice -> 'amount') is distinct from 'number' or (v_invoice ->> 'amount')::numeric <= 0 then
      raise exception 'El importe original de la colisión es inválido.' using errcode = '23514';
    end if;
    v_amount := round(greatest(0, (v_invoice ->> 'amount')::numeric), 2);
    v_credit := least(v_amount, v_paid);
    v_balance := round(greatest(0, coalesce((v_client ->> 'balance')::numeric,0)),2);
    v_advance := round(greatest(0, coalesce((v_client ->> 'advanceBalance')::numeric,0)),2);
    v_rent := coalesce((v_client ->> 'rentAmount')::numeric,0);
    v_after := greatest(0,v_balance-v_credit);
    v_covered := case when v_rent>0 then greatest(0,ceil(v_balance/v_rent)-ceil(v_after/v_rent))::integer else 0 end;
    v_next_client := v_client || jsonb_build_object('balance',v_after,
      'advanceBalance',v_advance+greatest(0,v_credit-v_balance),
      'installmentsPaid',coalesce((v_client ->> 'installmentsPaid')::integer,0)+v_covered,
      'installmentsRemaining',greatest(0,coalesce((v_client ->> 'installmentsRemaining')::integer,0)-v_covered));
    v_invoice := v_invoice || jsonb_build_object('creditedToRentAt',v_now,'creditedToRentAmount',v_credit);
    insert into public.collision_client_credit_releases(user_id,case_id,credited_amount,released_at)
    values(p_owner_user_id,p_case_id,v_credit,v_now);
  end if;
  v_next_client := v_next_client || jsonb_build_object('otherCharges',v_charges);
  v_next_case := v_next_case || jsonb_build_object('expenseInvoice',v_invoice,'updatedAt',v_now);
  update public.collision_cases_cloud set data=v_next_case,updated_at=v_now where user_id=p_owner_user_id and id=p_case_id;
  update public.clients_cloud set data=v_next_client,updated_at=v_now where user_id=p_owner_user_id and id=p_client_id;
  return jsonb_build_object('client',v_next_client,'case',v_next_case);
end;
$function$;
revoke all on function public.save_collision_case_client_effect(uuid,text,text,jsonb,text,jsonb,text) from public,anon;
grant execute on function public.save_collision_case_client_effect(uuid,text,text,jsonb,text,jsonb,text) to authenticated;

drop policy if exists clients_cloud_collisions_update on public.clients_cloud;

notify pgrst,'reload schema';
commit;
