import assert from 'node:assert/strict';import fs from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',jose='33333333-3333-4333-8333-333333333333',ambar='44444444-4444-4444-8444-444444444444',first='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',copy='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${jose}'),('${ambar}');
 create function auth.uid()returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;grant usage on schema auth to authenticated;
 create function public.can_view_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and s='receivables'$$;
 create function public.can_edit_owner_screen(o uuid,s text)returns boolean language sql stable as $$select public.can_view_owner_screen(o,s) and current_setting('test.edit')='true'$$;
 create table public.fixture_financial(data jsonb);insert into public.fixture_financial values('{"balance":100,"notes":"Sin cambios financieros"}');
 set test.actor='${jose}';set test.edit='true';`);
 const sql=fs.readFileSync('supabase/migrations/20261218000500_cxc_management_drafts.sql','utf8');await db.exec(sql);await db.exec(sql);await db.exec('set role authenticated');
 const save=(id,sequence,done=false,sources=[],actor=jose,ownerId=owner)=>db.query('select public.save_cxc_v21_management_draft($1,$2,$3,$4,$5,$6,$7,$8) result',[ownerId,actor,'jose',id,sequence,done,{version:1,sections:{workspace:{value:{note:'Pendiente '+sequence},pending:true}},generation:{all:0,scope:0},sources},sources]).then(r=>r.rows[0].result);
 const read=(actor=jose)=>db.query('select public.read_cxc_v21_management_drafts($1,$2,$3) result',[owner,actor,'jose']).then(r=>r.rows[0].result);
 assert.equal((await save(first,1)).applied,true);assert.equal((await save(first,3)).applied,true);assert.equal((await save(first,2)).applied,false);assert.equal((await read())[0].sequence,3);
 await save(copy,1,false,[{id:first,sequence:3}]);await save(first,4);await save(copy,2,true,[{id:first,sequence:3}]);assert.equal((await read()).find(v=>v.id===first).done,false,'A newer origin is not erased by finishing a recovered copy');
 await save(copy,3,true,[{id:first,sequence:4}]);assert.equal((await read()).find(v=>v.id===first).done,true);assert.equal((await save(first,4)).applied,false,'A delayed backup cannot resurrect a resolved exact version');
 await save(first,5);assert.equal((await read()).find(v=>v.id===first).done,false,'Genuine later work has its own sequence and is preserved');
 await assert.rejects(save(copy,4,false,[],ambar),/acceso|guardar/);await assert.rejects(save(copy,4,false,[],jose,ambar),/guardar/);
 await db.exec(`set test.actor='${ambar}'`);assert.deepEqual(await read(ambar),[]);assert.equal((await db.query('select count(*) total from public.cxc_v21_management_drafts_cloud')).rows[0].total,0);await assert.rejects(read(jose),/acceso/);
 await db.exec(`set test.actor='${jose}';set test.edit='false'`);assert((await read()).length>0);await assert.rejects(save(first,6),/guardar/);
 await db.exec('set role anon');await assert.rejects(read(),/permission denied/);await db.exec('reset role');assert.deepEqual((await db.query('select data from public.fixture_financial')).rows[0].data,{balance:100,notes:'Sin cambios financieros'});
 console.log('PASS draft SQL: actor/owner RLS, monotonic backup sequence, exact-version resolution, later origin work preserved, resolved drafts cannot reappear from delayed retries, read-only/anonymous denied, no financial mutations. Local database only.');
}finally{await db.close();}
