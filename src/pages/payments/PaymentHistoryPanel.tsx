import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getBusinessDateKey, parseDateKey, toDateKey } from "../../billing";
import {
  loadCloudDailyPaymentAttention,
  setCloudDailyPaymentAttention,
  subscribeCloudDailyPaymentAttention
} from "../../cloudData";
import {
  prepareHistoryPaymentReceiptDelivery,
  type HistoryReceiptDeliveryMethod
} from "../../components/PaymentReceipt";
import { formatCurrency, formatDate } from "../../format";
import type { Client, Payment } from "../../types";
import { EMPTY_HISTORY_COLUMN_FILTERS } from "./paymentConstants";
import { compareReceiptSequence, isBankPaymentWithoutCentsOnDate, PAYMENT_HISTORY_LIMIT } from "./paymentHistory";
import { useCloudPaymentHistory } from "./useCloudPaymentHistory";
import { loadCloudHistoryPayment } from "../../cloud/paymentHistoryCloudData";
import { getInstallmentsTotalInPayment } from "./paymentRules";
import type {
  HistoryColumnFilters,
  HistoryCopyFeedback,
  HistoryDeliveryFilter,
  HistorySortField,
  SortDirection
} from "./paymentTypes";

const VALID_HISTORY_GROUPS = new Set(["A", "B", "C", "D", "T"]);
const HISTORY_SHARE_INTENT_KEY = "rentautos.payment-history-share-intent.v1";
const HISTORY_SHARE_INTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type HistoryShareIntent = {
  paymentId: string;
  receiptNumber: string;
  createdAt: number;
};

function readHistoryShareIntent(): HistoryShareIntent | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(HISTORY_SHARE_INTENT_KEY) ?? "null") as Partial<HistoryShareIntent> | null;
    if (!value || typeof value.paymentId !== "string" || typeof value.receiptNumber !== "string" || typeof value.createdAt !== "number") {
      return null;
    }
    if (Date.now() - value.createdAt > HISTORY_SHARE_INTENT_MAX_AGE_MS) {
      window.localStorage.removeItem(HISTORY_SHARE_INTENT_KEY);
      return null;
    }
    return value as HistoryShareIntent;
  } catch {
    return null;
  }
}

function writeHistoryShareIntent(payment: Payment): void {
  try {
    window.localStorage.setItem(HISTORY_SHARE_INTENT_KEY, JSON.stringify({
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      createdAt: Date.now()
    } satisfies HistoryShareIntent));
  } catch {
    // El guardado normal al volver sigue disponible si el almacenamiento local está bloqueado.
  }
}

function clearHistoryShareIntent(paymentId: string): void {
  const intent = readHistoryShareIntent();
  if (!intent || intent.paymentId !== paymentId) return;
  try {
    window.localStorage.removeItem(HISTORY_SHARE_INTENT_KEY);
  } catch {
    // No bloquea el estado principal del recibo.
  }
}

export type HistoryFocusRequest = {
  clientId: string;
  token: number;
};

type Props = {
  historySectionRef: RefObject<HTMLElement>;
  isHistoryOpen: boolean;
  activeClients: Client[];
  payments: Payment[];
  dataOwnerUserId?: string | null;
  operationalDateKey: string;
  onPaymentsChange: (next: Payment[]) => void | Promise<void>;
  isPaymentHistoryLoaded: boolean;
  onRefreshPayments?: () => Promise<void>;
  isDateClosed: (dateKey: string) => boolean;
  getGroupCode: (unitId: string) => string;
  focusRequest: HistoryFocusRequest | null;
  onPreviewPayment: (payment: Payment, accountClient?: Client) => void;
  onDeletePayment?: (payment: Payment) => void;
  onDeletePayments?: (payments: Payment[]) => void;
  readOnly?: boolean;
};

function getTodayDateKey(): string {
  return getBusinessDateKey();
}

function getValidHistoryGroupCode(unitId: string, getGroupCode: (unitId: string) => string): string {
  const group = getGroupCode(unitId).trim().toUpperCase();
  return VALID_HISTORY_GROUPS.has(group) ? group : "";
}

