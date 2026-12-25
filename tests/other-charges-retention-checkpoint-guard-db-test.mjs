import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const event = (checkpointPaymentId, extra = {}) => ({ mode: "automatic", cycle: "daily", baseAmount: 3,
  cyclesElapsed: 3, calculatedAmount: 9, appliedAmount: 9, checkpointPaymentId, ...extra });
const payment = (id, clientId, retention, dateApplied = "2026-12-25") => ({ id, clientId, dateApplied,
  createdAt: dateApplied + "T12:00:00Z", amountReceived: 38, balanceBefore: 159, balanceAfter: 130,
  appliedToRent: 29, otherChargesRetentionEvent: retention });
async function insert(p) { return db.query("insert into payments_cloud(user_id,id,data) values($1,$2,$3)", [owner, p.id, p]); }
async function register(p) {
  return db.query("select register_client_payment_deltas($1,$2,159,$3,$4) result",
    [owner, p.clientId, { id: p.clientId, balance: 130 }, [p]]);
}
try {
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key);insert into auth.users values('${owner}');
    create function can_access_owner_data(uuid) returns boolean language sql as $$select true$$;
    create table clients_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
    create table payments_cloud(user_id uuid,id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,id));
    create publication supabase_realtime;`);
  await db.exec(readFileSync("supabase/113-other-charges-retention-checkpoints.sql", "utf8"));
  await db.exec(readFileSync("supabase/22-payment-deltas.sql", "utf8"));
  const clients = ["d76", "weekly", "biweekly", "monthly", "first", "manual", "each", "backdated", "batch"];
  for (const id of clients) await db.query("insert into clients_cloud(user_id,id,data) values($1,$2,$3)", [owner, id, { id, balance: 159 }]);
  for (const id of clients.filter(c => c !== "first")) await insert(payment("prior-" + id, id, event(null), "2026-12-22"));
  const migration = readFileSync("supabase/migrations/20261225000200_other_charges_retention_checkpoint_guard.sql", "utf8");
  await db.exec(migration); await db.exec(migration);
  for (const retention of [event(null), event("missing"), { ...event(undefined), cyclesElapsed: 17, calculatedAmount: 51, appliedAmount: 38 }]) {
    await assert.rejects(register(payment("bad", "d76", retention)), /OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED/);
    assert.equal((await db.query("select data->>'balance' balance from clients_cloud where id='d76'")).rows[0].balance, "159", "Rejected payment must not change the client");
    assert.equal((await db.query("select count(*)::int n from payments_cloud where id='bad'")).rows[0].n, 0);
  }
  const good = payment("good", "d76", event("prior-d76"));
  await register(good);
  assert.equal((await db.query("select payment_id from other_charges_retention_checkpoints_cloud where client_id='d76'")).rows[0].payment_id, "good");
  // Matching balance alone cannot detect a stale charge-only payment on another device.
  await db.query("update clients_cloud set data=jsonb_set(data,'{balance}','159') where id='d76'");
  await assert.rejects(register(payment("stale-same-balance", "d76", event("prior-d76"))), /OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED/);
  await db.query("insert into payments_cloud(user_id,id,data) values($1,$2,$3) on conflict do nothing", [owner, good.id, good]);
  await db.query("update payments_cloud set data=data||'{\"receiptDeliveryStatus\":\"sent\"}' where id='good'");
  for (const cycle of ["weekly", "biweekly", "monthly"]) {
    await assert.rejects(register(payment("bad-" + cycle, cycle, event(null, { cycle }))), /OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED/);
    await register(payment("good-" + cycle, cycle, event("prior-" + cycle, { cycle })));
  }
  await register(payment("new-first", "first", event(null)));
  await register(payment("manual-payment", "manual", { mode: "manual", cycle: "daily" }));
  await register(payment("each-payment", "each", { mode: "automatic", cycle: "when_payment" }));
  await insert(payment("future", "backdated", event("prior-backdated"), "2026-12-30"));
  await insert(payment("backdated-good", "backdated", event("prior-backdated"), "2026-12-24"));
  const batch = [payment("batch-good", "batch", event("prior-batch")), payment("batch-stale", "batch", event("prior-batch"))];
  batch[1].balanceBefore = 130;
  await assert.rejects(db.query("select register_client_payment_deltas($1,'batch',159,$2,$3)", [owner, { id: "batch", balance: 101 }, batch]), /OTHER_CHARGES_RETENTION_CHECKPOINT_CHANGED/);
  assert.equal((await db.query("select count(*)::int n from payments_cloud where id like 'batch-%'")).rows[0].n, 0, "A stale member must roll back the whole batch");
  assert.equal((await db.query("select data->>'balance' balance from clients_cloud where id='batch'")).rows[0].balance, "159");
  assert.equal((await db.query("select has_function_privilege('authenticated','guard_payment_retention_checkpoint()','execute') allowed")).rows[0].allowed, false);
  console.log("OK DB: incomplete/stale automatic allocations rejected atomically across cycles; first, manual, per-payment, backdated, retry and metadata paths preserved.");
} finally { await db.close(); }
