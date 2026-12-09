import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const config = { version: 1, collectors: [{ id: "one", name: "Ambar", groups: ["A","C"], userId: null, emails: [] }, { id: "two", name: "Nuevo cobrador", groups: ["E","T"], userId: null, emails: [] }] };
try {
  await db.exec(`create role authenticated; create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),('${other}');
    create type public.app_role as enum ('admin','operador','lectura');
    create table public.user_profiles(id uuid primary key, data_owner_user_id uuid, role public.app_role, is_active boolean default true, permissions jsonb default '{}');
    insert into public.user_profiles(id,data_owner_user_id,role) values('33333333-3333-4333-8333-333333333333','${owner}','operador');
    create function public.default_screen_permissions(role public.app_role) returns jsonb language sql stable as $$ select jsonb_build_object('receivables',jsonb_build_object('view', role in ('admin','operador'),'edit',role in ('admin','operador'))) $$;
    grant select on public.user_profiles to authenticated;
    create function public.has_role(required public.app_role) returns boolean language sql stable as $$ select current_setting('test.role',true) = required::text $$;
    create function public.can_view_owner_screen(owner_id uuid, screen text) returns boolean language sql stable as $$ select owner_id::text = current_setting('test.owner',true) and screen = 'receivables' $$;
    create function public.can_edit_owner_screen(owner_id uuid, screen text) returns boolean language sql stable as $$ select public.can_view_owner_screen(owner_id,screen) and current_setting('test.permission',true) = 'edit' $$;
    set test.role='admin'; set test.permission='edit'; set test.owner='${owner}';`);
  const sql = fs.readFileSync("supabase/migrations/20261207000100_cxc_v21_portfolios.sql", "utf8");
  await db.exec(sql); await db.exec(sql);
  const accountSql=fs.readFileSync("supabase/migrations/20261209000400_cxc_v21_portfolio_accounts.sql","utf8");
  await db.exec(accountSql);await db.exec(accountSql);
  const invalid = [null, {}, { collectors: [] }, { version: 1 }, { ...config, version: "1" }, { ...config, collectors: [] },
    { ...config, collectors: [null] }, { version:1, collectors:[{id:"bad",name:"Bad"}] },
    { ...config, collectors:[...config.collectors,config.collectors[0]] },
    { ...config, collectors:[config.collectors[0],{ ...config.collectors[1], groups:["A"] }] },
    ...[{name:" "},{name:2},{groups:["a"]},{groups:["A","A"]},{groups:null},{userId:"bad"},{emails:[2]}].map(patch=>({version:1,collectors:[{...config.collectors[0],...patch}]}))];
  for(const data of invalid) assert.equal((await db.query("select public.is_valid_cxc_v21_portfolios($1::jsonb) as valid",[JSON.stringify(data)])).rows[0].valid,false,JSON.stringify(data));
  await db.exec("set role authenticated");
  const insert = (user, data=config, revision=1) => db.query("insert into public.receivables_portfolios_cloud(user_id,data,revision) values($1,$2::jsonb,$3) returning revision",[user,JSON.stringify(data),revision]);
  assert.equal((await insert(owner)).rows[0].revision,1);
  await assert.rejects(insert(other), /row-level security/);
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=3"), /distribución cambió/);
  assert.equal((await db.query("update public.receivables_portfolios_cloud set data=$1::jsonb,revision=2 where user_id=$2 and revision=1 returning revision",[JSON.stringify(config),owner])).rows[0].revision,2);
  assert.equal((await db.query("update public.receivables_portfolios_cloud set revision=2 where user_id=$1 and revision=1 returning revision",[owner])).rows.length,0);
  const linked={version:1,collectors:[{...config.collectors[0],userId:'33333333-3333-4333-8333-333333333333'}]};
  assert.equal((await db.query("update public.receivables_portfolios_cloud set data=$1::jsonb,revision=3 where user_id=$2 returning revision",[JSON.stringify(linked),owner])).rows[0].revision,3);
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set data=$1::jsonb,revision=4 where user_id=$2",[JSON.stringify({version:1,collectors:[{...linked.collectors[0],userId:other}]}),owner]),/cuenta del cobrador/);
  await db.exec("reset role; update public.user_profiles set is_active=false; set role authenticated");
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=4 where user_id=$1",[owner]),/cuenta del cobrador/);
  await db.exec("reset role; update public.user_profiles set permissions='{\"receivables\":{\"view\":true,\"edit\":false}}'; set role authenticated");
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=4 where user_id=$1",[owner]),/cuenta del cobrador/);
  await db.exec("reset role; update public.user_profiles set is_active=true, permissions='{\"receivables\":{\"view\":false}}'; set role authenticated");
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=4 where user_id=$1",[owner]),/cuenta del cobrador/);
  await db.exec("reset role; update public.user_profiles set permissions='{}',data_owner_user_id='"+other+"'; set role authenticated");
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=4 where user_id=$1",[owner]),/cuenta del cobrador/);
  await db.exec("reset role; update public.user_profiles set data_owner_user_id='"+owner+"',role='admin'; set role authenticated");
  await assert.rejects(db.query("update public.receivables_portfolios_cloud set revision=4 where user_id=$1",[owner]),/cuenta del cobrador/);
  await db.exec("set test.role='operador'");
  assert.equal((await db.query("select * from public.receivables_portfolios_cloud")).rows.length,1);
  assert.equal((await db.query("update public.receivables_portfolios_cloud set revision=4 returning revision")).rows.length,0);
  await assert.rejects(insert(owner), /row-level security/);
  await assert.rejects(db.exec("delete from public.receivables_portfolios_cloud"), /permission denied/);
  await db.exec(`set test.owner='${other}'`);
  assert.equal((await db.query("select * from public.receivables_portfolios_cloud")).rows.length,0);
  await db.exec("set test.role='admin'; set test.permission='read'");
  await assert.rejects(insert(other), /row-level security/);
  console.log("PASS SQL aislado: migración repetible, esquema válido, cuentas/letras únicas, permisos ADMIN, propietario y revisiones; ninguna base remota modificada.");
} finally { await db.close(); }
