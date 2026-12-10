import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCloudNotifiedPayments, saveCloudNotifiedPayment } from "../../cloud/operationsCloudData";
import { writeLocalStorageFromCloud } from "../../cloudMirror";
import { formatCurrency } from "../../format";
import { supabase } from "../../lib/supabase";
import type { Client } from "../../types";
import { NOTIFIED_PAYMENTS_KEY } from "./paymentConstants";
import { loadNotifiedPayments, parseNotifiedPayments, saveNotifiedPayments } from "./paymentStorage";
import type {
  NotifiedPayment,
  NotifiedPaymentForm,
  NotifiedSortField,
  SortDirection
} from "./paymentTypes";
import { roundMoney } from "./paymentRules";

const EMPTY_FORM: NotifiedPaymentForm = { unitId: "", amount: "" };

function getErrorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message) return cause.message;
  if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string" && cause.message) {
    return cause.message;
  }
  return fallback;
}

type RouteLink = {
  routeReportId: string;
  routeAssignment?: string;
};

type PendingRoutePayment = {
  clientId: string;
  amount: number;
  routeAssignment?: string;
};

type Options = {
  dataOwnerUserId?: string | null;
  createRouteReview?: (clientId: string, amount: number) => Promise<RouteLink | null>;
  cancelRouteReview?: (reportId: string) => Promise<void>;
  deleteCloudNotice?: (noticeId: string) => Promise<void>;
  pendingRoutePayments?: PendingRoutePayment[];
};

function buildAdditionalPaymentConfirmation(unitId: string, amount: number, pending: PendingRoutePayment[]): string {
  const pendingTotal = roundMoney(pending.reduce((sum, payment) => sum + payment.amount, 0));
  const route = pending.find((payment) => payment.routeAssignment?.trim())?.routeAssignment?.trim();
  const existing = pending.length === 1
    ? `un pago notificado pendiente de ${formatCurrency(pendingTotal)}`
    : `${pending.length} pagos notificados pendientes por ${formatCurrency(pendingTotal)}`;
  return `${unitId} ya tiene ${existing}${route ? ` en la ruta ${route}` : ""}. ¿Agregar otro pago de ${formatCurrency(amount)}?`;
}

