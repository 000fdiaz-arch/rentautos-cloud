-- Keep the payment table's visibility map and planner statistics current.
-- Per-table maintenance settings only: no business rows, grants, RLS policies,
-- functions or triggers are changed. Bound lock waiting during live traffic.
begin;
set local lock_timeout='2s';
set local statement_timeout='5s';
alter table public.payments_cloud set (
  autovacuum_vacuum_scale_factor=0.05,
  autovacuum_vacuum_insert_scale_factor=0.05,
  autovacuum_analyze_scale_factor=0.05
);
commit;
