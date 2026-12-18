-- Draft backups are private working copies, independent of confirmed management.
create table if not exists public.cxc_v21_management_drafts_cloud(
 user_id uuid not null references auth.users(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 draft_id uuid not null,portfolio_id text not null check(length(portfolio_id) between 1 and 100),
 sequence bigint not null check(sequence>0),done boolean not null default false,
 data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<=524288),
 updated_at timestamptz not null default clock_timestamp(),primary key(user_id,actor_id,draft_id)
);
create index if not exists cxc_drafts_scope on public.cxc_v21_management_drafts_cloud(user_id,actor_id,portfolio_id,updated_at desc);
alter table public.cxc_v21_management_drafts_cloud enable row level security;
revoke all on public.cxc_v21_management_drafts_cloud from anon,authenticated;
grant select,insert,update on public.cxc_v21_management_drafts_cloud to authenticated;
drop policy if exists cxc_drafts_read on public.cxc_v21_management_drafts_cloud;
create policy cxc_drafts_read on public.cxc_v21_management_drafts_cloud for select to authenticated using
 (actor_id=(select auth.uid()) and (select public.can_view_owner_screen(user_id,'receivables')));
drop policy if exists cxc_drafts_insert on public.cxc_v21_management_drafts_cloud;
create policy cxc_drafts_insert on public.cxc_v21_management_drafts_cloud for insert to authenticated with check
 (actor_id=(select auth.uid()) and (select public.can_edit_owner_screen(user_id,'receivables')));
drop policy if exists cxc_drafts_update on public.cxc_v21_management_drafts_cloud;
create policy cxc_drafts_update on public.cxc_v21_management_drafts_cloud for update to authenticated using
 (actor_id=(select auth.uid()) and (select public.can_edit_owner_screen(user_id,'receivables'))) with check
 (actor_id=(select auth.uid()) and (select public.can_edit_owner_screen(user_id,'receivables')));

create or replace function public.read_cxc_v21_management_drafts(p_user_id uuid,p_actor_id uuid,p_portfolio_id text)
returns jsonb language plpgsql security invoker set search_path=public as $$
begin
 if auth.uid() is null or auth.uid() is distinct from p_actor_id or not coalesce(public.can_view_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No tienes acceso a estos borradores' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',draft_id,'owner',user_id,'actor',actor_id,'portfolio',portfolio_id,
  'sequence',sequence,'done',done,'data',data,'updatedAt',updated_at) order by updated_at desc),'[]'::jsonb)
  from public.cxc_v21_management_drafts_cloud where user_id=p_user_id and actor_id=p_actor_id and portfolio_id=p_portfolio_id);
end $$;
create or replace function public.save_cxc_v21_management_draft(p_user_id uuid,p_actor_id uuid,p_portfolio_id text,p_draft_id uuid,p_sequence bigint,p_done boolean,p_data jsonb,p_sources jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare saved public.cxc_v21_management_drafts_cloud%rowtype;applied boolean;
begin
 if auth.uid() is null or auth.uid() is distinct from p_actor_id or not coalesce(public.can_edit_owner_screen(p_user_id,'receivables'),false) then
  raise exception 'No puedes guardar este borrador' using errcode='42501';end if;
 if p_sequence is null or p_sequence<1 or p_done is null or jsonb_typeof(p_data) is distinct from 'object'
  or jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources)>100 then raise exception 'Borrador inválido' using errcode='22023';end if;
 insert into public.cxc_v21_management_drafts_cloud(user_id,actor_id,draft_id,portfolio_id,sequence,done,data)
  values(p_user_id,p_actor_id,p_draft_id,p_portfolio_id,p_sequence,p_done,case when p_done then '{}'::jsonb else p_data end)
  on conflict(user_id,actor_id,draft_id) do update set sequence=excluded.sequence,done=excluded.done,data=excluded.data,updated_at=clock_timestamp()
   where cxc_v21_management_drafts_cloud.portfolio_id=excluded.portfolio_id and cxc_v21_management_drafts_cloud.sequence<excluded.sequence returning * into saved;
 applied:=found;
 if not applied then select * into saved from public.cxc_v21_management_drafts_cloud where user_id=p_user_id and actor_id=p_actor_id and draft_id=p_draft_id;end if;
 if not found then raise exception 'No se confirmó el borrador';end if;
 -- An acknowledged copy resolves only the exact source version it recovered.
 -- A still-open device writing a newer sequence keeps its separate working copy.
 if applied and p_done then
  update public.cxc_v21_management_drafts_cloud d set done=true,data='{}'::jsonb,updated_at=clock_timestamp()
   where d.user_id=p_user_id and d.actor_id=p_actor_id and d.portfolio_id=p_portfolio_id
    and exists(select 1 from jsonb_array_elements(p_sources) s where s->>'id'=d.draft_id::text and (s->>'sequence')::bigint=d.sequence);
 end if;
 return jsonb_build_object('applied',applied,'row',jsonb_build_object('id',saved.draft_id,'owner',saved.user_id,'actor',saved.actor_id,'portfolio',saved.portfolio_id,
 'sequence',saved.sequence,'done',saved.done,'data',saved.data,'updatedAt',saved.updated_at));
end $$;
revoke all on function public.read_cxc_v21_management_drafts(uuid,uuid,text),public.save_cxc_v21_management_draft(uuid,uuid,text,uuid,bigint,boolean,jsonb,jsonb) from public,anon;
grant execute on function public.read_cxc_v21_management_drafts(uuid,uuid,text),public.save_cxc_v21_management_draft(uuid,uuid,text,uuid,bigint,boolean,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
