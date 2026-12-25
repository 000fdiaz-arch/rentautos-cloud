import { refreshCloudDailyRouteMinimums } from "./routeDailyMinimums";
import type {
  Client,
  OtherChargesRetentionCheckpoint,
  OtherChargesRetentionCheckpointsByClient,
  OtherChargesRetentionCycle,
  OtherChargesRetentionEvent,
  Payment
} from "../types";
import { dedupeLoad, getCloudClient, hasRowChanged, PAGE_SIZE, withCloudRetry, type DataRow } from "./cloudClient";

const BANK_PAYMENT_METHODS = new Set(["ACH Express", "Deposito Bancario", "Transferencia Bancaria"]);

type PaymentDataRow = DataRow<Payment> & { updated_at?: string | null };
type LatestPaymentByClientRow = {
  client_id?: string | null;
  payment_id?: string | null;
  data?: Payment | null;
};
export type CloudLatestPaymentTarget = {
  clientId: string;
  unitId: string;
  name: string;
  cedula?: string;
};
export type DailyPaymentAttention = {
  workDate: string;
  paymentIds: string[];
};

type DailyPaymentAttentionRow = {
  work_date?: string | null;
  payment_ids?: string[] | null;
};

type OtherChargesRetentionCheckpointRow = {
  client_id?: string | null;
  payment_id?: string | null;
  date_applied?: string | null;
  payment_created_at?: string | null;
  retention_event?: unknown;
};

const OTHER_CHARGES_RETENTION_CYCLES = new Set<OtherChargesRetentionCycle>([
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "when_payment"
]);

function normalizeOtherChargesRetentionEvent(value: unknown): OtherChargesRetentionEvent | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (raw.mode !== "automatic" && raw.mode !== "manual") return undefined;
  if (typeof raw.cycle !== "string" || !OTHER_CHARGES_RETENTION_CYCLES.has(raw.cycle as OtherChargesRetentionCycle)) return undefined;
  const baseAmount = Number(raw.baseAmount);
  const cyclesElapsed = Number(raw.cyclesElapsed);
  const calculatedAmount = Number(raw.calculatedAmount);
  const appliedAmount = Number(raw.appliedAmount);
  if (![baseAmount, cyclesElapsed, calculatedAmount, appliedAmount].every(Number.isFinite)) return undefined;
  return {
    mode: raw.mode,
    cycle: raw.cycle as OtherChargesRetentionCycle,
    baseAmount,
    cyclesElapsed,
    calculatedAmount,
    appliedAmount,
    ...(raw.checkpointPaymentId === null || typeof raw.checkpointPaymentId === "string"
      ? { checkpointPaymentId: raw.checkpointPaymentId }
      : {})
  };
}

export function otherChargesRetentionCheckpointFromRow(value: unknown): OtherChargesRetentionCheckpoint | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as OtherChargesRetentionCheckpointRow;
  const clientId = typeof row.client_id === "string" ? row.client_id.trim() : "";
  const paymentId = typeof row.payment_id === "string" ? row.payment_id.trim() : "";
  const dateApplied = typeof row.date_applied === "string" ? row.date_applied.trim() : "";
  const createdAt = typeof row.payment_created_at === "string" ? row.payment_created_at.trim() : "";
  if (!clientId || !paymentId || !/^\d{4}-\d{2}-\d{2}$/.test(dateApplied)) return null;
  return {
    clientId,
    paymentId,
    dateApplied,
    createdAt,
    retentionEvent: normalizeOtherChargesRetentionEvent(row.retention_event)
  };
}

export async function loadCloudOtherChargesRetentionCheckpoints(
  userId: string
): Promise<OtherChargesRetentionCheckpointsByClient> {
  const checkpoints: OtherChargesRetentionCheckpointsByClient = {};
  let afterClientId: string | undefined;
  for (;;) {
    let query = getCloudClient()
      .from("other_charges_retention_checkpoints_cloud")
      .select("client_id,payment_id,date_applied,payment_created_at,retention_event")
      .eq("user_id", userId)
      .order("client_id", { ascending: true })
      .limit(PAGE_SIZE);
    if (afterClientId) query = query.gt("client_id", afterClientId);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) return checkpoints;
    for (const row of data) {
      const checkpoint = otherChargesRetentionCheckpointFromRow(row);
      if (checkpoint) checkpoints[checkpoint.clientId] = checkpoint;
    }
    // Continue even if the API caps a page below PAGE_SIZE. Only an empty page
    // proves that every client's checkpoint was loaded.
    const lastClientId = data[data.length - 1].client_id;
    if (typeof lastClientId !== "string" || (afterClientId && lastClientId <= afterClientId)) {
      throw new Error("No se pudo completar la consulta de abonos de Otros cargos.");
    }
    afterClientId = lastClientId;
  }
}

