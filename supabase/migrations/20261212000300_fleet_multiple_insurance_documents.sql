-- Preserve existing attachments and allow multiple independent insurance files per vehicle.
begin;
alter table public.fleet_documents_cloud
  add column document_id uuid not null default '00000000-0000-0000-0000-000000000000';
alter table public.fleet_documents_cloud drop constraint fleet_documents_cloud_pkey;
alter table public.fleet_documents_cloud
  add primary key (fleet_id, document_type, document_id),
  add constraint fleet_documents_single_category_check
    check (document_type = 'seguro' or document_id = '00000000-0000-0000-0000-000000000000');
notify pgrst, 'reload schema';
commit;
