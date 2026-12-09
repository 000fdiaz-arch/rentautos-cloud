-- Explicit recoveries of omitted rent charges, separate from historical receipts and cash income.
create table if not exists public.rent_charge_recoveries_cloud (
  user_id uuid not null,
  client_id text not null,
  charge_date date not null,
  recovery_id text not null,
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  authorized_by text not null,
  actor_user_id uuid,
  before_client jsonb not null,
  after_client jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, client_id, charge_date)
);

alter table public.rent_charge_recoveries_cloud enable row level security;
revoke all on public.rent_charge_recoveries_cloud from public, anon, authenticated;
grant select on public.rent_charge_recoveries_cloud to authenticated;
grant all on public.rent_charge_recoveries_cloud to service_role;
drop policy if exists rent_charge_recoveries_read_owner on public.rent_charge_recoveries_cloud;
create policy rent_charge_recoveries_read_owner on public.rent_charge_recoveries_cloud
for select to authenticated using (public.can_access_owner_data(user_id));
