import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite(), owner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table auth.users(id uuid primary key); insert into auth.users values('${owner}'),('${other}');
    create function public.can_edit_owner_screen(o uuid,s text) returns boolean language sql as $$select s='control_units' and auth.uid()=o$$;
    grant usage on schema auth,public to authenticated,anon;`);
  await db.exec(fs.readFileSync('supabase/migrations/20261212000400_fleet_document_vision_quota.sql','utf8'));
  const actor = async (id, role='authenticated') => db.exec(`reset role; set request.jwt.claim.sub='${id}'; set role ${role};`);
  const claim = async o => (await db.query('select public.claim_fleet_document_vision_request($1) as allowed',[o])).rows[0].allowed;
  await actor(owner); for(let i=0;i<12;i++) assert.equal(await claim(owner),true); assert.equal(await claim(owner),false);
  await assert.rejects(claim(other),/Acceso no autorizado/);
  await assert.rejects(db.query('select * from public.fleet_document_vision_usage'),/permission denied/);
  await db.exec(`reset role; update public.fleet_document_vision_usage set minute_start=now()-interval '2 minutes', requests=119;`);
  await actor(owner); assert.equal(await claim(owner),true); assert.equal(await claim(owner),false);
  await actor(other); assert.equal(await claim(other),true,'A different user has an independent budget.');
  await actor('', 'anon'); await assert.rejects(claim(owner),/permission denied/);
  console.log('PASS AI quota: per-minute/day budgets, atomic increments, owner permission, independent actors and no direct table access.');
} finally { await db.close(); }
