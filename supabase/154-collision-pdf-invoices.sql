-- El formulario de saldo de colision admite facturas PDF ademas de imagenes.
-- Conserva los formatos existentes, la privacidad, el limite de tamano y las politicas.
begin;

update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'application/pdf')
where id = 'collision-photos'
  and allowed_mime_types is not null
  and not ('application/pdf' = any(allowed_mime_types));

commit;
