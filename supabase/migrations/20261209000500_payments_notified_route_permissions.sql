-- Pago notificado usa los permisos de acceso y edición de Pagos.
-- Las declaraciones con efectivo conservan el permiso de buscador y su Delta.
do $migration$
declare v_prefix text; v_routes text; v_reports text; v_function text;
begin
  foreach v_prefix in array array['','cxc_v2_'] loop
    v_routes := v_prefix || 'active_route_items_cloud';
    v_reports := v_prefix || 'route_payment_reports';
    v_function := v_prefix || 'report_route_payment_split';
    if to_regclass('public.' || v_routes) is null then continue; end if;
    execute format($ddl$
      create or replace function public.%I(p_user_id uuid,p_client_id text,p_published_at text,
        p_cash_amount numeric,p_bank_amount numeric,p_management_outcome text)
      returns void language plpgsql security definer set search_path = '' as $body$
      declare v_item jsonb; v_name text; v_delta text; v_method text; v_can_notify_from_payments boolean;
      begin
        v_can_notify_from_payments := coalesce(p_cash_amount = 0
          and public.can_view_owner_screen(p_user_id,'payments')
          and public.can_edit_owner_screen(p_user_id,'payments')
          and exists (select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active
            and coalesce(p.data_owner_user_id,p.id)=p_user_id),false);
        if not v_can_notify_from_payments and not exists (
          select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active
            and p.role::text='buscador' and coalesce(p.data_owner_user_id,p.id)=p_user_id
        ) then
          raise exception 'Necesitas acceso y permiso de edición en Pagos para notificar pagos bancarios. Las declaraciones de dinero en Ruta requieren permiso de buscador.';
        end if;
        if not coalesce(public.can_report_route_payment(p_user_id),false) then
          raise exception 'No tienes permiso para declarar pagos.';
        end if;
        if p_cash_amount is null or p_bank_amount is null
          or p_cash_amount::text in ('NaN','Infinity','-Infinity') or p_bank_amount::text in ('NaN','Infinity','-Infinity')
          or p_cash_amount<0 or p_bank_amount<0 or p_cash_amount+p_bank_amount<=0
          or p_cash_amount+p_bank_amount>9999999999.99
          or p_cash_amount<>round(p_cash_amount,2) or p_bank_amount<>round(p_bank_amount,2) then
          raise exception 'Indica importes válidos de efectivo y transferencia, con hasta dos decimales.';
        end if;
        if p_management_outcome is null or p_management_outcome not in ('collected','remote') then
          raise exception 'Resultado de gestión no válido.';
        end if;
        select data into v_item from public.%I where user_id=p_user_id and client_id=p_client_id for update;
        if v_item is null or coalesce(v_item->>'removedAt','')<>'' or (v_item->>'publishedAt') is distinct from p_published_at then
          raise exception 'La unidad cambió o ya no está en ruta. Actualiza la lista.';
        end if;
        select coalesce(nullif(email,''),'Buscador'),lower(split_part(btrim(email),'@',1))
          into v_name,v_delta from public.user_profiles where id=auth.uid();
        if not v_can_notify_from_payments and v_delta in ('delta1','delta2','delta3')
          and coalesce(v_item->>'assignedDelta','')<>v_delta then
          raise exception 'La unidad no pertenece a tu Delta. Actualiza la lista.';
        end if;
        v_method := case when p_cash_amount>0 and p_bank_amount>0 then 'mixed' when p_cash_amount>0 then 'cash' else 'bank' end;
        insert into public.%I(user_id,client_id,published_at,snapshot,amount,method,cash_amount,bank_amount,
          management_outcome,reported_by,reporter_name)
        values(p_user_id,p_client_id,p_published_at,v_item,p_cash_amount+p_bank_amount,v_method,p_cash_amount,p_bank_amount,
          p_management_outcome,auth.uid(),coalesce(v_name,'Buscador'));
      end;
      $body$;
    $ddl$,v_function,v_routes,v_reports);
    execute format($ddl$
      create or replace function public.%I(p_user_id uuid,p_client_id text,p_published_at text,p_cash_amount numeric,p_bank_amount numeric)
      returns void language plpgsql security definer set search_path = '' as $body$
      begin
        perform public.%I(p_user_id,p_client_id,p_published_at,p_cash_amount,p_bank_amount,'collected');
      end;
      $body$;
    $ddl$,v_function,v_function);
    execute format('revoke all on function public.%I(uuid,text,text,numeric,numeric,text) from public,anon',v_function);
    execute format('revoke all on function public.%I(uuid,text,text,numeric,numeric) from public,anon',v_function);
    execute format('grant execute on function public.%I(uuid,text,text,numeric,numeric,text) to authenticated',v_function);
    execute format('grant execute on function public.%I(uuid,text,text,numeric,numeric) to authenticated',v_function);
  end loop;
end;
$migration$;
notify pgrst,'reload schema';
