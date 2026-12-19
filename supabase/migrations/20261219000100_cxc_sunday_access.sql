-- Shared Sunday collection uses the existing all-portfolio workspace and records.
-- Server time independently rejects cross-portfolio writes after Sunday ends.
create or replace function public._cxc_sunday_access(p_owner uuid)
returns boolean language sql volatile security definer set search_path='' as $$
  select auth.uid() is not null
    and extract(dow from timezone('America/Panama',clock_timestamp()))=0
    and coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false)
    and public.current_user_role()::text<>'buscador'
    and exists(select 1 from public.receivables_portfolios_cloud p,
      lateral jsonb_array_elements(p.data->'collectors') c
      where p.user_id=p_owner and c->>'userId'=auth.uid()::text);
$$;
revoke all on function public._cxc_sunday_access(uuid) from public,anon,authenticated;

create or replace function public._cxc_management_scope(p_owner uuid,p_scope text)
returns boolean language sql volatile security definer set search_path=public as $$
  select auth.uid() is not null and coalesce(public.can_edit_owner_screen(p_owner,'receivables'),false)
    and (coalesce(public.has_role('admin'::public.app_role),false)
      or p_scope='all' and public._cxc_sunday_access(p_owner)
      or p_scope<>'all' and exists(
        select 1 from public.receivables_portfolios_cloud p,
          lateral jsonb_array_elements(p.data->'collectors') c
        where p.user_id=p_owner and c->>'id'=p_scope and c->>'userId'=auth.uid()::text));
$$;
revoke all on function public._cxc_management_scope(uuid,text) from public,anon,authenticated;

create or replace function public.can_review_cxc_v21_route(p_owner uuid,p_unit text)
returns boolean language sql volatile security definer set search_path='' as $$
  select auth.uid() is not null
    and coalesce(public.can_view_owner_screen(p_owner,'receivables'),false)
    and (public.has_role('admin'::public.app_role)
      or public._cxc_sunday_access(p_owner)
      or public.current_user_role()::text<>'buscador' and exists(
        select 1 from public.receivables_portfolios_cloud c,
          lateral jsonb_array_elements(c.data->'collectors') collector
        where c.user_id=p_owner and collector->>'userId'=auth.uid()::text
          and collector->'groups' ? upper(left(btrim(p_unit),1))));
$$;
revoke all on function public.can_review_cxc_v21_route(uuid,text) from public,anon;
grant execute on function public.can_review_cxc_v21_route(uuid,text) to authenticated;
notify pgrst,'reload schema';
