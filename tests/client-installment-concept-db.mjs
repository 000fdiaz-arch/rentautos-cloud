import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const admin = "22222222-2222-4222-8222-222222222222";
const editor = "33333333-3333-4333-8333-333333333333";
const inactive = "44444444-4444-4444-8444-444444444444";
const actor = async id => {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
};
const denied = async (action, code = "42501") => {
  let error;
  try { await action(); } catch (caught) { error = caught; }
  assert.equal(error?.code, code, error?.message ?? "Expected a database denial");
};
const read = async () => (await db.query("select data from clients_cloud where id='a25'")).rows[0].data;
const update = async value => db.query("update clients_cloud set data=$1 where id='a25'", [value]);
const insertPayment = async (id, fields = {}) => db.query("insert into payments_cloud(user_id,id,data) values($1,$2,$3) returning data", [owner, id, { id, clientId: "a25", amountReceived: 50, ...fields }]);

try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create type app_role as enum ('admin','operador','lectura');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table user_profiles(id uuid primary key, role app_role, is_active boolean);
    create function has_role(required_role app_role) returns boolean language sql security definer as $$select exists(select 1 from user_profiles where id=auth.uid() and is_active and role=required_role)$$;
    create function can_access_owner_data(o uuid) returns boolean language sql as $$select o='${owner}'::uuid$$;
    create function can_edit_owner_screen(o uuid,s text) returns boolean language sql as $$select auth.uid() is not null and o='${owner}'::uuid$$;
    create table clients_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
    create table payments_cloud(user_id uuid,id text,data jsonb,primary key(user_id,id));
    grant usage on schema public,auth to authenticated;
    grant select,insert,update on clients_cloud,payments_cloud to authenticated;
    insert into user_profiles values('${admin}','admin',true),('${editor}','operador',true),('${inactive}','admin',false);
    insert into clients_cloud values('${owner}','a25','{"id":"a25","name":"Cliente A25","unitId":"A25","balance":600,"installmentsRemaining":12}',now());
    insert into payments_cloud values('${owner}','legacy','{"id":"legacy","clientId":"a25","amountReceived":50}');`);
  // Exercise the real guarded RPC as well as direct writes and PostgREST upserts.
  const guarded = fs.readFileSync("supabase/migrations/20261211000200_client_write_scope_and_incident_effects.sql", "utf8").split("-- Incident editors")[0];
  await db.exec(guarded + "\ncommit;");
  await db.exec("alter default privileges grant execute on functions to authenticated, anon;");
  const migration = fs.readFileSync("supabase/migrations/20261229000100_client_installment_concept_admin.sql", "utf8");
  await db.exec(migration);
  await db.exec(migration); // Safe to apply again.
  const privilegeMigration = fs.readFileSync("supabase/migrations/20261229000200_client_installment_concept_trigger_privileges.sql", "utf8");
  await db.exec(privilegeMigration);
  await db.exec(privilegeMigration);
  for (const role of ["authenticated", "anon"]) {
    const privileges = await db.query("select has_function_privilege($1,'public.guard_client_installment_concept()','execute') client, has_function_privilege($1,'public.snapshot_payment_installment_concept()','execute') receipt", [role]);
    assert.deepEqual(privileges.rows[0], { client: false, receipt: false });
  }

  await actor(editor);
  const original = await read();
  await denied(() => update({ ...original, installmentConcept: "parts" }));
  await denied(() => db.query("insert into clients_cloud(user_id,id,data) values($1,'new',$2)", [owner, { id: "new", installmentConcept: "parts" }]));
  await denied(() => db.query("select sync_client_deltas_guarded($1,$2)", [owner, [{ clientId: "a25", previousClient: original, nextClient: { ...original, installmentConcept: "parts" } }]]));
  for (const id of [inactive, ""]) {
    await actor(id);
    await denied(() => update({ ...original, installmentConcept: "parts" }));
  }
  await actor(admin);
  await denied(() => update({ ...original, installmentConcept: "unknown" }), "22023");
  await db.query("select sync_client_deltas_guarded($1,$2)", [owner, [{ clientId: "a25", previousClient: original, nextClient: { ...original, installmentConcept: "parts" } }]]);
  let current = await read();
  assert.equal(current.installmentConcept, "parts");
  assert.equal(current.balance, 600);
  assert.equal(current.installmentsRemaining, 12);

  await actor(editor);
  for (const value of ["rent", undefined, null]) await denied(() => update({ ...current, installmentConcept: value }));
  await update({ ...current, name: "Nombre editado" });
  current = await read();
  await db.query("insert into clients_cloud(user_id,id,data) values($1,'a25',$2) on conflict(user_id,id) do update set data=excluded.data", [owner, { ...current, balance: 550 }]);
  assert.equal((await read()).installmentConcept, "parts");
  assert.equal((await read()).balance, 550);

  // Payment payloads cannot invent or remove the snapshot of the stored account.
  assert.equal((await insertPayment("pieces", { installmentConcept: "rent" })).rows[0].data.installmentConcept, "parts");
  assert.equal((await insertPayment("rental", { paymentContext: "provisional_rental", installmentConcept: "parts" })).rows[0].data.installmentConcept, "rent");
  await denied(() => db.query("update payments_cloud set data=data||'{\"installmentConcept\":\"rent\"}' where id='pieces'"));
  await actor(admin);
  await update({ ...(await read()), installmentConcept: "rent" });
  await actor(editor);
  assert.equal((await insertPayment("rent", { installmentConcept: "parts" })).rows[0].data.installmentConcept, "rent");
  await db.query("insert into payments_cloud(user_id,id,data) values($1,'pieces',$2) on conflict(user_id,id) do update set data=excluded.data", [owner, { id: "pieces", clientId: "a25", receiptDeliveryStatus: "sent" }]);
  assert.equal((await db.query("select data from payments_cloud where id='pieces'")).rows[0].data.installmentConcept, "parts");
  await db.query("insert into payments_cloud(user_id,id,data) values($1,'legacy',$2) on conflict(user_id,id) do update set data=excluded.data", [owner, { id: "legacy", clientId: "a25", installmentConcept: "parts", receiptDeliveryStatus: "sent" }]);
  assert.equal((await db.query("select data from payments_cloud where id='legacy'")).rows[0].data.installmentConcept, undefined);
  console.log("PASS administrator-only client concept: direct writes, guarded RPC, inserts, unmarking, active roles, preserved ordinary edits/upserts, authoritative and historical receipt snapshots.");
} finally { await db.close(); }
