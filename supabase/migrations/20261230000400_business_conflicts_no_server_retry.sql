-- PostgREST 14 retries SQLSTATE 40001 indefinitely. Business conflicts must not
-- use that engine SQLSTATE. Preserve the existing HTTP error body/code so open
-- clients retain their bounded CAS recovery and stale-session handling.
begin;
set local lock_timeout = '3s';

do $patch$
declare
  fn record;
  original_definition text;
  inner_body text;
  replacement_body text;
  conflict_pattern constant text := $pattern$\merrcode[[:space:]]*=[[:space:]]*'40001'$pattern$;
begin
  for fn in
    select p.oid, p.prosrc, p.proname
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      join pg_language l on l.oid=p.prolang
    where n.nspname='public' and l.lanname='plpgsql' and p.prokind='f'
      and p.proname = any(array[
        'apply_cloud_array_delta','assert_cloud_core_versions',
        'resolve_cxc_v21_route_payment_review','save_clients_cloud_guarded',
        'save_payments_cloud_guarded','_cxc_clear_portfolio_internal',
        'save_collision_case_client_effect','_cxc_management_assert_session',
        '_cxc_activity_before_reload','save_cxc_v21_contact_checked',
        'save_cxc_v21_management_protected'
      ])
      and p.prosrc ~* conflict_pattern
    order by p.oid
  loop
    -- The inspected implementations have no handlers. Abort on unexpected drift
    -- instead of changing how an existing exception handler behaves.
    if fn.prosrc ~* '\mexception[[:space:]]+when\M'
      or fn.prosrc like '%RA409%'
      or fn.prosrc !~* '\mend[[:space:];]*$' then
      raise exception 'Unexpected exception structure in %', fn.oid::regprocedure;
    end if;
    original_definition := pg_get_functiondef(fn.oid);
    inner_body := regexp_replace(fn.prosrc, conflict_pattern, 'errcode = ''RA409''', 'gi');
    inner_body := regexp_replace(inner_body, '[[:space:];]+$', '') || ';';
    replacement_body := $body$declare
  _rentautos_conflict_message text;
  _rentautos_conflict_detail text;
  _rentautos_conflict_hint text;
begin
-- rentautos-business-conflict-http-v1: original scope and validations follow.
$body$ || inner_body || $body$
exception when sqlstate 'RA409' then
  get stacked diagnostics
    _rentautos_conflict_message = message_text,
    _rentautos_conflict_detail = pg_exception_detail,
    _rentautos_conflict_hint = pg_exception_hint;
  raise sqlstate 'PGRST' using
    message = pg_catalog.json_build_object(
      'code','40001','message',_rentautos_conflict_message,
      'details',nullif(_rentautos_conflict_detail,''),
      'hint',nullif(_rentautos_conflict_hint,'')
    )::text,
    detail = '{"status":409,"headers":{}}';
end;
$body$;
    -- CREATE OR REPLACE preserves OID, grants, owner, security mode and config.
    execute replace(original_definition, fn.prosrc, replacement_body);
  end loop;
end;
$patch$;

notify pgrst, 'reload schema';
commit;