export default function PaymentHistoryPanel({
  historySectionRef,
  isHistoryOpen,
  activeClients,
  payments,
  dataOwnerUserId,
  operationalDateKey,
  onPaymentsChange,
  isPaymentHistoryLoaded,
  onRefreshPayments,
  isDateClosed,
  getGroupCode,
  focusRequest,
  onPreviewPayment,
  onDeletePayment,
  onDeletePayments,
  readOnly = false
}: Props) {
  const [historyClientId, setHistoryClientId] = useState<string>("all");
  const [historyMobileClientQuery, setHistoryMobileClientQuery] = useState("");
  const [historyGroupFilter, setHistoryGroupFilter] = useState<string>("all");
  const [historyDeliveryFilter, setHistoryDeliveryFilter] = useState<HistoryDeliveryFilter>("all");
  const [historyDateFrom, setHistoryDateFrom] = useState<string>("");
  const [historyDateTo, setHistoryDateTo] = useState<string>("");
  const [historyColumnFilters, setHistoryColumnFilters] = useState<HistoryColumnFilters>({ ...EMPTY_HISTORY_COLUMN_FILTERS });
  const [historySortField, setHistorySortField] = useState<HistorySortField>("date");
  const [historySortDirection, setHistorySortDirection] = useState<SortDirection>("desc");
  const [historyVisibleLimit, setHistoryVisibleLimit] = useState(PAYMENT_HISTORY_LIMIT);
  const [historyNoCentsTodayOnly, setHistoryNoCentsTodayOnly] = useState(false);
  const [historyAttentionView, setHistoryAttentionView] = useState<"pending" | "called">("pending");
  const [dailyAttentionPaymentIds, setDailyAttentionPaymentIds] = useState<Set<string>>(() => new Set());
  const [dailyAttentionSavingIds, setDailyAttentionSavingIds] = useState<Set<string>>(() => new Set());
  const [isDailyAttentionLoading, setIsDailyAttentionLoading] = useState(false);
  const [dailyAttentionError, setDailyAttentionError] = useState("");
  const [historySelectedPaymentIds, setHistorySelectedPaymentIds] = useState<string[]>([]);
  const [historyCopiedPaymentIds, setHistoryCopiedPaymentIds] = useState<Set<string>>(() => new Set());
  const [historyCopyingPaymentId, setHistoryCopyingPaymentId] = useState<string | null>(null);
  const [historyDeliveryConfirmation, setHistoryDeliveryConfirmation] = useState<{
    paymentId: string;
    method: HistoryReceiptDeliveryMethod;
  } | null>(null);
  const [historyCopyFeedback, setHistoryCopyFeedback] = useState<HistoryCopyFeedback | null>(null);
  const [isHistoryRefreshing, setIsHistoryRefreshing] = useState(false);
  const [historyRefreshFeedback, setHistoryRefreshFeedback] = useState<{
    message: string;
    tone: "success" | "error";
  } | null>(null);
  const historyTopScrollRef = useRef<HTMLDivElement>(null);
  const historyTopInnerRef = useRef<HTMLDivElement>(null);
  const historyBottomScrollRef = useRef<HTMLDivElement>(null);
  const historyShareSavePromiseRef = useRef<Promise<void> | null>(null);
  const usesCloudHistory = Boolean(dataOwnerUserId);
  const historyRevision = useMemo(() => ({ payments, dailyAttentionPaymentIds }), [payments, dailyAttentionPaymentIds]);
  const cloudHistory = useCloudPaymentHistory(dataOwnerUserId, isHistoryOpen, operationalDateKey, {
    clientId: historyClientId, search: historyMobileClientQuery, group: historyGroupFilter,
    delivery: historyDeliveryFilter, dateFrom: historyDateFrom, dateTo: historyDateTo,
    columns: historyColumnFilters, sort: historySortField, direction: historySortDirection,
    noCents: historyNoCentsTodayOnly, attention: historyAttentionView
  }, historyRevision);
  const historyPayments = usesCloudHistory ? cloudHistory.payments : payments;
  const historyBusy = isHistoryRefreshing || (usesCloudHistory && cloudHistory.loading);
  const historySummaryLoading = usesCloudHistory && !cloudHistory.summary;

  useEffect(() => {
    if (!historyCopyFeedback || historyCopyFeedback.tone === "info") return;
    const timeoutId = window.setTimeout(() => setHistoryCopyFeedback(null), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [historyCopyFeedback]);

  useEffect(() => {
    if (!historyRefreshFeedback) return;
    const timeoutId = window.setTimeout(() => setHistoryRefreshFeedback(null), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [historyRefreshFeedback]);

  useEffect(() => {
    if (!focusRequest) return;
    setHistoryClientId(focusRequest.clientId);
    setHistoryMobileClientQuery("");
    setHistoryGroupFilter("all");
    setHistoryDeliveryFilter("all");
    setHistoryDateFrom("");
    setHistoryDateTo("");
    setHistoryNoCentsTodayOnly(false);
    setHistoryAttentionView("pending");
    setHistoryColumnFilters({ ...EMPTY_HISTORY_COLUMN_FILTERS });
    setHistorySortField("date");
    setHistorySortDirection("desc");
    setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
    setHistorySelectedPaymentIds([]);
  }, [focusRequest]);

  useEffect(() => {
    if (usesCloudHistory || !isHistoryOpen || isPaymentHistoryLoaded || !onRefreshPayments) return;
    void handleRefreshHistory();
  }, [usesCloudHistory, isHistoryOpen, isPaymentHistoryLoaded, onRefreshPayments]);

  useEffect(() => {
    if (!isHistoryOpen) return;
    let cancelled = false;
    setDailyAttentionError("");
    if (!dataOwnerUserId) {
      setDailyAttentionPaymentIds(new Set());
      setIsDailyAttentionLoading(false);
      return;
    }
    setIsDailyAttentionLoading(true);
    void loadCloudDailyPaymentAttention(dataOwnerUserId, operationalDateKey)
      .then((attention) => {
        if (!cancelled) setDailyAttentionPaymentIds(current => current.size === attention.paymentIds.length
          && attention.paymentIds.every(id => current.has(id)) ? current : new Set(attention.paymentIds));
      })
      .catch(() => {
        if (!cancelled) setDailyAttentionError("No se pudo cargar el seguimiento de llamados.");
      })
      .finally(() => {
        if (!cancelled) setIsDailyAttentionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataOwnerUserId, isHistoryOpen, operationalDateKey]);

  useEffect(() => {
    if (!isHistoryOpen || !dataOwnerUserId) return;
    return subscribeCloudDailyPaymentAttention(dataOwnerUserId, () => {
      void loadCloudDailyPaymentAttention(dataOwnerUserId, operationalDateKey)
        .then((attention) => setDailyAttentionPaymentIds(current => current.size === attention.paymentIds.length
          && attention.paymentIds.every(id => current.has(id)) ? current : new Set(attention.paymentIds)))
        .catch(() => setDailyAttentionError("No se pudo sincronizar el seguimiento de llamados."));
    });
  }, [dataOwnerUserId, isHistoryOpen, operationalDateKey]);

  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    const finishInterruptedShare = async () => {
      if (document.visibilityState === "hidden") return;
      const intent = readHistoryShareIntent();
      if (!intent) return;
      let payment = payments.find((row) => row.id === intent.paymentId) ?? historyPayments.find((row) => row.id === intent.paymentId);
      if (!payment && dataOwnerUserId) {
        try { payment = await loadCloudHistoryPayment(dataOwnerUserId, intent.paymentId) ?? undefined; }
        catch { return; }
      }
      if (!payment || cancelled) return;
      if (payment.receiptDeliveryStatus !== "pending") {
        clearHistoryShareIntent(payment.id);
        return;
      }
      setHistoryCopyingPaymentId(payment.id);
      void persistSharedHistoryReceipt(payment)
        .then(() => {
          setHistoryCopyFeedback({
            paymentId: payment.id,
            tone: "success",
            message: `${payment.receiptNumber} compartido y marcado como "Enviado".`
          });
        })
        .catch(() => {
          setHistoryCopyFeedback({
            paymentId: payment.id,
            tone: "error",
            message: `No se pudo guardar ${payment.receiptNumber} como enviado. Se intentará nuevamente al volver.`
          });
        })
        .finally(() => setHistoryCopyingPaymentId(null));
    };

    document.addEventListener("visibilitychange", finishInterruptedShare);
    window.addEventListener("pageshow", finishInterruptedShare);
    finishInterruptedShare();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", finishInterruptedShare);
      window.removeEventListener("pageshow", finishInterruptedShare);
    };
  }, [payments, historyPayments, dataOwnerUserId, readOnly]);

function handleSortHistory(field: HistorySortField): void {
  if (historySortField === field) {
    setHistorySortDirection((prev) => (prev === "desc" ? "asc" : "desc"));
    return;
  }
  setHistorySortField(field);
  setHistorySortDirection("desc");
}

function renderHistorySortIcon(field: HistorySortField): string {
  if (historySortField !== field) return "";
  return historySortDirection === "desc" ? "v" : "^";
}

function updateHistoryColumnFilter(field: keyof HistoryColumnFilters, value: string): void {
  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
  setHistoryColumnFilters((prev) => ({ ...prev, [field]: value }));
}

function clearHistoryColumnFilters(): void {
  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
  setHistoryColumnFilters({ ...EMPTY_HISTORY_COLUMN_FILTERS });
}

function clearHistoryFilters(): void {
  setHistoryClientId("all");
  setHistoryMobileClientQuery("");
  setHistoryGroupFilter("all");
  setHistoryDeliveryFilter("all");
  setHistoryDateFrom("");
  setHistoryDateTo("");
  setHistoryNoCentsTodayOnly(false);
  setHistoryAttentionView("pending");
  clearHistoryColumnFilters();
  setHistorySelectedPaymentIds([]);
}

function filterHistoryToday(): void {
  const today = getTodayDateKey();
  setHistoryDateFrom(today);
  setHistoryDateTo(today);
  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
}

const historyAvailableGroups = useMemo(() => {
  if (usesCloudHistory) return cloudHistory.summary?.groups ?? [...VALID_HISTORY_GROUPS];
  return [...new Set(
    payments
      .map((p) => getValidHistoryGroupCode(p.clientUnit, getGroupCode))
      .filter((group) => group.length > 0)
  )].sort((a, b) => a.localeCompare(b));
}, [payments, getGroupCode, usesCloudHistory, cloudHistory.summary]);

const historyDateRangeError = useMemo(() => {
  if (historyDateFrom && historyDateTo && historyDateFrom > historyDateTo) {
    return "La fecha desde no puede ser mayor que la fecha hasta.";
  }
  return "";
}, [historyDateFrom, historyDateTo]);

const hasHistoryColumnFilters = useMemo(
  () => Object.values(historyColumnFilters).some((value) => value.trim().length > 0),
  [historyColumnFilters]
);

const hasHistoryFilters = useMemo(
  () =>
    historyClientId !== "all" ||
    Boolean(historyMobileClientQuery.trim()) ||
    historyGroupFilter !== "all" ||
    historyDeliveryFilter !== "all" ||
    Boolean(historyDateFrom) ||
    Boolean(historyDateTo) ||
    historyNoCentsTodayOnly ||
    hasHistoryColumnFilters,
  [historyClientId, historyMobileClientQuery, historyGroupFilter, historyDeliveryFilter, historyDateFrom, historyDateTo, historyNoCentsTodayOnly, hasHistoryColumnFilters]
);

const todayNoCentsPayments = useMemo(
  () => payments.filter((payment) => isBankPaymentWithoutCentsOnDate(payment, operationalDateKey)),
  [operationalDateKey, payments]
);
const localTodayNoCentsAttendedCount = useMemo(
  () => todayNoCentsPayments.filter((payment) => dailyAttentionPaymentIds.has(payment.id)).length,
  [dailyAttentionPaymentIds, todayNoCentsPayments]
);
const todayNoCentsAttendedCount = usesCloudHistory ? (cloudHistory.summary?.noCentsCalled ?? 0) : localTodayNoCentsAttendedCount;
const todayNoCentsPendingCount = usesCloudHistory
  ? (cloudHistory.summary ? cloudHistory.summary.noCentsTotal - cloudHistory.summary.noCentsCalled : 0)
  : todayNoCentsPayments.length - todayNoCentsAttendedCount;

const historyDeliveryCounts = useMemo(() => {
  if (usesCloudHistory) return cloudHistory.summary ?? { pending: 0, sent: 0 };
  return payments.reduce(
    (counts, payment) => {
      const isSent = payment.receiptDeliveryStatus !== "pending" || historyCopiedPaymentIds.has(payment.id);
      if (isSent) counts.sent += 1;
      else counts.pending += 1;
      return counts;
    },
    { pending: 0, sent: 0 }
  );
}, [historyCopiedPaymentIds, payments, usesCloudHistory, cloudHistory.summary]);

const filteredHistoryRows = useMemo(() => {
  if (historyDateRangeError) return [];
  if (usesCloudHistory) return historyPayments;

  const byNoCents = historyNoCentsTodayOnly
    ? payments.filter((payment) => (
        isBankPaymentWithoutCentsOnDate(payment, operationalDateKey) &&
        (historyAttentionView === "called") === dailyAttentionPaymentIds.has(payment.id)
      ))
    : payments;
  const mobileClientQuery = historyMobileClientQuery.trim().toLocaleLowerCase("es");
  const byMobileClientQuery = mobileClientQuery
    ? byNoCents.filter((payment) => (
        payment.clientUnit.toLocaleLowerCase("es").includes(mobileClientQuery) ||
        payment.clientName.toLocaleLowerCase("es").includes(mobileClientQuery)
      ))
    : byNoCents;
  const byClient = historyClientId === "all"
    ? byMobileClientQuery
    : byMobileClientQuery.filter((p) => p.clientId === historyClientId);
  const byGroup = historyGroupFilter === "all"
    ? byClient
    : byClient.filter((p) => getValidHistoryGroupCode(p.clientUnit, getGroupCode) === historyGroupFilter);
  const byDeliveryStatus = byGroup.filter((p) => {
    if (historyDeliveryFilter === "all") return true;
    const status = p.receiptDeliveryStatus === "pending" ? "pending" : "sent";
    return status === historyDeliveryFilter;
  });
  const filteredByDate = byDeliveryStatus.filter((p) => {
    if (historyDateFrom && p.dateApplied < historyDateFrom) return false;
    if (historyDateTo && p.dateApplied > historyDateTo) return false;
    return true;
  });
  const normalize = (value: string): string => value.trim().toLowerCase();
  const includesFilter = (target: string, filterValue: string): boolean => {
    const query = normalize(filterValue);
    if (!query) return true;
    return normalize(target).includes(query);
  };
  const filtered = !hasHistoryColumnFilters ? filteredByDate : filteredByDate.filter((p) => {
    const installments = getInstallmentsTotalInPayment(p);
    const amountLabel = historyColumnFilters.amount.trim() ? `${p.amountReceived.toFixed(2)} ${formatCurrency(p.amountReceived)}` : "";
    const appliedLabel = historyColumnFilters.applied.trim() ? `${p.appliedToRent.toFixed(2)} ${formatCurrency(p.appliedToRent)}` : "";
    const savingsLabel = historyColumnFilters.savings.trim() ? `${p.centavosAhorro.toFixed(2)} ${formatCurrency(p.centavosAhorro)}` : "";
    const installmentsLabel = installments > 0 ? `-${installments}` : "-";
    return (
      includesFilter(p.receiptNumber, historyColumnFilters.receipt) &&
      includesFilter(p.dateApplied, historyColumnFilters.date) &&
      includesFilter(p.clientUnit, historyColumnFilters.unit) &&
      includesFilter(p.clientName, historyColumnFilters.client) &&
      includesFilter(amountLabel, historyColumnFilters.amount) &&
      includesFilter(appliedLabel, historyColumnFilters.applied) &&
      includesFilter(savingsLabel, historyColumnFilters.savings) &&
      includesFilter(installmentsLabel, historyColumnFilters.installments) &&
      includesFilter(p.paymentMethod, historyColumnFilters.method)
    );
  });
  const dir = historySortDirection === "asc" ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    let comparison = 0;
    if (historySortField === "receipt") comparison = compareReceiptSequence(a, b);
    if (historySortField === "date") {
      comparison = a.dateApplied.localeCompare(b.dateApplied);
      if (comparison !== 0) return comparison * dir;
      // En un mismo día se conserva la secuencia natural de recibos para que
      // saldo anterior -> saldo nuevo se lea en el orden en que se aplicó.
      return compareReceiptSequence(a, b);
    }
    if (historySortField === "unit") comparison = a.clientUnit.localeCompare(b.clientUnit);
    if (historySortField === "client") comparison = a.clientName.localeCompare(b.clientName);
    if (historySortField === "amount") comparison = a.amountReceived - b.amountReceived;
    if (historySortField === "applied") comparison = a.appliedToRent - b.appliedToRent;
    if (historySortField === "savings") comparison = a.centavosAhorro - b.centavosAhorro;
    if (historySortField === "installments") comparison = getInstallmentsTotalInPayment(a) - getInstallmentsTotalInPayment(b);
    if (historySortField === "method") comparison = a.paymentMethod.localeCompare(b.paymentMethod);
    if (comparison !== 0) return comparison * dir;
    return compareReceiptSequence(a, b);
  });
  return sorted;
}, [usesCloudHistory, historyPayments, hasHistoryColumnFilters, getGroupCode, payments, operationalDateKey, historyNoCentsTodayOnly, historyAttentionView, dailyAttentionPaymentIds, historyClientId, historyMobileClientQuery, historyGroupFilter, historyDeliveryFilter, historyDateFrom, historyDateTo, historySortDirection, historySortField, historyDateRangeError, historyColumnFilters]);

const historyRows = useMemo(
  () => usesCloudHistory ? filteredHistoryRows : filteredHistoryRows.slice(0, historyVisibleLimit),
  [usesCloudHistory, filteredHistoryRows, historyVisibleLimit]
);
const historyTotal = usesCloudHistory ? cloudHistory.total : filteredHistoryRows.length;
const hasMoreHistoryRows = historyRows.length < historyTotal;

useEffect(() => {
  if (!isHistoryOpen) return;
  const top = historyTopScrollRef.current;
  const bottom = historyBottomScrollRef.current;
  if (!top || !bottom) return;

  let syncing = false;
  const onTopScroll = () => {
    if (syncing) return;
    syncing = true;
    bottom.scrollLeft = top.scrollLeft;
    syncing = false;
  };
  const onBottomScroll = () => {
    if (syncing) return;
    syncing = true;
    top.scrollLeft = bottom.scrollLeft;
    syncing = false;
  };

  top.addEventListener("scroll", onTopScroll, { passive: true });
  bottom.addEventListener("scroll", onBottomScroll, { passive: true });
  return () => {
    top.removeEventListener("scroll", onTopScroll);
    bottom.removeEventListener("scroll", onBottomScroll);
  };
}, [isHistoryOpen, historyRows.length]);

useEffect(() => {
  if (!isHistoryOpen) return;
  const top = historyTopScrollRef.current;
  const topInner = historyTopInnerRef.current;
  const bottom = historyBottomScrollRef.current;
  if (!top || !topInner || !bottom) return;

  const updateTopWidth = () => {
    const table = bottom.querySelector("table");
    const width = table ? table.scrollWidth : bottom.scrollWidth;
    topInner.style.width = `${Math.max(width, bottom.clientWidth)}px`;
    top.scrollLeft = bottom.scrollLeft;
  };

  updateTopWidth();
  window.addEventListener("resize", updateTopWidth);
  return () => {
    window.removeEventListener("resize", updateTopWidth);
  };
}, [isHistoryOpen, historyRows.length]);

const historyRowsById = useMemo(() => {
  return new Map(historyRows.map((row) => [row.id, row]));
}, [historyRows]);
const historySelectedIdSet = useMemo(() => new Set(historySelectedPaymentIds), [historySelectedPaymentIds]);

const historySelectedRows = useMemo(() => {
  return historySelectedPaymentIds
    .map((id) => historyRowsById.get(id))
    .filter((row): row is Payment => Boolean(row));
}, [historySelectedPaymentIds, historyRowsById]);
const selectedClosedHistoryRows = useMemo(
  () => historySelectedRows.filter((payment) => isDateClosed(payment.dateApplied)),
  [historySelectedRows, isDateClosed]
);

const isAllHistoryRowsSelected = historyRows.length > 0 && historySelectedRows.length === historyRows.length;

useEffect(() => {
  setHistorySelectedPaymentIds((previous) => previous.filter((id) => historyRowsById.has(id)));
}, [historyRowsById]);

function toggleHistoryRowSelection(paymentId: string): void {
  setHistorySelectedPaymentIds((previous) =>
    previous.includes(paymentId)
      ? previous.filter((id) => id !== paymentId)
      : [...previous, paymentId]
  );
}

function toggleSelectAllHistoryRows(): void {
  if (historyRows.length === 0) {
    setHistorySelectedPaymentIds([]);
    return;
  }
  if (isAllHistoryRowsSelected) {
    setHistorySelectedPaymentIds([]);
    return;
  }
  setHistorySelectedPaymentIds(historyRows.map((row) => row.id));
}

async function handleToggleDailyAttention(payment: Payment): Promise<void> {
  if (readOnly || dailyAttentionSavingIds.has(payment.id)) return;
  const wasChecked = dailyAttentionPaymentIds.has(payment.id);
  setDailyAttentionError("");
  setDailyAttentionPaymentIds((previous) => {
    const next = new Set(previous);
    if (wasChecked) next.delete(payment.id);
    else next.add(payment.id);
    return next;
  });

  if (!dataOwnerUserId) return;
  setDailyAttentionSavingIds((previous) => new Set(previous).add(payment.id));
  try {
    await setCloudDailyPaymentAttention(dataOwnerUserId, operationalDateKey, payment.id, !wasChecked);
    cloudHistory.refresh();
  } catch {
    setDailyAttentionPaymentIds((previous) => {
      const next = new Set(previous);
      if (wasChecked) next.add(payment.id);
      else next.delete(payment.id);
      return next;
    });
    setDailyAttentionError("No se pudo guardar el ganchito. Intenta nuevamente.");
  } finally {
    setDailyAttentionSavingIds((previous) => {
      const next = new Set(previous);
      next.delete(payment.id);
      return next;
    });
  }
}

function findAccountClient(payment: Payment): Client | undefined {
  return activeClients.find((client) => client.id === payment.clientId)
    ?? activeClients.find((client) => client.unitId.trim().toUpperCase() === payment.clientUnit.trim().toUpperCase());
}

async function saveHistoryReceiptAsSent(payment: Payment): Promise<void> {
  if (payment.receiptDeliveryStatus === "pending") {
    // Keep every core cache row; an old receipt may be absent from the recent cache.
    const currentPayment = payments.find(row => row.id === payment.id) ?? payment;
    const updatedPayment = { ...currentPayment, receiptDeliveryStatus: "sent" as const };
    const nextPayments = payments.some(row => row.id === payment.id)
      ? payments.map(row => row.id === payment.id ? updatedPayment : row)
      : [...payments, updatedPayment];
    await onPaymentsChange(nextPayments);
    if (usesCloudHistory) cloudHistory.refresh();
  }
  setHistoryCopiedPaymentIds((previous) => {
    if (previous.has(payment.id)) return previous;
    const next = new Set(previous);
    next.add(payment.id);
    return next;
  });
}

function persistSharedHistoryReceipt(payment: Payment): Promise<void> {
  if (historyShareSavePromiseRef.current) return historyShareSavePromiseRef.current;
  const task = saveHistoryReceiptAsSent(payment)
    .then(() => clearHistoryShareIntent(payment.id))
    .finally(() => {
      historyShareSavePromiseRef.current = null;
    });
  historyShareSavePromiseRef.current = task;
  return task;
}

async function handleCopyHistoryReceipt(payment: Payment): Promise<void> {
  if (historyCopyingPaymentId || historyDeliveryConfirmation) return;

  const wasAlreadySent = payment.receiptDeliveryStatus !== "pending" || historyCopiedPaymentIds.has(payment.id);
  setHistoryCopyingPaymentId(payment.id);
  setHistoryCopyFeedback({
    paymentId: payment.id,
    tone: "info",
    message: `Preparando ${payment.receiptNumber} para compartir...`
  });

  try {
    const method = await prepareHistoryPaymentReceiptDelivery(payment, findAccountClient(payment), {
      onNativeShareStart: () => writeHistoryShareIntent(payment),
      onNativeShareAbandoned: () => clearHistoryShareIntent(payment.id)
    });

    if (!wasAlreadySent && !readOnly) {
      if (method === "shared") {
        try {
          const intent = readHistoryShareIntent();
          if (intent?.paymentId === payment.id) await persistSharedHistoryReceipt(payment);
          setHistoryCopyFeedback({
            paymentId: payment.id,
            tone: "success",
            message: `${payment.receiptNumber} compartido y marcado como "Enviado".`
          });
        } catch {
          setHistoryCopyFeedback({
            paymentId: payment.id,
            tone: "error",
            message: `${payment.receiptNumber} se compartió, pero no se pudo guardar como enviado. Intenta nuevamente.`
          });
        }
        return;
      }

      setHistoryDeliveryConfirmation({ paymentId: payment.id, method });
      const instruction = method === "copied"
        ? "Pega la imagen y confirma cuando la hayas enviado."
        : "Adjunta la imagen descargada y confirma cuando la hayas enviado.";
      setHistoryCopyFeedback({
        paymentId: payment.id,
        tone: "info",
        message: `${payment.receiptNumber} está listo. ${instruction}`
      });
      return;
    }

    setHistoryCopyFeedback({
      paymentId: payment.id,
      tone: "success",
      message: wasAlreadySent
        ? `${payment.receiptNumber} se preparó nuevamente. El estado se mantiene en "Enviado".`
        : `${payment.receiptNumber} se preparó, pero el estado no puede cambiar en modo de solo lectura.`
    });
  } catch (error) {
    const sharingWasCancelled = error instanceof DOMException && error.name === "AbortError";
    setHistoryCopyFeedback({
      paymentId: payment.id,
      tone: sharingWasCancelled ? "info" : "error",
      message: sharingWasCancelled
        ? `Compartir cancelado. ${payment.receiptNumber} continúa "Por enviar".`
        : `No se pudo preparar ${payment.receiptNumber} para compartir. Intenta nuevamente.`
    });
  } finally {
    setHistoryCopyingPaymentId(null);
  }
}

async function handleConfirmHistoryReceiptSent(payment: Payment): Promise<void> {
  if (historyCopyingPaymentId || historyDeliveryConfirmation?.paymentId !== payment.id) return;
  setHistoryCopyingPaymentId(payment.id);
  try {
    await saveHistoryReceiptAsSent(payment);
    setHistoryDeliveryConfirmation(null);
    setHistoryCopyFeedback({
      paymentId: payment.id,
      tone: "success",
      message: `${payment.receiptNumber} confirmado como "Enviado".`
    });
  } catch {
    setHistoryCopyFeedback({
      paymentId: payment.id,
      tone: "error",
      message: `No se pudo guardar ${payment.receiptNumber} como enviado. Puedes intentar confirmar nuevamente.`
    });
  } finally {
    setHistoryCopyingPaymentId(null);
  }
}

function handleKeepHistoryReceiptPending(payment: Payment): void {
  if (historyDeliveryConfirmation?.paymentId !== payment.id) return;
  setHistoryDeliveryConfirmation(null);
  setHistoryCopyFeedback({
    paymentId: payment.id,
    tone: "info",
    message: `${payment.receiptNumber} continúa "Por enviar".`
  });
}

async function handleRefreshHistory(): Promise<void> {
  if (usesCloudHistory) { cloudHistory.refresh(); return; }
  if (isHistoryRefreshing || !onRefreshPayments) return;
  setIsHistoryRefreshing(true);
  setHistoryRefreshFeedback(null);
  try {
    await onRefreshPayments();
    setHistoryRefreshFeedback({
      tone: "success",
      message: "Historial de pagos actualizado."
    });
  } catch {
    setHistoryRefreshFeedback({
      tone: "error",
      message: "No se pudo actualizar el historial. Verifica la conexión e intenta nuevamente."
    });
  } finally {
    setIsHistoryRefreshing(false);
  }
}


  return (
    <section id="payment-panel-history" role="tabpanel" aria-labelledby="payment-tab-history" ref={historySectionRef} className="panel" style={{ display: isHistoryOpen ? undefined : "none" }}>
            <div className="panel-head">
              <h2>Historial de pagos</h2>
              <button
                type="button"
                className="button ghost small history-refresh-button"
                onClick={() => void handleRefreshHistory()}
                disabled={historyBusy || (!usesCloudHistory && !onRefreshPayments)}
                title="Recargar los pagos desde la fuente de datos"
              >
                <span className={historyBusy ? "history-refresh-icon history-refresh-icon--spinning" : "history-refresh-icon"} aria-hidden="true">↻</span>
                {historyBusy ? "Actualizando..." : "Actualizar"}
              </button>
            </div>
            {isHistoryOpen && (
            <>
            <div className="panel-head" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
              <select
                value={historyClientId}
                onChange={(e) => {
                  setHistoryClientId(e.target.value);
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
                className="history-filter-select history-client-select"
              >
                <option value="all">Todos los clientes</option>
                {activeClients.map((c) => (
                  <option key={c.id} value={c.id}>{c.unitId} - {c.name}</option>
                ))}
              </select>
              <label className="history-mobile-client-filter">
                <span>Buscar cliente o unidad</span>
                <input
                  type="search"
                  className="payment-input"
                  value={historyMobileClientQuery}
                  onChange={(event) => {
                    setHistoryMobileClientQuery(event.target.value);
                    setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                  }}
                  placeholder="Ej. A46 o María"
                  aria-label="Buscar cliente o unidad"
                />
              </label>
              <button
                type="button"
                className="button ghost small"
                onClick={filterHistoryToday}
              >
                Hoy
              </button>
              <button
                type="button"
                className="button ghost small"
                onClick={() => {
                  setHistoryDeliveryFilter("pending");
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
              >
                Por enviar
              </button>
              <select
                value={historyGroupFilter}
                onChange={(e) => {
                  setHistoryGroupFilter(e.target.value);
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
                className="history-filter-select"
              >
                <option value="all">Todos los grupos</option>
                {historyAvailableGroups.map((group) => (
                  <option key={group} value={group}>Grupo {group}</option>
                ))}
              </select>
              <select
                value={historyDeliveryFilter}
                onChange={(e) => {
                  setHistoryDeliveryFilter(e.target.value as HistoryDeliveryFilter);
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
                className="history-filter-select"
                aria-label="Filtrar por estado de envío"
              >
                <option value="all">Todos los estados</option>
                <option value="pending">Por enviar</option>
                <option value="sent">Enviados</option>
              </select>
              <input
                type="date"
                className="payment-input"
                value={historyDateFrom}
                onChange={(e) => {
                  setHistoryDateFrom(e.target.value);
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
                title="Filtrar desde fecha"
                style={{ width: 180 }}
              />
              <input
                type="date"
                className="payment-input"
                value={historyDateTo}
                onChange={(e) => {
                  setHistoryDateTo(e.target.value);
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
                title="Filtrar hasta fecha"
                style={{ width: 180 }}
              />
              {(historyDateFrom || historyDateTo) && (
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => {
                    setHistoryDateFrom("");
                    setHistoryDateTo("");
                    setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                  }}
                >
                  Limpiar fechas
                </button>
              )}
            </div>

            <div className="history-delivery-summary" aria-label="Resumen de envio de recibos">
              <button
                type="button"
                className={`history-delivery-chip history-delivery-chip--pending ${historyNoCentsTodayOnly && historyAttentionView === "pending" ? "is-active" : ""}`}
                onClick={() => {
                  setHistoryNoCentsTodayOnly(true);
                  setHistoryAttentionView("pending");
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                  setHistorySelectedPaymentIds([]);
                }}
              >
                Sin centavos pendientes hoy <strong>{historySummaryLoading ? "…" : todayNoCentsPendingCount}</strong>
              </button>
              <button
                type="button"
                className={`history-delivery-chip history-delivery-chip--sent ${historyNoCentsTodayOnly && historyAttentionView === "called" ? "is-active" : ""}`}
                onClick={() => {
                  setHistoryNoCentsTodayOnly(true);
                  setHistoryAttentionView("called");
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                  setHistorySelectedPaymentIds([]);
                }}
              >
                Ver llamados <strong>{historySummaryLoading ? "…" : todayNoCentsAttendedCount}</strong>
              </button>
              <button
                type="button"
                className={`history-delivery-chip history-delivery-chip--pending ${historyDeliveryFilter === "pending" ? "is-active" : ""}`}
                onClick={() => {
                  setHistoryDeliveryFilter("pending");
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
              >
                Por enviar <strong>{historySummaryLoading ? "…" : historyDeliveryCounts.pending}</strong>
              </button>
              <button
                type="button"
                className={`history-delivery-chip history-delivery-chip--sent ${historyDeliveryFilter === "sent" ? "is-active" : ""}`}
                onClick={() => {
                  setHistoryDeliveryFilter("sent");
                  setHistoryVisibleLimit(PAYMENT_HISTORY_LIMIT);
                }}
              >
                Enviado <strong>{historySummaryLoading ? "…" : historyDeliveryCounts.sent}</strong>
              </button>
            </div>

            {historyNoCentsTodayOnly && (
              <p className="hint" role="status">
                Pendientes de llamado: <strong>{todayNoCentsPendingCount}</strong>
                {" · "}Llamados: <strong>{todayNoCentsAttendedCount}</strong>
                {" · "}{historyAttentionView === "called" ? "Mostrando llamados" : "Mostrando pendientes"}
                {isDailyAttentionLoading ? " · Sincronizando..." : ""}
              </p>
            )}

            {historyDateRangeError && <p className="hint error-text">{historyDateRangeError}</p>}
            {dailyAttentionError && <p className="hint error-text" role="alert">{dailyAttentionError}</p>}
            {hasHistoryFilters && (
              <div className="history-filter-actions">
                <button type="button" className="button ghost small" onClick={clearHistoryFilters}>
                  Limpiar filtros
                </button>
              </div>
            )}
            {historyRefreshFeedback && (
              <div
                className={`history-copy-feedback history-copy-feedback--${historyRefreshFeedback.tone}`}
                role={historyRefreshFeedback.tone === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {historyRefreshFeedback.message}
              </div>
            )}
            {!usesCloudHistory && !isPaymentHistoryLoaded && (
              <div className="warning-banner history-partial-banner" role="status" aria-live="polite">
                <strong>Historial parcial.</strong> Se cargaron los pagos recientes para acelerar el inicio. Actualiza el historial antes de exportar o revisar pagos antiguos.
                <button
                  type="button"
                  className="button primary small"
                  onClick={() => void handleRefreshHistory()}
                  disabled={historyBusy || (!usesCloudHistory && !onRefreshPayments)}
                >
                  {historyBusy ? "Actualizando..." : "Cargar historial completo"}
                </button>
              </div>
            )}
            {historyCopyFeedback && (
              <div
                className={`history-copy-feedback history-copy-feedback--${historyCopyFeedback.tone}`}
                role={historyCopyFeedback.tone === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {historyCopyFeedback.message}
              </div>
            )}

            {usesCloudHistory && cloudHistory.loading && <p className="hint" role="status">Cargando historial de pagos...</p>}
            {usesCloudHistory && cloudHistory.error && <p className="hint error-text" role="alert">{cloudHistory.error}</p>}
            {usesCloudHistory && (cloudHistory.loading || cloudHistory.error) && historyRows.length === 0 ? null : historyRows.length === 0 ? (
              <div className="empty history-empty-state">
                <p>
                  {(!usesCloudHistory && payments.length === 0)
                    ? "No hay pagos registrados aun."
                    : "No hay recibos que coincidan con los filtros actuales."}
                </p>
                {payments.length > 0 && hasHistoryFilters && (
                  <>
                    <p className="hint">Cambia el filtro o limpia la busqueda para regresar al historial.</p>
                    <button type="button" className="button ghost small" onClick={clearHistoryFilters}>
                      Limpiar filtros y volver
                    </button>
                  </>
                )}
              </div>
            ) : (
              <>
              <div className="history-bulk-bar">
                <div className="history-bulk-summary">
                  {historyNoCentsTodayOnly
                    ? historyAttentionView === "called"
                      ? `${historyTotal} ${historyTotal === 1 ? "pago llamado" : "pagos llamados"} de hoy`
                      : `${historyTotal} ${historyTotal === 1 ? "pago pendiente" : "pagos pendientes"} de llamado`
                    : historySelectedRows.length > 0
                    ? `${historySelectedRows.length} seleccionados de ${historyRows.length}`
                    : `${historyRows.length} visibles de ${historyTotal} filtrados`}
                </div>
                <div className="history-bulk-actions">
                  {!historyNoCentsTodayOnly && <button
                    type="button"
                    className="button ghost small"
                    onClick={toggleSelectAllHistoryRows}
                  >
                    {isAllHistoryRowsSelected ? "Limpiar seleccion" : "Seleccionar todo"}
                  </button>}
                  {!historyNoCentsTodayOnly && !readOnly && onDeletePayments && (
                    <button
                      type="button"
                      className="button danger small"
                      onClick={() => onDeletePayments(historySelectedRows)}
                      disabled={historySelectedRows.length === 0 || selectedClosedHistoryRows.length > 0}
                      title={selectedClosedHistoryRows.length > 0 ? "Hay recibos de caja cerrada en la seleccion" : "Elimina los recibos seleccionados"}
                    >
                      Eliminar seleccionados ({historySelectedRows.length})
                    </button>
                  )}
              </div>
              </div>
              {hasHistoryColumnFilters && (
                <div style={{ marginBottom: 8 }}>
                  <button type="button" className="button ghost small" onClick={clearHistoryColumnFilters}>
                    Limpiar filtros de columnas
                  </button>
                </div>
              )}
              <div className="top-scroll" ref={historyTopScrollRef}>
                <div ref={historyTopInnerRef} className="top-scroll-inner" />
              </div>
              <div className="table-scroll" ref={historyBottomScrollRef}>
                <table>
                  <thead>
                    <tr>
                      <th>Ver</th>
                      <th className="history-send-column">Estado</th>
                      <th>
                        {historyNoCentsTodayOnly ? "Llamado" : (
                          <input
                            type="checkbox"
                            className="history-checkbox"
                            checked={isAllHistoryRowsSelected}
                            onChange={toggleSelectAllHistoryRows}
                            aria-label={isAllHistoryRowsSelected ? "Deseleccionar todos los recibos" : "Seleccionar todos los recibos"}
                          />
                        )}
                      </th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("receipt")}>Recibo <span className={`sort-icon ${historySortField === "receipt" ? "active" : ""}`}>{renderHistorySortIcon("receipt")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("date")}>Fecha <span className={`sort-icon ${historySortField === "date" ? "active" : ""}`}>{renderHistorySortIcon("date")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("unit")}>Unidad <span className={`sort-icon ${historySortField === "unit" ? "active" : ""}`}>{renderHistorySortIcon("unit")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("client")}>Cliente <span className={`sort-icon ${historySortField === "client" ? "active" : ""}`}>{renderHistorySortIcon("client")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("amount")}>Monto <span className={`sort-icon ${historySortField === "amount" ? "active" : ""}`}>{renderHistorySortIcon("amount")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("applied")}>A renta <span className={`sort-icon ${historySortField === "applied" ? "active" : ""}`}>{renderHistorySortIcon("applied")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("savings")}>Ahorro <span className={`sort-icon ${historySortField === "savings" ? "active" : ""}`}>{renderHistorySortIcon("savings")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("installments")}>Cuotas <span className={`sort-icon ${historySortField === "installments" ? "active" : ""}`}>{renderHistorySortIcon("installments")}</span></button></th>
                      <th><button type="button" className="sort-button" onClick={() => handleSortHistory("method")}>Método <span className={`sort-icon ${historySortField === "method" ? "active" : ""}`}>{renderHistorySortIcon("method")}</span></button></th>
                      <th></th>
                    </tr>
                    <tr>
                      <th></th>
                      <th></th>
                      <th></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.receipt} onChange={(e) => updateHistoryColumnFilter("receipt", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.date} onChange={(e) => updateHistoryColumnFilter("date", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.unit} onChange={(e) => updateHistoryColumnFilter("unit", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.client} onChange={(e) => updateHistoryColumnFilter("client", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.amount} onChange={(e) => updateHistoryColumnFilter("amount", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.applied} onChange={(e) => updateHistoryColumnFilter("applied", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.savings} onChange={(e) => updateHistoryColumnFilter("savings", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.installments} onChange={(e) => updateHistoryColumnFilter("installments", e.target.value)} /></th>
                      <th><input type="text" className="payment-input history-column-filter-input" placeholder="Filtrar" value={historyColumnFilters.method} onChange={(e) => updateHistoryColumnFilter("method", e.target.value)} /></th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.map((p) => {
                      const isSent = p.receiptDeliveryStatus !== "pending" || historyCopiedPaymentIds.has(p.id);
                      const isCopying = historyCopyingPaymentId === p.id;
                      const isAwaitingDeliveryConfirmation = historyDeliveryConfirmation?.paymentId === p.id;
                      return (
                      <tr key={p.id} className={historySelectedIdSet.has(p.id) ? "history-row--selected" : ""}>
                        <td>
                          <button
                            type="button"
                            className="action-btn action-btn--edit"
                            title="Vista previa del recibo"
                            onClick={() => onPreviewPayment(p, findAccountClient(p))}
                          >Ver</button>
                        </td>
                        <td className="history-send-cell">
                          {isAwaitingDeliveryConfirmation ? (
                            <div className="history-send-confirmation" role="group" aria-label={`Confirmar envío de ${p.receiptNumber}`}>
                              <span>¿Lo enviaste?</span>
                              <div>
                                <button
                                  type="button"
                                  className="button primary small"
                                  onClick={() => void handleConfirmHistoryReceiptSent(p)}
                                  disabled={isCopying}
                                >
                                  {isCopying ? "Guardando..." : "Sí, enviado"}
                                </button>
                                <button
                                  type="button"
                                  className="button ghost small"
                                  onClick={() => handleKeepHistoryReceiptPending(p)}
                                  disabled={isCopying}
                                >
                                  Aún no
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className={`history-send-button ${isSent ? "history-send-button--sent" : "history-send-button--pending"}`}
                              onClick={() => void handleCopyHistoryReceipt(p)}
                              disabled={historyCopyingPaymentId !== null || historyDeliveryConfirmation !== null}
                              aria-label={`${isSent ? "Compartir nuevamente" : "Compartir"} el recibo ${p.receiptNumber}`}
                              aria-describedby={historyCopyFeedback?.paymentId === p.id ? `copy-feedback-${p.id}` : undefined}
                              title={isSent ? "Compartir nuevamente el recibo" : "Compartir el recibo y confirmar el envío"}
                            >
                              <span aria-hidden="true">{isSent ? "✓" : "↗"}</span>
                              {isCopying ? "Preparando..." : isSent ? "Enviado" : "Por enviar"}
                            </button>
                          )}
                          {historyCopyFeedback?.paymentId === p.id && (
                            <span id={`copy-feedback-${p.id}`} className="sr-only">
                              {historyCopyFeedback.message}
                            </span>
                          )}
                        </td>
                        <td>
                          {historyNoCentsTodayOnly ? (
                            <label className={`history-attention-check ${dailyAttentionPaymentIds.has(p.id) ? "is-checked" : ""}`}>
                              <input
                                type="checkbox"
                                checked={dailyAttentionPaymentIds.has(p.id)}
                                disabled={readOnly || isDailyAttentionLoading || dailyAttentionSavingIds.has(p.id)}
                                onChange={() => void handleToggleDailyAttention(p)}
                                aria-label={`${dailyAttentionPaymentIds.has(p.id) ? "Desmarcar" : "Marcar"} llamado para ${p.clientUnit} ${p.clientName}`}
                              />
                              <span>{dailyAttentionSavingIds.has(p.id) ? "Guardando..." : dailyAttentionPaymentIds.has(p.id) ? "Llamado" : "Pendiente"}</span>
                            </label>
                          ) : (
                            <input
                              type="checkbox"
                              className="history-checkbox"
                              checked={historySelectedIdSet.has(p.id)}
                              onChange={() => toggleHistoryRowSelection(p.id)}
                              aria-label={`Seleccionar recibo ${p.receiptNumber}`}
                            />
                          )}
                        </td>
                        <td><strong>{p.receiptNumber}</strong></td>
                        <td>{formatDate(new Date(`${p.dateApplied}T12:00:00`))}</td>
                        <td>{p.clientUnit}</td>
                        <td>{p.clientName}</td>
                        <td><span className="amount-good">{formatCurrency(p.amountReceived)}</span></td>
                        <td>{formatCurrency(p.appliedToRent)}</td>
                        <td>{p.centavosAhorro > 0 ? formatCurrency(p.centavosAhorro) : <span className="amount-muted">-</span>}</td>
                        <td>{getInstallmentsTotalInPayment(p) > 0 ? `-${getInstallmentsTotalInPayment(p)}` : <span className="amount-muted">-</span>}</td>
                        <td>{p.paymentMethod}</td>
                        <td>
                          {!readOnly && onDeletePayment && (
                            <button
                              type="button"
                              className="action-btn action-btn--delete"
                              title={isDateClosed(p.dateApplied) ? "Caja cerrada: no se puede eliminar" : "Eliminar pago"}
                              disabled={isDateClosed(p.dateApplied)}
                              onClick={() => onDeletePayment(p)}
                            >X</button>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {hasMoreHistoryRows && (
                <div className="history-load-more">
                  <button
                    type="button"
                    className="button ghost"
                    disabled={historyBusy}
                    onClick={() => usesCloudHistory ? cloudHistory.loadMore() : setHistoryVisibleLimit((current) => current + PAYMENT_HISTORY_LIMIT)}
                  >
                    Cargar {Math.min(PAYMENT_HISTORY_LIMIT, historyTotal - historyRows.length)} recibos más
                  </button>
                </div>
              )}
              </>
            )}
            {historyRows.length > 0 && (
              <p className="hint">
                Mostrando {historyRows.length} de {historyTotal} pagos que coinciden con los filtros.
              </p>
            )}
            </>
            )}
          </section>
  );
}
