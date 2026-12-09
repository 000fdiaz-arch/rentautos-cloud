-- Preparación local. Se aplica también si la tabla de carteras ya existía.
create or replace function public.check_cxc_v21_portfolios_revision()
returns trigger language plpgsql set search_path = public as $$
declare collector jsonb;
begin
  if tg_op='INSERT' and new.revision<>1 then raise exception 'La revisión inicial debe ser 1'; end if;
  if tg_op='UPDATE' and (new.user_id<>old.user_id or new.revision<>old.revision+1) then
    raise exception 'La distribución cambió; recarga antes de guardar';
  end if;
  -- Recheck accounts in the database instead of trusting the browser dropdown.
  -- This validation never creates accounts or changes their permissions.
  for collector in select value from jsonb_array_elements(new.data->'collectors') loop
    if collector->>'userId' is not null and not exists (
      select 1 from public.user_profiles p
      where p.id=(collector->>'userId')::uuid and p.data_owner_user_id=new.user_id
        and p.is_active and p.role<>'admin'::public.app_role
        and (public.default_screen_permissions(p.role)||coalesce(p.permissions,'{}'::jsonb))
          #>> '{receivables,view}'='true'
        and (public.default_screen_permissions(p.role)||coalesce(p.permissions,'{}'::jsonb))
          #>> '{receivables,edit}'='true'
    ) then raise exception 'La cuenta del cobrador no está activa, no pertenece al propietario o no tiene acceso a Cuentas por cobrar'; end if;
  end loop;
  new.updated_at:=now();return new;
end;
$$;
drop trigger if exists cxc_v21_portfolios_revision on public.receivables_portfolios_cloud;
create trigger cxc_v21_portfolios_revision before insert or update on public.receivables_portfolios_cloud
for each row execute function public.check_cxc_v21_portfolios_revision();
notify pgrst,'reload schema';
