-- Existing private RLS rules still govern delivery to each authenticated collector.
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='cxc_v21_navigation_cloud') then
    alter publication supabase_realtime add table public.cxc_v21_navigation_cloud;
  end if;
end $$;