export async function loadCloudOtherChargesRetentionCheckpoint(
  userId: string,
  clientId: string
): Promise<OtherChargesRetentionCheckpoint | undefined> {
  const { data, error } = await getCloudClient()
    .from("other_charges_retention_checkpoints_cloud")
    .select("client_id,payment_id,date_applied,payment_created_at,retention_event")
    .eq("user_id", userId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return undefined;
  const checkpoint = otherChargesRetentionCheckpointFromRow(data);
  if (!checkpoint) throw new Error("No se pudo comprobar el ultimo abono de Otros cargos.");
  return checkpoint;
}

function normalizeCloudFolioToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]+/g, " ")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function extractCloudFoliosFromReference(reference: unknown): string[] {
  if (typeof reference !== "string") return [];
  const normalized = reference
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return [];

  const taggedFolios = Array.from(normalized.matchAll(/FOLIO\s*:\s*([^\s|]+)/gi))
    .map((match) => normalizeCloudFolioToken(match[1] ?? ""))
    .filter((folio) => folio.length > 0);
  if (taggedFolios.length > 0) return [...new Set(taggedFolios)];

  const legacyFallback = normalizeCloudFolioToken(
    normalized
      .replace(/^REFERENCIA\s*:\s*/i, "")
      .replace(/^REF\s*:\s*/i, "")
      .replace(/^FOLIO\s*:?/i, "")
  );
  return legacyFallback ? [legacyFallback] : [];
}

function parseReceiptSequence(receiptNumber: unknown): number | null {
  if (typeof receiptNumber !== "string") return null;
  const match = receiptNumber.trim().toUpperCase().match(/^REC-([0-9]+)$/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function formatReceiptSequence(seq: number): string {
  return `REC-${String(seq).padStart(4, "0")}`;
}

function isCloudStatementTimeout(error: unknown): boolean {
  const record = typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
  const code = typeof record?.code === "string" ? record.code : "";
  const message = error instanceof Error
    ? error.message
    : typeof record?.message === "string"
    ? record.message
    : "";
  const details = typeof record?.details === "string" ? record.details : "";
  const normalized = `${code} ${message} ${details}`.toLowerCase();
  return code === "57014" || normalized.includes("statement timeout") || normalized.includes("canceling statement");
}

async function runCloudPaymentQuery<T>(
  queryFactory: () => PromiseLike<{ data: T | null; error: unknown }>
): Promise<T> {
  const { data } = await withCloudRetry(async () => {
    const result = await queryFactory();
    if (result.error) throw result.error;
    return result;
  });
  return data as T;
}

async function loadCloudMaxReceiptSequence(userId: string): Promise<number> {
  const client = getCloudClient();
  let maxSeq = 0;
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await client
      .from("payments_cloud")
      .select("data")
      .eq("user_id", userId)
      .range(from, to);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ data?: Payment }>;
    for (const row of rows) {
      const seq = parseReceiptSequence(row.data?.receiptNumber);
      if (seq !== null && seq > maxSeq) maxSeq = seq;
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return maxSeq;
}

function isMissingRpcFunctionError(error: unknown): boolean {
  const record = typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
  const code = typeof record?.code === "string" ? record.code : "";
  const message = error instanceof Error
    ? error.message
    : typeof record?.message === "string"
    ? record.message
    : "";
  const details = typeof record?.details === "string" ? record.details : "";
  const normalized = `${code} ${message} ${details}`.toLowerCase();
  return (
    code === "PGRST202" ||
    normalized.includes("could not find the function") ||
    normalized.includes("function public.find_existing_processed_payment_folios") ||
    normalized.includes("function find_existing_processed_payment_folios") ||
    normalized.includes("function public.register_client_payment_delta") ||
    normalized.includes("function register_client_payment_delta") ||
    normalized.includes("function public.register_client_payment_deltas") ||
    normalized.includes("function register_client_payment_deltas") ||
    normalized.includes("function public.register_client_payment_delta_groups") ||
    normalized.includes("function register_client_payment_delta_groups") ||
    normalized.includes("function public.next_receipt_numbers") ||
    normalized.includes("function next_receipt_numbers")
  );
}

function isMissingLatestPaymentsTableError(error: unknown): boolean {
  const record = typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
  const code = typeof record?.code === "string" ? record.code : "";
  const message = error instanceof Error
    ? error.message
    : typeof record?.message === "string"
    ? record.message
    : "";
  const details = typeof record?.details === "string" ? record.details : "";
  const normalized = `${code} ${message} ${details}`.toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    normalized.includes("latest_payments_by_client_cloud") ||
    normalized.includes("could not find the table")
  );
}
export async function loadCloudPayments(userId: string): Promise<Payment[]> {
  return dedupeLoad(`payments:${userId}`, () => loadCloudPaymentsUncached(userId));
}

async function loadCloudPaymentsUncached(userId: string): Promise<Payment[]> {
  const client = getCloudClient();
  const allRows: DataRow<Payment>[] = [];
  let lastId = "";
  while (true) {
    let query = client
      .from("payments_cloud")
      .select("id,data")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query;
    if (error) throw error;
    const batch = (data ?? []) as DataRow<Payment>[];
    allRows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    lastId = batch[batch.length - 1]?.id ?? lastId;
    if (!lastId) break;
  }
  return allRows.map((row) => row.data);
}

export async function loadCloudPaymentsPage(
  userId: string,
  options?: { limit?: number; offset?: number }
): Promise<Payment[]> {
  const client = getCloudClient();
  const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(options?.limit ?? 200)));
  const offset = Math.max(0, Math.floor(options?.offset ?? 0));
  const to = offset + limit - 1;
  let rows: PaymentDataRow[];
  try {
    rows = await runCloudPaymentQuery(() => client
      .from("payments_cloud")
      .select("id,data,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .range(offset, to)) as PaymentDataRow[];
  } catch (error) {
    if (!isCloudStatementTimeout(error)) throw error;
    rows = [];
  }
  return rows.map((row) => row.data);
}

export async function loadCloudPaymentsRecent(userId: string, limit = 300): Promise<Payment[]> {
  const safeLimit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(limit)));
  return dedupeLoad(`payments-recent:${userId}:${safeLimit}`, () => loadCloudPaymentsRecentUncached(userId, safeLimit));
}

