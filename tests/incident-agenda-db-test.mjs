import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const sql = readFileSync("supabase/146-incident-agenda.sql", "utf8");
assert.equal(sql, readFileSync("supabase/migrations/20261205000100_incident_agenda.sql", "utf8"));
const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const member = "33333333-3333-4333-8333-333333333333";
const draft = { id: "cita-1", title: "Inspección", type: "Inspección", date: "2026-12-06", time: "10:00", responsible: "Ana", location: "Aseguradora", notes: "Traer documentos", reminderDays: 1, targetKind: "insurance", targetId: "claim-1", status: "pending", history: [{ action: "forged" }], version: 99 };
const save = async (item, version = null, user = owner) => (await db.query("select public.save_incident_agenda_item($1,$2::jsonb,$3) as result", [user, JSON.stringify(item), version])).rows[0].result;
try {
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),('${other}'),('${member}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor', true), '')::uuid $$;
    create function public.can_view_owner_screen(owner_id uuid, screen text) returns boolean language sql stable as $$
      select screen = 'incidents' and (auth.uid() = owner_id or (auth.uid() = '${member}'::uuid and owner_id = '${owner}'::uuid)) $$;
    create function public.can_edit_owner_screen(owner_id uuid, screen text) returns boolean language sql stable as $$
      select public.can_view_owner_screen(owner_id, screen) and current_setting('test.permission', true) = 'edit' $$;
    create table public.insurance_claims_cloud(user_id uuid, id text, data jsonb);
    create table public.collision_cases_cloud(user_id uuid, id text, data jsonb);
    create table public.pending_incidents_cloud(user_id uuid, id text, data jsonb);
    insert into public.insurance_claims_cloud values('${owner}','claim-1','{"status":"Activo"}'),('${other}','other-claim','{}');
    insert into public.collision_cases_cloud values('${owner}','trial-1','{"trialDate":"2026-12-07"}');
    insert into public.pending_incidents_cloud values('${owner}','pending-1','{}');
    grant usage on schema auth to authenticated;
    set test.actor = '${owner}'; set test.permission = 'edit';
  `);
  await db.exec(sql);
  await db.exec(sql);
  await db.exec("set role authenticated");
  let saved = await save(draft);
  assert.equal(saved.version, 1);
  assert.equal(saved.history.length, 1);
  assert.equal(saved.history[0].action, "created");
  assert.equal(saved.history[0].by, owner);
  const initialCreatedAt = saved.createdAt;
  saved = await save({ ...draft, date: "2026-12-09", time: "11:00" }, 1);
  assert.equal(saved.version, 2);
  assert.equal(saved.createdAt, initialCreatedAt);
  assert.equal(saved.history[1].action, "rescheduled");
  assert.equal(saved.history[1].previousDate, "2026-12-06");
  await assert.rejects(save({ ...draft, title: "Cambio perdido" }, 1), /Otra persona modificó/);
  await assert.rejects(save(draft), /Otra persona modificó/);
  saved = await save({ ...saved, status: "completed" }, 2);
  assert.equal(saved.status, "completed");
  assert.equal(saved.history.at(-1).action, "completed");
  await assert.rejects(save({ ...saved, status: "pending" }, 3), /ya está completado/);
  const general = await save({ ...draft, id: "general", targetKind: null, targetId: null });
  const cancelled = await save({ ...general, status: "cancelled" }, 1);
  assert.equal(cancelled.history.at(-1).action, "cancelled");
  for (const [kind, id] of [["judicial", "trial-1"], ["pending", "pending-1"]]) {
    assert.equal((await save({ ...draft, id: kind, targetKind: kind, targetId: id })).targetId, id);
  }
  await assert.rejects(save({ ...draft, id: "foreign", targetId: "other-claim" }), /ya no está disponible/);
  await assert.rejects(save({ ...draft, id: "missing", targetId: "nonexistent" }), /ya no está disponible/);
  await assert.rejects(save({ ...draft, id: "bad-kind", targetKind: "invalid" }), /Tipo de expediente inválido/);
  await assert.rejects(save({ ...draft, id: "orphan", targetKind: null }), /Selecciona un expediente/);
  for (const patch of [{ title: " " }, { date: "2026-02-30" }, { time: "25:00" }, { type: "Juicio" }, { reminderDays: 9 }, { status: "completed" }]) {
    await assert.rejects(save({ ...draft, id: "invalid", ...patch }));
  }
  await assert.rejects(db.exec("update public.incident_agenda_cloud set data = '{}'"), /permission denied/);
  await assert.rejects(db.exec("delete from public.incident_agenda_cloud"), /permission denied/);
  await db.exec(`set test.actor = '${member}'; set test.permission = 'read'`);
  assert.equal((await db.query("select * from public.incident_agenda_cloud")).rows.length, 4);
  await assert.rejects(save({ ...draft, id: "reader" }), /No tienes permiso/);
  await db.exec("set test.permission = 'edit'");
  const delegated = await save({ ...draft, id: "member" });
  assert.equal(delegated.history[0].by, member);
  await db.exec(`set test.actor = '${other}'`);
  assert.equal((await db.query("select * from public.incident_agenda_cloud")).rows.length, 0);
  await assert.rejects(save({ ...draft, id: "cross-owner" }), /No tienes permiso/);
  await db.exec("reset role");
  assert.deepEqual((await db.query("select data from insurance_claims_cloud where id = 'claim-1'")).rows[0].data, { status: "Activo" });
  assert.deepEqual((await db.query("select data from collision_cases_cloud where id = 'trial-1'")).rows[0].data, { trialDate: "2026-12-07" });
  console.log("OK agenda DB: permisos por propietario, lectura compartida, vínculos, validaciones, historial y conflictos; expedientes intactos.");
} finally { await db.close(); }
