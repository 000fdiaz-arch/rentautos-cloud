-- Permite retirar un aviso bancario confirmado visualmente sin pago aplicado.
-- La cancelación conserva el reporte y su auditoría; no modifica pagos ni saldos.
create or replace function public.cancel_route_payment_report(p_report_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_report public.route_payment_reports;
  v_can_edit_route boolean;
  v_can_edit_payments boolean;
begin
  select * into v_report from public.route_payment_reports where id = p_report_id for update;
  if not found then raise exception 'No existe el reporte indicado.'; end if;

  v_can_edit_route := coalesce(public.can_edit_owner_screen(v_report.user_id, 'route_search'), false);
  v_can_edit_payments := coalesce(public.can_edit_owner_screen(v_report.user_id, 'payments'), false);
  if not coalesce(public.can_report_route_payment(v_report.user_id), false)
    or (v_report.reported_by <> auth.uid() and not v_can_edit_route and not v_can_edit_payments) then
    raise exception 'No tienes permiso para devolver este reporte.';
  end if;

  if v_report.status not in ('review', 'confirmed') then
    raise exception 'Solo puedes devolver reportes pendientes o avisos bancarios confirmados sin pago aplicado.';
  end if;

  if v_report.status = 'confirmed' or v_report.bank_confirmed_visually_at is not null then
    if not v_can_edit_payments then
      raise exception 'Necesitas permiso de edición de Pagos para eliminar un aviso confirmado.';
    end if;
    if v_report.bank_confirmed_visually_at is null
      or v_report.method <> 'bank'
      or v_report.cash_amount <> 0
      or v_report.confirmed_cash_amount <> 0 then
      raise exception 'Solo puedes eliminar avisos confirmados exclusivamente por banca y sin efectivo.';
    end if;
    if v_report.bank_settled_payment_id is not null
      or v_report.confirmed_payment_id is not null
      or exists (
        select 1 from public.route_report_payment_links
        where report_id = v_report.id
      ) then
      raise exception 'El aviso ya tiene un pago aplicado o recibo vinculado. No se puede eliminar desde Pagos notificados.';
    end if;
  end if;

  update public.route_payment_reports
  set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = clock_timestamp()
  where id = p_report_id;
end;
$$;

revoke all on function public.cancel_route_payment_report(uuid) from public, anon;
grant execute on function public.cancel_route_payment_report(uuid) to authenticated;
notify pgrst, 'reload schema';