export async function loadCloudPendingCashPayments(userId: string, throughDate: string): Promise<Payment[]> {
  return dedupeLoad(`payments-pending-cash:${userId}:${throughDate}`, async () => {
    const { data, error } = await getCloudClient().rpc("read_pending_cash_payments", {
      p_user_id: userId,
      p_through_date: throughDate
    });
    if (error) throw error;
    return (data ?? []) as Payment[];
  });
}

export async function loadCloudActiveRoutePayments(userId: string, throughDate: string): Promise<Payment[]> {
  return dedupeLoad(`payments-active-route:${userId}:${throughDate}`, async () => {
    const payments: Payment[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await getCloudClient().rpc("read_active_route_payments", {
        p_user_id: userId, p_through_date: throughDate
      }).range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      const batch = (data ?? []) as Payment[];
      payments.push(...batch);
      if (batch.length < PAGE_SIZE) return payments;
    }
  });
}

export async function loadCloudDailyPaymentAttention(
  userId: string,
  workDate: string
): Promise<DailyPaymentAttention> {
  const { data, error } = await getCloudClient()
    .from("daily_payment_attention_cloud")
    .select("work_date,payment_ids")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as DailyPaymentAttentionRow | null;
  if (!row || row.work_date !== workDate) return { workDate, paymentIds: [] };
  return {
    workDate,
    paymentIds: Array.isArray(row.payment_ids)
      ? row.payment_ids.filter((paymentId): paymentId is string => typeof paymentId === "string" && paymentId.length > 0)
      : []
  };
}

