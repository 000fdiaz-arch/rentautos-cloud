-- Adjuntos privados ligados a la identidad permanente del auto.
begin;
create table if not exists public.fleet_documents_cloud (
  fleet_id uuid not null references public.fleet_units_cloud(fleet_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  document_type text not null check (document_type in ('registro','revisado','seguro','panapass')),
  storage_path text not null unique,
  file_name text not null check (length(btrim(file_name)) between 1 and 255),
  mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif')),
  size_bytes bigint not null check (size_bytes between 1 and 15728640),
  updated_at timestamptz not null default now(),
  primary key (fleet_id, document_type),
  check (storage_path like user_id::text || '/' || fleet_id::text || '/' || document_type || '/%')
);
create index if not exists fleet_documents_owner_idx on public.fleet_documents_cloud(user_id);
alter table public.fleet_documents_cloud enable row level security;
revoke all on public.fleet_documents_cloud from anon;
grant select, insert, update on public.fleet_documents_cloud to authenticated;
create policy fleet_documents_read on public.fleet_documents_cloud for select to authenticated
  using (public.can_view_owner_screen(user_id, 'control_units'));
create policy fleet_documents_insert on public.fleet_documents_cloud for insert to authenticated
  with check (public.can_edit_owner_screen(user_id, 'control_units'));
create policy fleet_documents_update on public.fleet_documents_cloud for update to authenticated
  using (public.can_edit_owner_screen(user_id, 'control_units'))
  with check (public.can_edit_owner_screen(user_id, 'control_units'));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('fleet-documents','fleet-documents',false,15728640,array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict(id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.can_access_fleet_document_path(p_path text, p_edit boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fleet_units_cloud f
    where f.user_id::text = split_part(p_path,'/',1)
      and f.fleet_id::text = split_part(p_path,'/',2)
      and split_part(p_path,'/',3) in ('registro','revisado','seguro','panapass')
      and split_part(p_path,'/',4) <> ''
      and case when p_edit then public.can_edit_owner_screen(f.user_id,'control_units')
        else public.can_view_owner_screen(f.user_id,'control_units') end);
$$;
revoke all on function public.can_access_fleet_document_path(text,boolean) from public,anon;
grant execute on function public.can_access_fleet_document_path(text,boolean) to authenticated;
create policy fleet_document_objects_read on storage.objects for select to authenticated
  using (bucket_id='fleet-documents' and public.can_access_fleet_document_path(name));
create policy fleet_document_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id='fleet-documents' and public.can_access_fleet_document_path(name,true));
create policy fleet_document_objects_delete on storage.objects for delete to authenticated
  using (bucket_id='fleet-documents' and public.can_access_fleet_document_path(name,true)
    and not exists(select 1 from public.fleet_documents_cloud d where d.storage_path=name));

create or replace function public.check_fleet_document_attachment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.fleet_units_cloud f where f.fleet_id=new.fleet_id and f.user_id=new.user_id) then
    raise exception 'El documento no pertenece a este auto.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id='fleet-documents' and o.name=new.storage_path
    and o.metadata->>'mimetype'=new.mime_type and (o.metadata->>'size')::bigint=new.size_bytes) then
    raise exception 'El adjunto no se ha cargado correctamente.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.check_fleet_document_attachment() from public,anon,authenticated;
create trigger check_fleet_document_attachment before insert or update on public.fleet_documents_cloud
  for each row execute function public.check_fleet_document_attachment();
notify pgrst, 'reload schema';
commit;
