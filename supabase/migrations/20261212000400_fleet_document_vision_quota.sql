-- Atomic per-user usage budget. No document text, image or provider key is stored.
begin;
create table if not exists public.fleet_document_vision_usage (
  actor_id uuid not null references auth.users(id) on delete cascade,
  usage_day date not null,
  requests integer not null check (requests between 1 and 120),
  minute_start timestamptz not null,
  minute_requests integer not null check (minute_requests between 1 and 12),
  primary key (actor_id, usage_day)
);
alter table public.fleet_document_vision_usage enable row level security;
revoke all on public.fleet_document_vision_usage from public, anon, authenticated;
create or replace function public.claim_fleet_document_vision_request(p_owner_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_now timestamptz := clock_timestamp(); v_claimed integer;
begin
  if v_actor is null or not public.can_edit_owner_screen(p_owner_id, 'control_units') then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  insert into public.fleet_document_vision_usage as usage(actor_id, usage_day, requests, minute_start, minute_requests)
  values(v_actor, (v_now at time zone 'UTC')::date, 1, v_now, 1)
  on conflict (actor_id, usage_day) do update set
    requests = usage.requests + 1,
    minute_start = case when usage.minute_start <= v_now - interval '1 minute' then v_now else usage.minute_start end,
    minute_requests = case when usage.minute_start <= v_now - interval '1 minute' then 1 else usage.minute_requests + 1 end
  where usage.requests < 120 and (usage.minute_start <= v_now - interval '1 minute' or usage.minute_requests < 12)
  returning requests into v_claimed;
  return v_claimed is not null;
end;
$$;
revoke all on function public.claim_fleet_document_vision_request(uuid) from public, anon;
grant execute on function public.claim_fleet_document_vision_request(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