export default function useNotifiedPayments(clients: Client[], activeClients: Client[], options: Options = {}) {
  const [notifiedForm, setNotifiedForm] = useState<NotifiedPaymentForm>(EMPTY_FORM);
  const [notifiedPayments, setNotifiedPayments] = useState<NotifiedPayment[]>(() => loadNotifiedPayments());
  const [editingNotifiedId, setEditingNotifiedId] = useState<string | null>(null);
  const [editingNotifiedForm, setEditingNotifiedForm] = useState<NotifiedPaymentForm>(EMPTY_FORM);
  const [notifiedSortField, setNotifiedSortField] = useState<NotifiedSortField>("createdAt");
  const [notifiedSortDirection, setNotifiedSortDirection] = useState<SortDirection>("desc");
  const [notifiedUntilNoonOnly, setNotifiedUntilNoonOnly] = useState(false);
  const [notifiedErrors, setNotifiedErrors] = useState<string[]>([]);
  const [notifiedSavingId, setNotifiedSavingId] = useState<string | null>(null);
  const deletingNotified = useRef(false);
  const mutationVersion = useRef(0);
  const mutationInFlight = useRef(false);
  const refreshFromCloud = useRef<(() => Promise<void>) | null>(null);
  const currentRows = useRef(notifiedPayments);
  currentRows.current = notifiedPayments;

  const cacheRows = useCallback((rows: NotifiedPayment[]): Promise<void> => (
    options.dataOwnerUserId
      ? writeLocalStorageFromCloud(NOTIFIED_PAYMENTS_KEY, JSON.stringify(rows))
      : saveNotifiedPayments(rows)
  ), [options.dataOwnerUserId]);

  useEffect(() => {
    const ownerUserId = options.dataOwnerUserId;
    if (!ownerUserId || !supabase) return;

    let active = true;
    let reloadSequence = 0;
    let inFlight: Promise<void> | null = null;
    let reloadAfterCurrent = false;

    const reloadFromCloud = (changed = false): Promise<void> => {
      if (mutationInFlight.current || !active) return Promise.resolve();
      if (inFlight) {
        reloadAfterCurrent ||= changed;
        return inFlight;
      }
      const requestSequence = ++reloadSequence;
      const requestVersion = mutationVersion.current;
      inFlight = (async () => {
        try {
          const rows = parseNotifiedPayments(await loadCloudNotifiedPayments(ownerUserId));
          if (!active || requestSequence !== reloadSequence || requestVersion !== mutationVersion.current) return;
          await writeLocalStorageFromCloud(NOTIFIED_PAYMENTS_KEY, JSON.stringify(rows));
          if (!active || requestSequence !== reloadSequence || requestVersion !== mutationVersion.current) return;
          currentRows.current = rows;
          setNotifiedPayments(rows);
        } catch (cause) {
          if (!active || requestSequence !== reloadSequence) return;
          console.warn("No se pudieron actualizar los pagos notificados desde la nube.", cause);
        }
      })().finally(() => {
        inFlight = null;
        if (reloadAfterCurrent && active) {
          reloadAfterCurrent = false;
          void reloadFromCloud();
        }
      });
      return inFlight;
    };
    refreshFromCloud.current = () => reloadFromCloud(true);

    const reloadWhenVisible = (): void => {
      if (!document.hidden) void reloadFromCloud();
    };

    void Promise.resolve().then(() => { if (active) return reloadFromCloud(); });

    const channel = supabase
      .channel(`payments-notified-live-${ownerUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notified_payments_cloud", filter: `user_id=eq.${ownerUserId}` },
        (payload) => {
          const eventType = payload.eventType;
          const rawRow = (eventType === "DELETE" ? payload.old : payload.new) as { id?: unknown; data?: unknown } | null;
          const rowId = typeof rawRow?.id === "string" ? rawRow.id : "";
          if (!rowId) return;
          mutationVersion.current += 1;
          if (eventType === "DELETE") {
            setNotifiedPayments((current) => current.filter((row) => row.id !== rowId));
            void reloadFromCloud(true);
            return;
          }
          const parsed = parseNotifiedPayments([rawRow?.data])[0];
          if (!parsed) return;
          setNotifiedPayments((current) => [...current.filter((row) => row.id !== rowId), parsed]);
          void reloadFromCloud(true);
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void reloadFromCloud();
      });

    window.addEventListener("focus", reloadWhenVisible);
    window.addEventListener("online", reloadWhenVisible);
    document.addEventListener("visibilitychange", reloadWhenVisible);

    return () => {
      active = false;
      refreshFromCloud.current = null;
      window.removeEventListener("focus", reloadWhenVisible);
      window.removeEventListener("online", reloadWhenVisible);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      void supabase?.removeChannel(channel);
    };
  }, [options.dataOwnerUserId]);

  const notifiedRows = useMemo(() => {
    const getClient = (clientId: string): Client | null => clients.find((client) => client.id === clientId) ?? null;
    const direction = notifiedSortDirection === "asc" ? 1 : -1;
    return [...notifiedPayments].sort((left, right) => {
      if (notifiedSortField === "amount") {
        const comparison = (left.amount - right.amount) * direction;
        if (comparison !== 0) return comparison;
      } else if (notifiedSortField === "unit") {
        const leftUnit = (getClient(left.clientId)?.unitId ?? "").toLowerCase();
        const rightUnit = (getClient(right.clientId)?.unitId ?? "").toLowerCase();
        const comparison = leftUnit.localeCompare(rightUnit) * direction;
        if (comparison !== 0) return comparison;
      } else if (notifiedSortField === "client") {
        const leftName = (getClient(left.clientId)?.name ?? "").toLowerCase();
        const rightName = (getClient(right.clientId)?.name ?? "").toLowerCase();
        const comparison = leftName.localeCompare(rightName) * direction;
        if (comparison !== 0) return comparison;
      } else {
        const comparison = left.createdAt.localeCompare(right.createdAt) * direction;
        if (comparison !== 0) return comparison;
      }
      return right.createdAt.localeCompare(left.createdAt);
    });
  }, [clients, notifiedPayments, notifiedSortDirection, notifiedSortField]);

  const notifiedRowsFiltered = useMemo(() => {
    if (!notifiedUntilNoonOnly) return notifiedRows;
    return notifiedRows.filter((row) => {
      const createdAt = new Date(row.createdAt);
      if (Number.isNaN(createdAt.getTime())) return false;
      return createdAt.getHours() < 12 || (
        createdAt.getHours() === 12 && createdAt.getMinutes() === 0 && createdAt.getSeconds() === 0
      );
    });
  }, [notifiedRows, notifiedUntilNoonOnly]);

  const notifiedClientMatch = useMemo(() => {
    const unit = notifiedForm.unitId.trim().toLowerCase();
    if (!unit) return undefined;
    return activeClients.find((client) => (client.activeProvisionalRental?.unitId ?? client.unitId).trim().toLowerCase() === unit);
  }, [activeClients, notifiedForm.unitId]);

  const editingNotifiedClientMatch = useMemo(() => {
    const unit = editingNotifiedForm.unitId.trim().toLowerCase();
    if (!unit) return undefined;
    return activeClients.find((client) => (client.activeProvisionalRental?.unitId ?? client.unitId).trim().toLowerCase() === unit);
  }, [activeClients, editingNotifiedForm.unitId]);

  const replaceNotifiedPayments = useCallback((rows: NotifiedPayment[]): void => {
    mutationVersion.current += 1;
    currentRows.current = rows;
    setNotifiedPayments(rows);
    void cacheRows(rows).catch((cause) => {
      setNotifiedErrors([getErrorMessage(cause, "No se pudo actualizar la copia local de pagos notificados.")]);
    });
  }, [cacheRows]);

  function validate(form: NotifiedPaymentForm, client: Client | null | undefined): string[] {
    const errors: string[] = [];
    const unit = form.unitId.trim();
    if (!unit) errors.push("Debes indicar la unidad del pago notificado.");
    if (unit && !client) errors.push(`No existe un cliente activo con la unidad "${unit}".`);
    const amount = Number.parseFloat(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) errors.push("El monto notificado debe ser mayor a 0.");
    return errors;
  }

  async function handleAddNotifiedPayment(): Promise<void> {
    if (mutationInFlight.current || notifiedSavingId) return;
    const errors = validate(notifiedForm, notifiedClientMatch);
    if (errors.length > 0) {
      setNotifiedErrors(errors);
      return;
    }
    setNotifiedErrors([]);
    if (!notifiedClientMatch) return;
    const amount = roundMoney(Number.parseFloat(notifiedForm.amount));
    const pendingRoutePayments = options.pendingRoutePayments?.filter((payment) => payment.clientId === notifiedClientMatch.id) ?? [];
    if (pendingRoutePayments.length > 0) {
      const unitId = notifiedClientMatch.activeProvisionalRental?.unitId ?? notifiedClientMatch.unitId;
      if (!window.confirm(buildAdditionalPaymentConfirmation(unitId, amount, pendingRoutePayments))) return;
    }
    setNotifiedSavingId("new");
    mutationInFlight.current = true;
    mutationVersion.current += 1;
    try {
      const routeLink = await options.createRouteReview?.(notifiedClientMatch.id, amount) ?? null;
      // A linked route report is already durable and appears through the shared
      // route list. Do not create a second, temporary local notice for it.
      if (routeLink) {
        setNotifiedForm(EMPTY_FORM);
        return;
      }
      const notice: NotifiedPayment = {
        id: crypto.randomUUID(),
        clientId: notifiedClientMatch.id,
        amount,
        createdAt: new Date().toISOString(),
        paymentMethod: "bank"
      };
      if (options.dataOwnerUserId) await saveCloudNotifiedPayment(options.dataOwnerUserId, notice);
      const next = [...currentRows.current.filter((row) => row.id !== notice.id), notice];
      await cacheRows(next);
      currentRows.current = next;
      setNotifiedPayments(next);
      setNotifiedForm(EMPTY_FORM);
    } catch (cause) {
      console.error("No se pudo guardar el pago notificado.", cause);
      setNotifiedErrors([getErrorMessage(cause, "No se pudo guardar el pago notificado.")]);
    } finally {
      mutationInFlight.current = false;
      mutationVersion.current += 1;
      setNotifiedSavingId(null);
      void refreshFromCloud.current?.();
    }
  }

  async function handleDeleteNotifiedPayment(row: NotifiedPayment): Promise<void> {
    await handleDeleteNotifiedPayments([row]);
  }

  async function handleDeleteNotifiedPayments(rows: NotifiedPayment[]): Promise<void> {
    if (deletingNotified.current || mutationInFlight.current || notifiedSavingId || rows.length === 0) return;
    deletingNotified.current = true;
    mutationInFlight.current = true;
    mutationVersion.current += 1;
    setNotifiedSavingId(rows.length === 1 ? rows[0].id : "bulk-delete");
    setNotifiedErrors([]);
    const errors: string[] = [];
    const deletedReportIds = new Set<string>();
    try {
      for (const row of rows) {
        try {
          if (row.routeBankConfirmedAt) throw new Error("El pago ya está confirmado en banco.");
          if (row.routeReportId && options.cancelRouteReview) {
            if (!deletedReportIds.has(row.routeReportId)) {
              await options.cancelRouteReview(row.routeReportId);
              deletedReportIds.add(row.routeReportId);
            }
          } else {
            await options.deleteCloudNotice?.(row.id);
          }
          const remaining = currentRows.current.filter((notice) => notice.id !== row.id
            && (!row.routeReportId || notice.routeReportId !== row.routeReportId));
          await cacheRows(remaining);
          currentRows.current = remaining;
          setNotifiedPayments(remaining);
          if (editingNotifiedId === row.id) handleCancelEditNotified();
        } catch (cause) {
          console.error("No se pudo eliminar el pago notificado.", cause);
          const unit = clients.find((client) => client.id === row.clientId)?.unitId ?? row.clientId;
          errors.push(`${unit}: ${getErrorMessage(cause, "No se pudo eliminar el pago notificado.")}`);
        }
      }
      setNotifiedErrors(errors);
    } finally {
      deletingNotified.current = false;
      mutationInFlight.current = false;
      mutationVersion.current += 1;
      setNotifiedSavingId(null);
      void refreshFromCloud.current?.();
    }
  }

  function handleStartEditNotified(row: NotifiedPayment): void {
    if (row.routeReportId) return;
    const client = clients.find((candidate) => candidate.id === row.clientId);
    setEditingNotifiedId(row.id);
    setEditingNotifiedForm({ unitId: client?.activeProvisionalRental?.unitId ?? client?.unitId ?? "", amount: String(row.amount) });
    setNotifiedErrors([]);
  }

  function handleCancelEditNotified(): void {
    setEditingNotifiedId(null);
    setEditingNotifiedForm(EMPTY_FORM);
  }

  async function handleSaveEditNotified(row: NotifiedPayment): Promise<void> {
    if (mutationInFlight.current || notifiedSavingId) return;
    const errors = validate(editingNotifiedForm, editingNotifiedClientMatch);
    if (errors.length > 0) {
      setNotifiedErrors(errors);
      return;
    }
    if (!editingNotifiedClientMatch) return;
    mutationInFlight.current = true;
    mutationVersion.current += 1;
    setNotifiedSavingId(row.id);
    setNotifiedErrors([]);
    try {
      const updated: NotifiedPayment = { ...row, clientId: editingNotifiedClientMatch.id,
        amount: roundMoney(Number.parseFloat(editingNotifiedForm.amount)) };
      if (options.dataOwnerUserId) await saveCloudNotifiedPayment(options.dataOwnerUserId, updated);
      const next = currentRows.current.map((current) => current.id === row.id ? updated : current);
      await cacheRows(next);
      currentRows.current = next;
      setNotifiedPayments(next);
      handleCancelEditNotified();
    } catch (cause) {
      setNotifiedErrors([getErrorMessage(cause, "No se pudo guardar el pago notificado.")]);
    } finally {
      mutationInFlight.current = false;
      mutationVersion.current += 1;
      setNotifiedSavingId(null);
      void refreshFromCloud.current?.();
    }
  }

  function handleSortNotified(field: NotifiedSortField): void {
    if (notifiedSortField === field) {
      setNotifiedSortDirection((current) => current === "desc" ? "asc" : "desc");
      return;
    }
    setNotifiedSortField(field);
    setNotifiedSortDirection("desc");
  }

  return {
    notifiedForm,
    setNotifiedForm,
    notifiedPayments,
    replaceNotifiedPayments,
    editingNotifiedId,
    editingNotifiedForm,
    setEditingNotifiedForm,
    notifiedSortField,
    notifiedSortDirection,
    notifiedUntilNoonOnly,
    setNotifiedUntilNoonOnly,
    notifiedErrors,
    notifiedSavingId,
    notifiedRowsFiltered,
    notifiedClientMatch,
    editingNotifiedClientMatch,
    handleAddNotifiedPayment,
    handleDeleteNotifiedPayment,
    handleDeleteNotifiedPayments,
    handleStartEditNotified,
    handleCancelEditNotified,
    handleSaveEditNotified,
    handleSortNotified
  };
}