export async function setCloudDailyPaymentAttention(
  userId: string,
  workDate: string,
  paymentId: string,
  checked: boolean
): Promise<DailyPaymentAttention> {
  const { data } = await withCloudRetry(async () => {
    const result = await getCloudClient().rpc("set_daily_payment_attention", {
      p_owner_user_id: userId,
      p_work_date: workDate,
      p_payment_id: paymentId,
      p_checked: checked
    });
    if (result.error) throw result.error;
    return result;
  });
  const payload = data as { workDate?: unknown; paymentIds?: unknown } | null;
  return {
    workDate: typeof payload?.workDate === "string" ? payload.workDate : workDate,
    paymentIds: Array.isArray(payload?.paymentIds)
      ? payload.paymentIds.filter((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0)
      : []
  };
}

export function subscribeCloudDailyPaymentAttention(userId: string, onChange: () => void): () => void {
  const client = getCloudClient();
  const channel = client
    .channel(`daily-payment-attention-${userId}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "daily_payment_attention_cloud", filter: `user_id=eq.${userId}` },
      onChange
    )
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

async function loadCloudPaymentsRecentUncached(userId: string, safeLimit: number): Promise<Payment[]> {
  const client = getCloudClient();
  let rows: PaymentDataRow[];
  try {
    rows = await runCloudPaymentQuery(() => client
      .from("payments_cloud")
      .select("id,data,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .range(0, safeLimit - 1)) as PaymentDataRow[];
  } catch (error) {
    if (!isCloudStatementTimeout(error)) throw error;
    rows = [];
  }
  return rows.map((row) => row.data);
}

function comparePaymentDateDesc(left: Payment, right: Payment): number {
  const byAppliedDate = right.dateApplied.localeCompare(left.dateApplied);
  if (byAppliedDate !== 0) return byAppliedDate;
  return right.createdAt.localeCompare(left.createdAt);
}

function chunkValues<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function normalizePaymentLookupText(value: string | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizePaymentLookupUnit(value: string | undefined): string {
  return normalizePaymentLookupText(value).replace(/[^a-z0-9]/g, "");
}

function normalizePaymentLookupCedula(value: string | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export function paymentMatchesTargetIdentity(payment: Payment, target: CloudLatestPaymentTarget): boolean {
  if (payment.clientId === target.clientId) return true;
  if (normalizePaymentLookupUnit(payment.clientUnit) !== normalizePaymentLookupUnit(target.unitId)) return false;
  const targetCedula = normalizePaymentLookupCedula(target.cedula);
  const paymentCedula = normalizePaymentLookupCedula(payment.clientCedula);
  if (targetCedula && paymentCedula && targetCedula === paymentCedula) return true;
  return normalizePaymentLookupText(payment.clientName) === normalizePaymentLookupText(target.name);
}

async function loadCloudPaymentsByIdentityField(
  userId: string,
  field: "data->>clientId" | "data->>clientUnit",
  value: string
): Promise<Payment[]> {
  if (!value.trim()) return [];
  const client = getCloudClient();
  const rows: DataRow<Payment>[] = [];
  let offset = 0;
  while (true) {
    const query = client
      .from("payments_cloud")
      .select("id,data")
      .eq("user_id", userId)
      .eq(field, value)
      // Do not order this database query by id: that makes Postgres walk the
      // owner's full payment history before filtering the requested client.
      // The small, targeted result is sorted by payment date in memory below.
      .range(offset, offset + PAGE_SIZE - 1);
    const batch = await runCloudPaymentQuery(() => query) as DataRow<Payment>[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += batch.length;
  }
  return rows.map((row) => row.data);
}

export async function loadCloudPaymentHistoryForReceivableTarget(
  userId: string,
  target: CloudLatestPaymentTarget
): Promise<Payment[]> {
  const normalizedTarget = {
    ...target,
    clientId: target.clientId.trim(),
    unitId: target.unitId.trim(),
    name: target.name.trim(),
    cedula: target.cedula?.trim()
  };
  if (!normalizedTarget.clientId) return [];
  const key = [
    "receivable-payment-history",
    userId,
    normalizedTarget.clientId,
    normalizePaymentLookupUnit(normalizedTarget.unitId),
    normalizePaymentLookupCedula(normalizedTarget.cedula),
    normalizePaymentLookupText(normalizedTarget.name)
  ].join(":");
  return dedupeLoad(key, async () => {
    try {
      const rpcRows = await runCloudPaymentQuery(() => getCloudClient().rpc(
        "payment_history_for_receivable_target",
        {
          p_owner_user_id: userId,
          p_client_id: normalizedTarget.clientId,
          p_unit_id: normalizedTarget.unitId || null
        }
      )) as DataRow<Payment>[];
      const byId = new Map<string, Payment>();
      for (const row of rpcRows) {
        const payment = row.data;
        if (payment && paymentMatchesTargetIdentity(payment, normalizedTarget)) byId.set(payment.id, payment);
      }
      return [...byId.values()].sort(comparePaymentDateDesc);
    } catch (error) {
      if (!isMissingRpcFunctionError(error)) throw error;
    }

    const directPayments = await loadCloudPaymentsByIdentityField(
      userId,
      "data->>clientId",
      normalizedTarget.clientId
    );
    const unitPayments = directPayments.length === 0 && normalizedTarget.unitId
      ? await loadCloudPaymentsByIdentityField(userId, "data->>clientUnit", normalizedTarget.unitId)
      : [];
    const byId = new Map<string, Payment>();
    for (const payment of [...directPayments, ...unitPayments]) {
      if (paymentMatchesTargetIdentity(payment, normalizedTarget)) byId.set(payment.id, payment);
    }
    return [...byId.values()].sort(comparePaymentDateDesc);
  });
}

export async function loadCloudLatestPaymentsForReceivableTargets(userId: string, targets: CloudLatestPaymentTarget[]): Promise<Payment[]> {
  const uniqueTargets = [...new Map(
    targets
      .filter((target) => target.clientId.trim().length > 0)
      .map((target) => [target.clientId, target])
  ).values()];
  if (uniqueTargets.length === 0) return [];

  const client = getCloudClient();
  const latestByClientId = new Map<string, Payment>();
  function mergeRows(rows: DataRow<Payment>[], targets: CloudLatestPaymentTarget[]): void {
    const targetByClientId = new Map(targets.map((target) => [target.clientId, target]));
    for (const row of rows) {
      const payment = row.data;
      if (!payment) continue;
      const directTarget = targetByClientId.get(payment.clientId);
      const target = directTarget && paymentMatchesTargetIdentity(payment, directTarget)
      ? directTarget
      : targets.find((item) => paymentMatchesTargetIdentity(payment, item));
      if (!target) continue;
      const current = latestByClientId.get(target.clientId);
      if (!current || comparePaymentDateDesc(payment, current) < 0) latestByClientId.set(target.clientId, payment);
    }
  }

  async function loadFromLatestPaymentsRpc(targets: CloudLatestPaymentTarget[]): Promise<boolean> {
    try {
      const rows = await runCloudPaymentQuery(() => client.rpc("latest_payments_for_active_receivables", {
        p_owner_user_id: userId
      })) as LatestPaymentByClientRow[];
      const targetByClientId = new Map(targets.map((target) => [target.clientId, target]));
      for (const row of rows) {
        const clientId = row.client_id ?? row.data?.clientId ?? "";
        const target = targetByClientId.get(clientId);
        const payment = row.data ?? null;
        if (!target || !payment || !paymentMatchesTargetIdentity(payment, target)) continue;
        const current = latestByClientId.get(target.clientId);
        if (!current || comparePaymentDateDesc(payment, current) < 0) latestByClientId.set(target.clientId, payment);
      }
      return true;
    } catch (error) {
      if (isMissingRpcFunctionError(error) || isCloudStatementTimeout(error)) return false;
      throw error;
    }
  }

  async function loadFromLatestPaymentsTable(targets: CloudLatestPaymentTarget[]): Promise<boolean> {
    try {
      for (const chunk of chunkValues(targets, 100)) {
        const clientIds = chunk.map((target) => target.clientId);
        const rows = await runCloudPaymentQuery(() => client
          .from("latest_payments_by_client_cloud")
          .select("client_id,payment_id,data")
          .eq("user_id", userId)
          .in("client_id", clientIds)) as LatestPaymentByClientRow[];
        const targetByClientId = new Map(chunk.map((target) => [target.clientId, target]));
        for (const row of rows) {
          const clientId = row.client_id ?? row.data?.clientId ?? "";
          const target = targetByClientId.get(clientId);
          const payment = row.data ?? null;
          if (!target || !payment || !paymentMatchesTargetIdentity(payment, target)) continue;
          const current = latestByClientId.get(target.clientId);
          if (!current || comparePaymentDateDesc(payment, current) < 0) latestByClientId.set(target.clientId, payment);
        }
      }
      return true;
    } catch (error) {
      if (isMissingLatestPaymentsTableError(error)) return false;
      throw error;
    }
  }

  const loadedFromRpc = await loadFromLatestPaymentsRpc(uniqueTargets);
  if (loadedFromRpc) return [...latestByClientId.values()];

  const loadedFromLatestPaymentsTable = await loadFromLatestPaymentsTable(uniqueTargets);
  if (loadedFromLatestPaymentsTable) return [...latestByClientId.values()];

  for (const chunk of chunkValues(uniqueTargets, 50)) {
    const missingChunk = chunk.filter((target) => !latestByClientId.has(target.clientId));
    if (missingChunk.length === 0) continue;
    const clientIds = missingChunk.map((target) => target.clientId);
    let lastId = "";
    while (true) {
      let query = client
        .from("payments_cloud")
        .select("id,data")
        .eq("user_id", userId)
        .in("data->>clientId", clientIds)
        .order("id", { ascending: true })
        .limit(PAGE_SIZE);
      if (lastId) query = query.gt("id", lastId);

      const rows = await runCloudPaymentQuery(() => query) as DataRow<Payment>[];
      mergeRows(rows, missingChunk);
      if (rows.length < PAGE_SIZE) break;
      lastId = rows[rows.length - 1]?.id ?? lastId;
      if (!lastId) break;
    }

    const missingByUnit = missingChunk.filter((target) => (
      !latestByClientId.has(target.clientId) && target.unitId.trim().length > 0
    ));
    const unitIds = [...new Set(missingByUnit.map((target) => target.unitId.trim()))];
    if (unitIds.length === 0) continue;

    lastId = "";
    while (true) {
      let query = client
        .from("payments_cloud")
        .select("id,data")
        .eq("user_id", userId)
        .in("data->>clientUnit", unitIds)
        .order("id", { ascending: true })
        .limit(PAGE_SIZE);
      if (lastId) query = query.gt("id", lastId);

      const rows = await runCloudPaymentQuery(() => query) as DataRow<Payment>[];
      mergeRows(rows, missingByUnit);
      if (rows.length < PAGE_SIZE) break;
      lastId = rows[rows.length - 1]?.id ?? lastId;
      if (!lastId) break;
    }
  }

  return [...latestByClientId.values()];
}

export async function loadCloudLatestPaymentsForClients(userId: string, clientIds: string[]): Promise<Payment[]> {
  return loadCloudLatestPaymentsForReceivableTargets(
    userId,
    clientIds.map((clientId) => ({ clientId, unitId: "", name: "" }))
  );
}

export async function loadCloudProcessedPaymentFolios(userId: string, candidateFolios?: Iterable<string>): Promise<Set<string>> {
  const client = getCloudClient();
  const requestedFolios = candidateFolios
    ? [...new Set([...candidateFolios].map(normalizeCloudFolioToken).filter((folio) => folio.length > 0))]
    : [];
  if (requestedFolios.length > 0) {
    try {
      const { data, error } = await client.rpc("find_existing_processed_payment_folios", {
        p_owner_user_id: userId,
        p_folios: requestedFolios
      });
      if (error) throw error;
      return new Set(
        (Array.isArray(data) ? data : [])
          .map((folio) => normalizeCloudFolioToken(String(folio ?? "")))
          .filter((folio) => folio.length > 0)
      );
    } catch (error) {
      if (!isMissingRpcFunctionError(error)) throw error;
      console.warn("Validacion rapida de folios no disponible; usando validacion historica.", error);
    }
  }

  const folios = new Set<string>();
  let lastId = "";
  while (true) {
    let query = client
      .from("payments_cloud")
      .select("id,data")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query;
    if (error) throw error;
    const batch = (data ?? []) as DataRow<Payment>[];
    for (const row of batch) {
      const reference = row.data?.reference ?? "";
      const isBankPayment = BANK_PAYMENT_METHODS.has(row.data?.paymentMethod ?? "");
      const isReconciledCardPayment =
        row.data?.paymentMethod === "Tarjeta" &&
        reference.toUpperCase().includes("TARJETA-CONCILIADA");
      if (!isBankPayment && !isReconciledCardPayment) continue;
      for (const folio of extractCloudFoliosFromReference(reference)) {
        folios.add(folio);
      }
    }
    if (batch.length < PAGE_SIZE) break;
    lastId = batch[batch.length - 1]?.id ?? lastId;
    if (!lastId) break;
  }
  return folios;
}

async function reserveLegacyCloudReceiptNumber(userId: string, minimumSeq: number): Promise<string> {
  const client = getCloudClient();
  const { data, error } = await client.rpc("next_receipt_number", {
    p_owner_user_id: userId
  });
  if (error) throw error;
  if (typeof data !== "string" || data.trim().length === 0) {
    throw new Error("Supabase no devolvio numero de recibo.");
  }
  const reservedReceipt = data.trim().toUpperCase();
  const reservedSeq = parseReceiptSequence(reservedReceipt);
  if (reservedSeq === null) return reservedReceipt;
  return formatReceiptSequence(Math.max(reservedSeq, minimumSeq));
}

async function loadReceiptSequenceForReservation(userId: string): Promise<number> {
  const client = getCloudClient();
  const { data, error } = await client
    .from("receipt_sequences_cloud")
    .select("seq")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const seq = Number((data as { seq?: unknown } | null)?.seq ?? 0);
  if (Number.isFinite(seq) && seq > 0) return Math.floor(seq);

  // Bootstrap only. Existing production users should already have this row,
  // so normal payment registration avoids scanning the full payment history.
  return loadCloudMaxReceiptSequence(userId);
}

async function saveReceiptSequence(userId: string, seq: number): Promise<void> {
  const client = getCloudClient();
  const { error } = await client
    .from("receipt_sequences_cloud")
    .upsert({
      user_id: userId,
      seq: Math.max(0, Math.floor(seq)),
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id" });
  if (error) throw error;
}

export async function reserveCloudReceiptNumber(userId: string): Promise<string> {
  const [receiptNumber] = await reserveCloudReceiptNumbers(userId, 1);
  if (!receiptNumber) throw new Error("Supabase no devolvio numero de recibo.");
  return receiptNumber;
}

async function reserveCloudReceiptNumbersFromSequence(userId: string, count: number): Promise<string[]> {
  const safeCount = Math.max(1, Math.min(500, Math.floor(count)));
  const currentSeq = await loadReceiptSequenceForReservation(userId);
  const firstSeq = currentSeq + 1;
  const lastSeq = currentSeq + safeCount;
  await saveReceiptSequence(userId, lastSeq);
  const receipts: string[] = [];
  for (let seq = firstSeq; seq <= lastSeq; seq += 1) {
    receipts.push(formatReceiptSequence(seq));
  }
  return receipts;
}

export async function reserveCloudReceiptNumbers(userId: string, count: number): Promise<string[]> {
  const safeCount = Math.max(1, Math.min(500, Math.floor(count)));
  try {
    return await reserveCloudReceiptNumbersFromSequence(userId, safeCount);
  } catch (sequenceError) {
    console.warn("No se pudo reservar recibo desde secuencia rapida; usando RPC legacy.", sequenceError);
  }

  const client = getCloudClient();
  const { data, error } = await withCloudRetry(() =>
    client.rpc("next_receipt_numbers", {
      p_owner_user_id: userId,
      p_count: safeCount
    })
  );
  if (error) {
    if (!isMissingRpcFunctionError(error)) throw error;
    const receipts: string[] = [];
    let minimumSeq = (await loadCloudMaxReceiptSequence(userId)) + 1;
    for (let index = 0; index < safeCount; index += 1) {
      const receipt = await reserveLegacyCloudReceiptNumber(userId, minimumSeq);
      receipts.push(receipt);
      minimumSeq = (parseReceiptSequence(receipt) ?? minimumSeq) + 1;
    }
    return receipts;
  }
  if (!Array.isArray(data)) {
    throw new Error("Supabase no devolvio numeros de recibo.");
  }
  const receipts = data
    .map((value) => String(value ?? "").trim().toUpperCase())
    .filter((value) => value.length > 0);
  if (receipts.length !== safeCount) {
    throw new Error("Supabase devolvio una cantidad incorrecta de recibos.");
  }
  // La RPC reserva bajo advisory lock y ya contrasta contra payments_cloud.
  // Volver a recorrer todo el historial desde el navegador es redundante y,
  // para operadores con permisos limitados, puede dejar el formulario esperando.
  return receipts;
}

export async function saveCloudPayments(userId: string, payments: Payment[]): Promise<void> {
  const client = getCloudClient();
  const rows = payments.map((item) => ({
    user_id: userId,
    id: item.id,
    data: item
  }));

  if (rows.length > 0) {
    const { error } = await client
      .from("payments_cloud")
      .upsert(rows, { onConflict: "user_id,id" });

    if (error) throw error;
  }
}

type PaymentDeltaGroup = {
  clientId: string;
  previousClient: Client;
  nextClient: Client;
  payments: Payment[];
};

function getNumericPaymentTime(payment: Payment): number {
  const value = new Date(payment.createdAt).getTime();
  return Number.isFinite(value) ? value : 0;
}

function buildPaymentDeltaGroups(
  previousClients: Client[],
  nextClients: Client[],
  previousPayments: Payment[],
  nextPayments: Payment[]
): PaymentDeltaGroup[] {
  const previousPaymentIds = new Set(previousPayments.map((payment) => payment.id));
  const newPayments = nextPayments
    .filter((payment) => !previousPaymentIds.has(payment.id))
    .sort((left, right) => getNumericPaymentTime(left) - getNumericPaymentTime(right));
  if (newPayments.length === 0) return [];

  const previousClientsById = new Map(previousClients.map((client) => [client.id, client]));
  const nextClientsById = new Map(nextClients.map((client) => [client.id, client]));
  const groupsByClient = new Map<string, PaymentDeltaGroup>();

  for (const payment of newPayments) {
    const previousClient = previousClientsById.get(payment.clientId);
    const nextClient = nextClientsById.get(payment.clientId);
    if (!previousClient || !nextClient) {
      throw new Error("No se pudo preparar delta de pago: cliente no encontrado.");
    }

    const existingGroup = groupsByClient.get(payment.clientId);
    if (existingGroup) {
      existingGroup.payments.push(payment);
    } else {
      groupsByClient.set(payment.clientId, {
        clientId: payment.clientId,
        previousClient,
        nextClient,
        payments: [payment]
      });
    }
  }

  return [...groupsByClient.values()];
}

export async function registerCloudPaymentDeltas(
  userId: string,
  previousClients: Client[],
  nextClients: Client[],
  previousPayments: Payment[],
  nextPayments: Payment[]
): Promise<void> {
  const client = getCloudClient();
  const groups = buildPaymentDeltaGroups(previousClients, nextClients, previousPayments, nextPayments);
  if (groups.length === 0) return;

  if (groups.some(group => group.nextClient.frequency === "daily")) await refreshCloudDailyRouteMinimums(userId);

  const rpcGroups = groups.map((group) => ({
    clientId: group.clientId,
    expectedBalanceBefore: group.payments[0]?.balanceBefore ?? group.previousClient.balance,
    nextClient: group.nextClient,
    payments: group.payments
  }));

  try {
    await withCloudRetry(async () => {
      const { error } = await client.rpc("register_client_payment_delta_groups", {
        p_owner_user_id: userId,
        p_groups: rpcGroups
      });
      if (error) throw error;
    });
    return;
  } catch (error) {
    // Compatibilidad durante el despliegue: si la migración aún no está disponible,
    // conserva el camino anterior hasta que PostgREST actualice su esquema.
    if (!isMissingRpcFunctionError(error)) throw error;
  }

  for (const group of groups) {
    const firstPayment = group.payments[0];
    const expectedBalanceBefore = firstPayment?.balanceBefore ?? group.previousClient.balance;
    await withCloudRetry(async () => {
      const { error } = await client.rpc("register_client_payment_deltas", {
        p_owner_user_id: userId,
        p_client_id: group.clientId,
        p_expected_balance_before: expectedBalanceBefore,
        p_next_client: group.nextClient,
        p_payments: group.payments
      });
      // Supabase resuelve la promesa aun cuando PostgREST devuelve un error.
      // Lanzarlo dentro del callback permite que withCloudRetry reintente 57014
      // usando los mismos ids; la RPC es idempotente y no aplica el saldo dos veces.
      if (error) throw error;
    });
  }
}

export async function registerCloudPaymentWithReceipt(
  userId: string,
  nextClient: Client,
  payment: Payment
): Promise<{ client: Client; payment: Payment }> {
  if (nextClient.frequency === "daily") await refreshCloudDailyRouteMinimums(userId, payment.clientId);
  const { data } = await withCloudRetry(async () => {
    const result = await getCloudClient().rpc("register_client_payment_with_receipt", {
      p_owner_user_id: userId,
      p_client_id: payment.clientId,
      p_expected_balance_before: payment.balanceBefore,
      p_next_client: nextClient,
      p_payment: payment
    });
    if (result.error) throw result.error;
    return result;
  });
  const payload = data as { client?: unknown; payment?: unknown } | null;
  if (!payload?.client || !payload.payment) {
    throw new Error("Supabase no devolvio el pago guardado con su recibo.");
  }
  return {
    client: payload.client as Client,
    payment: payload.payment as Payment
  };
}

export async function registerCloudPaymentGroupsWithReceipts(
  userId: string,
  previousClients: Client[],
  nextClients: Client[],
  previousPayments: Payment[],
  nextPayments: Payment[]
): Promise<{ clients: Client[]; payments: Payment[] }> {
  const groups = buildPaymentDeltaGroups(previousClients, nextClients, previousPayments, nextPayments);
  if (groups.length === 0) return { clients: [], payments: [] };

  if (groups.some(group => group.nextClient.frequency === "daily")) await refreshCloudDailyRouteMinimums(userId);

  const rpcGroups = groups.map((group) => ({
    clientId: group.clientId,
    expectedBalanceBefore: group.payments[0]?.balanceBefore ?? group.previousClient.balance,
    nextClient: group.nextClient,
    payments: group.payments
  }));
  const { data } = await withCloudRetry(async () => {
    const result = await getCloudClient().rpc("register_client_payment_groups_with_receipts", {
      p_owner_user_id: userId,
      p_groups: rpcGroups
    });
    if (result.error) throw result.error;
    return result;
  });

  const payload = data as { groups?: Array<{ client?: unknown; payments?: unknown }> } | null;
  if (!Array.isArray(payload?.groups) || payload.groups.length !== groups.length) {
    throw new Error("Supabase no devolvio todos los pagos guardados con sus recibos.");
  }

  const savedClients: Client[] = [];
  const savedPayments: Payment[] = [];
  for (const savedGroup of payload.groups) {
    if (!savedGroup?.client || !Array.isArray(savedGroup.payments)) {
      throw new Error("Supabase devolvio un grupo de pagos incompleto.");
    }
    savedClients.push(savedGroup.client as Client);
    savedPayments.push(...(savedGroup.payments as Payment[]));
  }
  return { clients: savedClients, payments: savedPayments };
}

export async function deleteCloudPayment(userId: string, paymentId: string): Promise<void> {
  const client = getCloudClient();
  const { error } = await client
    .from("payments_cloud")
    .delete()
    .eq("user_id", userId)
    .eq("id", paymentId);
  if (error) throw error;
}

export type AtomicPaymentDeletionResult = {
  clients: Client[];
  deletedPaymentIds: string[];
  idempotent: boolean;
};

export async function deleteCloudPaymentsAtomic(
  userId: string,
  previousClients: Client[],
  nextClients: Client[],
  previousPayments: Payment[],
  paymentIds: string[]
): Promise<AtomicPaymentDeletionResult> {
  if (paymentIds.length === 0) return { clients: [], deletedPaymentIds: [], idempotent: true };

  const previousClientsById = new Map(previousClients.map((item) => [item.id, item]));
  const nextClientsById = new Map(nextClients.map((item) => [item.id, item]));
  const paymentsById = new Map(previousPayments.map((item) => [item.id, item]));
  const groupsByClientId = new Map<string, {
    clientId: string;
    previousClient: Client;
    nextClient: Client;
    paymentIds: string[];
  }>();

  for (const paymentId of [...new Set(paymentIds)]) {
    const payment = paymentsById.get(paymentId);
    if (!payment) throw new Error(`No se encontro el pago ${paymentId} antes de eliminarlo.`);
    const previousClient = previousClientsById.get(payment.clientId);
    const nextClient = nextClientsById.get(payment.clientId);
    if (!previousClient || !nextClient) {
      throw new Error(`No se encontro el cliente ${payment.clientId} antes de eliminar el pago.`);
    }
    const existingGroup = groupsByClientId.get(payment.clientId);
    if (existingGroup) {
      existingGroup.paymentIds.push(paymentId);
    } else {
      groupsByClientId.set(payment.clientId, {
        clientId: payment.clientId,
        previousClient,
        nextClient,
        paymentIds: [paymentId]
      });
    }
  }

  const { data } = await withCloudRetry(async () => {
    const result = await getCloudClient().rpc("delete_client_payments_atomic", {
      p_owner_user_id: userId,
      p_changes: [...groupsByClientId.values()]
    });
    if (result.error) throw result.error;
    return result;
  }, 3, { retryStatementTimeout: false });
  const payload = data as { clients?: unknown; deletedPaymentIds?: unknown; idempotent?: unknown } | null;
  if (!Array.isArray(payload?.clients) || !Array.isArray(payload.deletedPaymentIds)) {
    throw new Error("Supabase no devolvio el resultado completo de la eliminacion de pagos.");
  }
  return {
    clients: payload.clients as Client[],
    deletedPaymentIds: payload.deletedPaymentIds.filter((item): item is string => typeof item === "string"),
    idempotent: payload.idempotent === true
  };
}

export async function deleteCloudPayments(userId: string, paymentIds: string[]): Promise<void> {
  if (paymentIds.length === 0) return;
  const client = getCloudClient();
  const { error } = await client
    .from("payments_cloud")
    .delete()
    .eq("user_id", userId)
    .in("id", paymentIds);
  if (error) throw error;
}

export async function syncCloudPaymentsDelta(
  userId: string,
  previousPayments: Payment[],
  nextPayments: Payment[]
): Promise<void> {
  const client = getCloudClient();
  const prevById = new Map(previousPayments.map((item) => [item.id, item]));
  const upsertRows = nextPayments
    .filter((item) => {
      const prev = prevById.get(item.id);
      return hasRowChanged(prev, item);
    })
    .map((item) => ({
      user_id: userId,
      id: item.id,
      data: item
    }));

  if (upsertRows.length > 0) {
    const { error } = await withCloudRetry(() =>
      client
        .from("payments_cloud")
        .upsert(upsertRows, { onConflict: "user_id,id" })
    );
    if (error) throw error;
  }
}
