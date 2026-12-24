-- RLS prevents pushing some JSON date filters through its security barrier.
-- Read recent receipts through the ordered index, then inspect their dates
-- inside this read-only invoker function. No authorization bypass or row writes.
begin;
set local lock_timeout = '3s';

create or replace function public.read_payment_history_summary(p_user_id uuid, p_today date)
returns jsonb language plpgsql stable security invoker
set search_path = public, pg_temp
as $$
declare
  v_total bigint;
  v_pending bigint;
  v_no_cents bigint := 0;
  v_called bigint := 0;
  v_attention text[];
  v_groups text[] := '{}';
  v_group text;
  v_exists boolean;
  v_payment record;
  v_offset integer := 0;
  v_batch_count integer;
  v_reached_older_date boolean := false;
begin
  select count(*) into v_total from public.payments_cloud where user_id = p_user_id;
  select count(*) into v_pending from public.payments_cloud
    where user_id = p_user_id and data->>'receiptDeliveryStatus' = 'pending';
  select payment_ids into v_attention from public.daily_payment_attention_cloud
    where user_id = p_user_id and work_date = p_today;
  v_attention := coalesce(v_attention, '{}'::text[]);

  if v_total > 0 and p_today is not null then
    loop
      v_batch_count := 0;
      for v_payment in
        select id, data from public.payments_cloud where user_id = p_user_id
        order by data->>'dateApplied' desc,
          public.payment_history_receipt_key(data->>'receiptNumber'), data->>'createdAt', id
        limit 250 offset v_offset
      loop
        v_batch_count := v_batch_count + 1;
        if v_payment.data->>'dateApplied' < p_today::text then
          v_reached_older_date := true;
          exit;
        end if;
        if v_payment.data->>'dateApplied' = p_today::text
          and v_payment.data->>'paymentMethod' in ('ACH Express','Deposito Bancario','Transferencia Bancaria')
          and mod(abs(round(coalesce((v_payment.data->>'amountReceived')::numeric,0)*100)),100) = 0 then
          v_no_cents := v_no_cents + 1;
          if v_payment.id = any(v_attention) then v_called := v_called + 1; end if;
        end if;
      end loop;
      exit when v_reached_older_date or v_batch_count < 250;
      v_offset := v_offset + 250;
    end loop;
  end if;

  -- Separate existence checks retain early termination; a SQL semi-join was
  -- instead hashing the complete RLS-protected history for these five choices.
  if v_total > 0 then
    foreach v_group in array array['A','B','C','D','T'] loop
      select exists(select 1 from public.payments_cloud where user_id = p_user_id
        and upper(substring(btrim(data->>'clientUnit') from '^[A-Za-z]+')) = v_group)
      into v_exists;
      if v_exists then v_groups := array_append(v_groups, v_group); end if;
    end loop;
  end if;
  return jsonb_build_object('pending', v_pending, 'sent', v_total - v_pending,
    'noCentsTotal', v_no_cents, 'noCentsCalled', v_called, 'groups', to_jsonb(v_groups));
end
$$;
notify pgrst, 'reload schema';
commit;
