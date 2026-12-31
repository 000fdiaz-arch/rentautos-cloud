import { createRouteManagementRetries, type RouteManagementRetryTarget } from "./receivablesV21/routeManagementRetry";
import { createRoutePublicationRetries } from "./receivablesV21/routePublicationRetry";
import "./receivablesV21/productionSnapshot.css";
import type { RouteSearchPageProps } from "./RouteSearchLegacyPage";
import "./receivablesV21/receivablesResponsive.css";
import "./receivablesV21/receivablesSingleUnit.css";
import { COLLECTION_CONTACT_FILTER_LABELS, collectionContactOverview, paymentsTodayByClient, resolveDailyContactAttempts, type CollectionContactFilter } from "./receivablesV21/collectionContactSummary";
import { unitAttention } from "./receivablesV21/unitAttention";
import { readReceivablesSelection, readReceivablesViewValue, receivablesViewKey, receivablesNavigationGroup, writeReceivablesViewValue } from "./receivablesV21/receivablesViewStorage";
import { ReceivablesNavigationGate } from "./receivablesV21/ReceivablesNavigationGate";
import { useLiveNavigation } from "./receivablesV21/navigationLiveContext";
import { useManagementActivity, useReportManagementActivity } from "./receivablesV21/ManagementActivityGuard";
import { saveProtectedManagement, saveProtectedContact } from "./receivablesV21/managementActivityData";
import { mergeRemoteManagement } from "./receivablesV21/managementRemoteMerge";
import { useManagementDraft, useManagementDraftSection } from "./receivablesV21/ManagementDraftGate";
import { applyDraftOperations, draftOperations } from "./receivablesV21/managementDraftModel";
import { recoverReceivablesRecords, type DraftFieldConflict, type PendingContactDraft, type ReceivablesWorkspaceDraft, type RecoveredRouteDraft } from "./receivablesV21/receivablesDraftRecovery";
import { stableEqual, stableSerialize } from "../stableSerialize";
import { reconcileUnitSelection } from "./receivablesV21/singleUnitNavigation";
import { routePublicationConfirmation } from "./receivablesV21/routePublicationConfirmation";
import { clearConfirmedManagement } from "./receivablesV21/clearManagementData";
import { DailyManagementStartGate } from "./receivablesV21/DailyManagementStartGate";
import { ReceivablesContactCounters } from "./receivablesV21/ReceivablesContactCounters";
import { usePaymentsToday } from "./receivablesV21/usePaymentsToday";
import { currentRentWeek, weeklyRentByClient } from "./receivablesV21/weeklyRentSummary";
import { portfolioForUser, portfolioLabel, unitInPortfolio, type PortfolioScope, type CollectorPortfolios } from "./receivablesV21/collectorPortfolio";
import { ReceivablesAgingReport } from "./receivables/ReceivablesAgingReport";
import { useCollectorPortfolios } from "./receivablesV21/useCollectorPortfolios";
import { CollectorPortfolioManager } from "./receivablesV21/CollectorPortfolioManager";
import { CollectorPortfolioInventory, type PortfolioEditorState } from "./receivablesV21/CollectorPortfolioInventory";
import { CollectorPortfolioHeader } from "./receivablesV21/CollectorPortfolioHeader";
import { useCollectionBusinessDate } from "./receivablesV21/sundayAccess";
import { useSundayUnitReservation } from "./receivablesV21/SundayUnitReservations";
import { RoutePaymentReviewGate } from "./receivablesV21/RoutePaymentReviewGate";
import { useRoutePaymentReviews } from "./receivablesV21/useRoutePaymentReviews";
import { DailyContactCopyNotice } from "./receivablesV21/DailyContactCopyNotice";
import { contactShiftAccess } from "./receivablesV21/contactShiftAccess";
import { collectionRequirements, extraCommitmentReads } from "./receivablesV21/periodCommitment";
import { isLocalContactCopy, CONTACT_COPY_CHANGED, loadDailyContactAttempts as loadCloudDailyContactAttempts,
  saveDailyContactAttempt as saveCloudDailyContactAttempt, clearDailyContactAttempts as clearCloudDailyContactAttempts } from "./receivablesV21/dailyContactCopy";
import { normalizeReviewValue, operationalReviewProgress } from "./receivablesV21/operationalReview";
import { FleetStatusModal } from "./controlUnits/FleetStatusModal";
import { FLEET_STATUS_OPTIONS, type FleetStatus, type FleetClientStatusSyncPayload } from "./controlUnits/controlUnitsRules";
import { getBusinessDateKey } from "../billing";
import { getRouteWorkItems, routeRentAmountSincePublication } from "../routeReviewRules";
import { loadRoutePaymentReports } from "../cloud/routeReportCloudData";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ALL_ACTIVE_ROUTE_FILTER,
  activeRouteFilterLabel,
  activeRouteFilterValue,
  compareActiveRouteFilterValues,
  compareActiveRouteItems
} from "../activeRouteOrdering";
import { exportReceivablesToExcel, exportReceivablesToPdf } from "../exporters";
import { formatCurrency, formatDate } from "../format";
import {
  activeRouteDeltaFromPayload,
  applyActiveRouteDelta,
  cloudDailyContactAttemptFromRow,
  loadCloudCollectionClosures,
  loadCloudLatestPaymentsForReceivableTargets,
  paymentMatchesTargetIdentity,
  loadCloudActiveRouteItems,
  loadCloudStreetManagement,
  loadControlUnits,
  setControlUnitStatus,
  removeCloudActiveRouteItem,
  removeCloudActiveRouteItemFromReceivables,
  saveCloudActiveRouteItem,
  saveCloudCollectionClosures,
  syncCloudStreetManagementDelta,
  type ActiveRouteItem,
  type ActiveRouteDelta,
  type CloudDailyContactAttempt,
  type ControlUnitRow
} from "../cloudData";
import { supabase } from "../lib/supabase";
import {
  buildReceivableRows,
  createMockReceivableRows,
  DEFAULT_RECEIVABLE_FILTERS,
  filterReceivableRows,
  getGroupFromUnit,
  sortReceivableRows,
  PLAN_LABEL,
  STATE_LABEL,
  type ReceivableFilters,
  type ReceivableRow,
  type ReceivableSortField,
  type ReceivableState,
  type SortDirection
} from "../receivablesV21";
import type { BillingFrequency, Client, LateFeeSettings, Payment } from "../types";
import type {
  CollectionStatus,
  CollectionStatusRecord,
  DailyContactCloudAttempts,
  DailyContactResult,
  DailyContactSaveStates,
  DailyContactShift,
  OperationalReviewCheck,
  FieldManagementType,
  RouteUrgency,
  RouteExportFormat,
  WhatsAppContactFilter
} from "./receivablesV21/receivablesTypes";
import { ReceivableDetailModal } from "./receivablesV21/ReceivableDetailModal";
import { ReceivablesFiltersPanel } from "./receivablesV21/ReceivablesFiltersPanel";
import { ReceivablesLedgerTable, type ReceivablesHistoryRow } from "./receivablesV21/ReceivablesLedgerTable";
import { ReceivablesPriorityList, type PriorityRouteRequest } from "./receivablesV21/ReceivablesPriorityList";
import {
  expectedPaymentAlertForRow,
  type ExpectedPaymentAlertKind
} from "./receivablesV21/receivablePaymentAlerts";
import {
  pendingLateFeeAmountForClient,
  receivableRiskSignalsForRow,
  type ReceivableRiskSignalKind
} from "./receivablesV21/receivableRiskSignals";
import {
  buildPriorityReceivables,
  clientTenureProfile,
  formatCalendarDuration,
  priorityOverdueInstallmentCount,
  priorityTenureBucket,
  routeUrgencyForPriority,
  type PriorityTenureBucket,
  type ReceivablePriorityLevel
} from "./receivablesV21/receivablesPriority";
import { exportRouteCollection } from "./receivablesV21/routeCollectionExport";
import {
  COLLECTION_STATUS_OPTIONS,
  COLLECTION_STATUS_HELP,
  COLLECTION_CUT_OPTIONS,
  DAILY_COLLECTION_STATUS_OPTIONS,
  ROUTE_COLLECTION_STATUS_OPTIONS,
  ROUTE_ASSIGNMENT_OPTIONS,
  ROUTE_URGENCY_OPTIONS,
  INITIAL_EXPORT_FIELDS,
  clientOperationalStatusLabel,
  getCollectionClosureCuts,
  getCollectionClosureDateKeys,
  formatDateForTitle,
  hasActiveOperationalClient,
  isToday,
  normalizeComment,
  normalizeContactTime,
  normalizeFieldManagementComment,
  overdueInstallmentsText,
  normalizeRouteAssignment,
  normalizeRouteUrgency,
  normalizeSupportNote,
  parseCollectionStatusMapFromStorage,
  pendingSummaryText,
  planLabelForExport,
  renderSortIcon,
  shouldDefaultToCovered,
  toTimestamp,
  type CollectionClosureItem,
  type CollectionClosuresByDate,
  type CollectionCutKey,
  type CollectionStatusFilter,
  type ExportField,
  type ReceivablesViewMode,
  type ReceivablesWorkflowTab
} from "./receivablesV21/receivablesPageRules";

const RouteSearchPage = lazy(() => import("./RouteSearchLegacyPage"));
const RECEIVABLES_PERF_LOGS_ENABLED = import.meta.env.VITE_PERF_LOGS === "1";
const STREET_MANAGEMENT_SAVE_DEBOUNCE_MS = 650;

async function measureReceivablesAsync<T>(label: string, task: () => Promise<T>): Promise<T> {
  if (!RECEIVABLES_PERF_LOGS_ENABLED) return task();
  const startedAt = performance.now();
  try {
    return await task();
  } finally {
    console.info(`[Rentautos perf] receivables ${label}: ${Math.round(performance.now() - startedAt)}ms`);
  }
}

function measureReceivablesSync<T>(label: string, task: () => T): T {
  if (!RECEIVABLES_PERF_LOGS_ENABLED) return task();
  const startedAt = performance.now();
  try {
    return task();
  } finally {
    console.info(`[Rentautos perf] receivables ${label}: ${Math.round(performance.now() - startedAt)}ms`);
  }
}

type Props = {
  otherChargesRetentionByClient?: import("../types").OtherChargesRetentionByClient;
  routePermissions?: Pick<RouteSearchPageProps, "isAdmin" | "canEditPanapass" | "canDeclarePayment" | "currentUserId" | "currentUserEmail" | "canReportPayment" | "canConfirmBankPayment" | "canConfirmCaptures" | "initialRouteFilter" | "readOnly" | "canRemoveFromRoute" | "onRegisterPayment" | "onConfirmBankPayment" | "paymentsLoading">;
  clients: Client[];
  payments: Payment[];
  lateFeeSettings: LateFeeSettings;
  onClientsChange?: (next: Client[]) => void | Promise<void>;
  canEditUnitStatus?: boolean;
  onFleetClientStatusSync?: (payload: FleetClientStatusSyncPayload) => void;
  dataOwnerUserId?: string | null;
  readOnly?: boolean;
  requireDailyManagementStart?: boolean;
  isPaymentHistoryLoaded?: boolean;
  onRefreshPayments?: () => Promise<void>;
  streetManagementData?: Record<string, unknown>;
  onStreetManagementPersist?: (value: Record<string, unknown>) => Promise<boolean> | boolean;
};


type ManagementRouteDraft = {
  clientId: string;
  unitId: string;
  clientName: string;
  amount: string;
  routeAssignment: string;
  customRoute: boolean;
  managementType: FieldManagementType;
  urgency: RouteUrgency;
  comment: string;
};

type EssentialManagementFilter = "all" | "pending" | "contacted" | "automatic";
type EssentialPortfolioFilter = "all" | "portfolio-1" | "portfolio-2";
type EssentialPriorityLevelFilter = "all" | ReceivablePriorityLevel;
type EssentialPlanFilter = "all" | BillingFrequency;
type EssentialInstallmentFilter = "all" | `${number}`;
type EssentialPaymentDaysFilter = "all" | "no-payments" | `${number}`;
type EssentialTenureFilter = "all" | PriorityTenureBucket;
type EssentialContactChecklistFilter = "all" | `${DailyContactShift}:pending` | `${DailyContactShift}:contacted`;
type ExpectedPaymentAlertFilter = "none" | "all" | ExpectedPaymentAlertKind;
type RiskSignalFilter = "none" | "all" | ReceivableRiskSignalKind;
type EssentialFilterKey =
  | "search"
  | "portfolio"
  | "operational"
  | "management"
  | "priority"
  | "plan"
  | "installments"
  | "paymentDays"
  | "tenure"
  | "contactChecklist"
  | "expectedPayment"
  | "riskSignal";

const STATEMENT_SUGGESTION_WINDOW_MS = 24 * 60 * 60 * 1000;
const CLEAR_COLLECTION_MANAGEMENT_CONFIRMATION = "LIMPIAR GESTION";

function normalizeEssentialFilterValue(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function essentialPaymentDaysAgo(dateKey: string | null, now: Date): number | null {
  if (!dateKey) return null;
  const date = new Date(`${dateKey}T12:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today.getTime() - date.getTime()) / (24 * 60 * 60 * 1000)));
}

const ESSENTIAL_TENURE_OPTIONS: Array<{ value: PriorityTenureBucket; label: string }> = [
  { value: "up_to_30", label: "Hasta 1 mes" },
  { value: "one_to_three", label: "1 a 3 meses" },
  { value: "three_to_six", label: "3 a 6 meses" },
  { value: "six_to_twelve", label: "6 a 12 meses" },
  { value: "one_to_two_years", label: "1 a 2 años" },
  { value: "two_years_plus", label: "2 años o más" }
];

function getStatusOptionsForCut(cutKey: CollectionCutKey): Array<{ value: CollectionStatus; label: string; description: string }> {
  return cutKey === "night" ? DAILY_COLLECTION_STATUS_OPTIONS : COLLECTION_STATUS_OPTIONS;
}

function createEmptyCollectionStatusCounts(): Record<CollectionStatus, number> {
  return {
    unassigned: 0,
    no_answer: 0,
    reminder: 0,
    call_later: 0,
    paid: 0,
    route_collection: 0,
    route_not_sent: 0,
    pending: 0,
    contacted: 0,
    covered: 0,
    route: 0
  };
}

function normalizeWhatsAppPhoneForFilter(value: string | undefined): string {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.length === 8) return `507${digits}`;
  if (digits.length >= 10) return digits;
  return "";
}

function statementCedulaKey(row: ReceivableRow): string {
  const cedula = row.cedula?.replace(/[^a-z0-9]/gi, "").toUpperCase() ?? "";
  return cedula.length >= 5 ? cedula : "";
}

function isWhatsAppEligibleUnit(row: ReceivableRow): boolean {
  return hasActiveOperationalClient(row);
}

function overdueRentForWhatsAppDate(row: ReceivableRow, date: Date): number {
  void date;
  return Math.max(0, Math.min(row.totalPending, row.overdueBalance));
}

function currentRentForWhatsApp(row: ReceivableRow, date: Date): number {
  return Math.max(0, row.totalPending - overdueRentForWhatsAppDate(row, date));
}

function hasPendingRentForWhatsApp(row: ReceivableRow): boolean {
  return isWhatsAppEligibleUnit(row) && row.totalPending > 0;
}

function hasTimestampWithinWindow(value: string | undefined, now: Date, windowMs: number): boolean {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return now.getTime() - date.getTime() < windowMs;
}

function hasLastPaymentOutsideSuggestionWindow(row: ReceivableRow, now: Date): boolean {
  const rawTimestamp = row.lastPaymentAt ?? (row.lastPaymentDate ? `${row.lastPaymentDate}T12:00:00` : "");
  if (!rawTimestamp) return true;
  const lastPaymentDate = new Date(rawTimestamp);
  if (Number.isNaN(lastPaymentDate.getTime())) return true;
  return now.getTime() - lastPaymentDate.getTime() >= STATEMENT_SUGGESTION_WINDOW_MS;
}

function getWhatsAppContactStatus(row: ReceivableRow, record: CollectionStatusRecord | undefined, now: Date): Exclude<WhatsAppContactFilter, "all" | "pending"> {
  if (!hasPendingRentForWhatsApp(row)) return "idle";
  if (hasTimestampWithinWindow(record?.whatsAppMessageSentAt, now, STATEMENT_SUGGESTION_WINDOW_MS)) return "sent";
  if (!hasLastPaymentOutsideSuggestionWindow(row, now)) return "idle";
  return "ready";
}

function parsePositiveMoneyInput(value: string | null): number | null {
  if (value === null) return null;
  const normalized = value.replace(/[$,\s]/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round((parsed + Number.EPSILON) * 100) / 100 : null;
}

function dateKeyFromTimestampValue(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateFromDateKey(dateKey: string, fallback: Date): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return fallback;
  const date = new Date(`${dateKey}T12:00:00`);
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function hasRouteReleaseAmount(record: CollectionStatusRecord | undefined): boolean {
  const amount = record?.routeReleaseAmount ?? record?.managementAmount;
  return typeof amount === "number" && amount > 0;
}

function buildActiveRouteItem(row: ReceivableRow, record: CollectionStatusRecord, publishedAt: string): ActiveRouteItem | null {
  const releaseAmount = record.routeReleaseAmount ?? record.managementAmount;
  if (!releaseAmount || releaseAmount <= 0) return null;
  const routeStartedAt = record.routeReleaseUpdatedAt ?? record.managementUpdatedAt ?? record.updatedAt ?? publishedAt;
  return {
    clientId: row.id,
    unitId: row.unitId,
    clientName: row.name,
    clientCedula: row.cedula && row.cedula !== "-" ? row.cedula : undefined,
    whatsAppPhone: row.whatsAppPhone,
    routeAssignment: record.routeAssignment,
    managementType: record.managementType ?? "solo_cobrar",
    urgency: record.routeUrgency ?? "normal",
    releaseAmount,
    pendingAmount: row.totalPending,
    overdueBalance: row.overdueBalance,
    rentAmount: row.rentAmount,
    daysLate: row.daysLate,
    lastPaymentDate: row.lastPaymentDate,
    comment: record.managementComment?.trim() || undefined,
    publishedAt,
    routeStartedAt
  };
}

function activeRouteItemReleasedByPayment(item: ActiveRouteItem, payments: Payment[]): boolean {
  return item.releaseAmount > 0 && routeRentAmountSincePublication(payments, item, getBusinessDateKey()) >= item.releaseAmount;
}

function routeMissingAmountMessage(rows: ReceivableRow[]): string {
  const units = rows.map((row) => row.unitId).filter(Boolean);
  const visibleUnits = units.slice(0, 8).join(", ");
  const extraCount = Math.max(0, units.length - 8);
  const unitText = visibleUnits ? ` Unidad${units.length === 1 ? "" : "es"}: ${visibleUnits}${extraCount > 0 ? ` y ${extraCount} mas` : ""}.` : "";
  return `Falta Min. liberar en ${rows.length} unidad(es) en cobro en ruta.${unitText}`;
}

function formatActiveRouteAddedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("es-PA", { hour: "numeric", minute: "2-digit" });
  return `${formatDate(date)} ${time}`;
}

function isRouteManagementRecord(record: CollectionStatusRecord | undefined): boolean {
  if (!record) return false;
  return (
    record.isRouteTagged === true ||
    record.status === "route" ||
    record.status === "route_collection" ||
    record.status === "route_not_sent" ||
    !!record.managementType ||
    typeof record.routeReleaseAmount === "number" ||
    typeof record.managementAmount === "number"
  );
}

function buildPendingRouteRecord(previous: CollectionStatusRecord | undefined, updatedAt: string): CollectionStatusRecord {
  return {
    ...previous,
    status: "pending",
    isRouteTagged: false,
    routeTaggedAt: undefined,
    comment: previous?.comment ?? "",
    updatedAt,
    managementType: undefined,
    managementAmount: undefined,
    managementComment: "",
    managementUpdatedAt: undefined,
    routeReleaseAmount: undefined,
    routeReleaseUpdatedAt: undefined,
    routeAssignment: undefined,
    routeAssignmentUpdatedAt: undefined,
    routeUrgency: undefined,
    routeUrgencyUpdatedAt: undefined,
    whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
    whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
    whatsAppMessageText: previous?.whatsAppMessageText,
    supportNote: previous?.supportNote,
    supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
    contactTime: previous?.contactTime,
    contactTimeUpdatedAt: previous?.contactTimeUpdatedAt,
    paymentPromiseDate: previous?.paymentPromiseDate,
    paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
  };
}

function routeRemovalBlocksRecord(
  record: CollectionStatusRecord | undefined,
  removedItem: ActiveRouteItem | undefined
): boolean {
  const removedAt = toTimestamp(removedItem?.removedAt);
  if (removedAt <= 0) return false;
  const reassignedAt = Math.max(
    toTimestamp(record?.updatedAt),
    toTimestamp(record?.managementUpdatedAt),
    toTimestamp(record?.routeReleaseUpdatedAt),
    toTimestamp(record?.routeAssignmentUpdatedAt)
  );
  return removedAt > reassignedAt;
}

function paymentRefreshSignature(payment: Payment): string {
  return JSON.stringify([
    payment.clientId,
    payment.clientUnit,
    payment.clientName,
    payment.clientCedula,
    payment.dateApplied,
    payment.createdAt,
    payment.amountReceived,
    payment.appliedToRent,
    payment.centavosAhorro,
    payment.otherChargesApplied,
    payment.finesApplied,
    payment.ticketsApplied
  ]);
}

export default function ReceivablesV21Page(props: Props) {
  const { routePermissions } = props;
  const isAdmin = routePermissions?.isAdmin === true;
  const identity = `${routePermissions?.currentUserId ?? ""}:${routePermissions?.currentUserEmail ?? ""}`;
  const canOrganize = isAdmin && !props.readOnly;
  const portfolios = useCollectorPortfolios(props.dataOwnerUserId, identity, canOrganize);
  const businessDate = useCollectionBusinessDate();
  const reviewIdentity = `${identity}:${businessDate}`;
  const reviewRead = useRoutePaymentReviews(props.dataOwnerUserId, reviewIdentity);
  const portfolioConfig = portfolios.data;
  const [organizing, setOrganizing] = useState<PortfolioEditorState>(false);
  const previewKey = `cxc.v21.preview:${JSON.stringify([props.dataOwnerUserId ?? "local", identity])}`;
  const [preview, setPreview] = useState(() => ({ key: previewKey, scope: readReceivablesViewValue(previewKey) }));
  const previewScope = preview.key === previewKey && typeof preview.scope === "string" ? preview.scope : "all";
  const assigned = portfolioForUser(routePermissions?.currentUserId, routePermissions?.currentUserEmail, portfolioConfig);
  const sundayKey = `cxc.v21.full-portfolio:${JSON.stringify([props.dataOwnerUserId ?? "local", identity])}`;
  const [sundaySelection, setSundaySelection] = useState(() => ({ key: sundayKey, active: readReceivablesViewValue(sundayKey) === true }));
  const sundayAvailable = !props.readOnly;
  const sundayActive = sundayAvailable && sundaySelection.key === sundayKey && sundaySelection.active;
  const changeSunday = (active: boolean) => {
    const enabled = active && sundayAvailable;
    writeReceivablesViewValue(sundayKey, enabled);
    setSundaySelection({ key: sundayKey, active: enabled });
  };
  const previewExists = previewScope === "all" || portfolioConfig.collectors.some(row => row.id === previewScope);
  const scope = sundayActive ? "all" : isAdmin ? previewExists ? previewScope : "all" : assigned;
  const clients = useMemo(() => scope ? props.clients.filter(client => unitInPortfolio(client.activeProvisionalRental?.unitId ?? client.unitId, scope, portfolioConfig)) : [], [props.clients, scope, portfolioConfig]);
  const payments = useMemo(() => {
    if (!scope) return [];
    if (scope === "all") return props.payments;
    const clientUnits = new Map(props.clients.map(client => [client.id, client.activeProvisionalRental?.unitId ?? client.unitId]));
    return props.payments.filter(payment => unitInPortfolio(clientUnits.get(payment.clientId) ?? payment.clientUnit, scope, portfolioConfig));
  }, [props.clients, props.payments, scope, portfolioConfig]);
  const groups = useMemo(() => typeof organizing === "object" ? organizing.groups : [], [organizing]);
  const inventoryStatus = typeof organizing === "object" ? organizing.status : "loading";
  const inventoryAttempt = typeof organizing === "object" ? organizing.attempt : 0;
  if (portfolios.status !== "ready") return <section className="panel ar-ledger-panel ar-ledger-panel--essential" aria-label="Cuentas por cobrar">
    <div className="ar-empty-results" role="status"><strong>{portfolios.status === "error" ? "No se pudo comprobar la distribución de carteras" : "Cargando carteras…"}</strong>
      {portfolios.status === "error" ? <><p>{portfolios.error}</p><button type="button" onClick={portfolios.retry}>Reintentar</button></> : null}</div></section>;
  if (organizing && canOrganize) return <section className="panel ar-ledger-panel ar-ledger-panel--essential" aria-label="Cuentas por cobrar">
    <CollectorPortfolioManager config={portfolioConfig} revision={portfolios.revision} mode={portfolios.mode} owner={props.dataOwnerUserId} groups={groups}
      inventoryStatus={inventoryStatus} onRetryInventory={() => setOrganizing({ status: "loading", groups: [], attempt: inventoryAttempt + 1 })}
      onSave={async (draft, revision) => { if (!canOrganize) throw new Error("Solo ADMIN puede organizar las carteras."); await portfolios.save(draft, revision); }} onClose={() => setOrganizing(false)} />
    <CollectorPortfolioInventory owner={props.dataOwnerUserId} attempt={inventoryAttempt} onChange={setOrganizing} />
  </section>;
  if (!scope) return <section className="panel ar-ledger-panel ar-ledger-panel--essential" aria-label="Cuentas por cobrar">
    <div className="ar-empty-results" role="status"><strong>No tienes una cartera asignada</strong><span>Solicita al administrador que revise la asignación de tu usuario.</span></div>
    {sundayAvailable ? <div className="ar-sunday-access"><button type="button" onClick={() => changeSunday(true)}>Gestionar toda la cartera</button></div> : null}
  </section>;
  return <DailyManagementStartGate owner={props.dataOwnerUserId} actor={routePermissions?.currentUserId} admin={isAdmin} readOnly={props.readOnly} enabled={props.requireDailyManagementStart} revision={portfolios.revision}>
    <RoutePaymentReviewGate owner={props.dataOwnerUserId} identity={reviewIdentity} scope={scope} config={portfolioConfig} admin={isAdmin} readOnly={props.readOnly} reviewRead={reviewRead}>
    <ReceivablesNavigationGate key={`${identity}:${props.dataOwnerUserId ?? "local"}:${scope}`} owner={props.dataOwnerUserId} actor={routePermissions?.currentUserId} email={routePermissions?.currentUserEmail} portfolio={scope} editable={!props.readOnly}>
    <PortfolioReceivablesV21Page key={`${identity}:${props.dataOwnerUserId ?? "local"}:${scope}:${portfolios.revision}:${sundayActive}`} {...props}
    clients={clients} payments={payments} portfolioScope={scope} portfolioConfig={portfolioConfig} portfolioRevision={portfolios.revision} onOrganizePortfolios={canOrganize ? () => setOrganizing({ status: "loading", groups: [], attempt: 0 }) : undefined}
    defaultContactFilter={sundayActive ? "all" : "morning"}
    sundayControl={<div className="ar-sunday-access" role="group" aria-label="Gestión de toda la cartera">
      <button type="button" aria-pressed={sundayActive} disabled={!sundayAvailable} onClick={() => changeSunday(!sundayActive)}
        title={sundayAvailable ? "Trabajar todos los autos sin dividir por carteras" : "Requiere permiso de editar cuentas por cobrar"}>Gestionar toda la cartera</button>
      <span>{sundayActive ? "Todos los autos · Sin división por carteras" : "Disponible todos los días"}</span>
      {sundayActive && (isAdmin || assigned) ? <button type="button" onClick={() => changeSunday(false)}>{isAdmin ? "Volver a carteras" : "Volver a mi cartera"}</button> : null}
    </div>}
    onPortfolioChange={value => { changeSunday(false); writeReceivablesViewValue(previewKey, value); setPreview({ key: previewKey, scope: value }); }} />
    </ReceivablesNavigationGate>
  </RoutePaymentReviewGate></DailyManagementStartGate>;
}

function PortfolioReceivablesV21Page({
  routePermissions,
  clients,
  payments,
  lateFeeSettings,
  onClientsChange,
  otherChargesRetentionByClient,
  canEditUnitStatus = false,
  onFleetClientStatusSync,
  dataOwnerUserId,
  readOnly = false,
  isPaymentHistoryLoaded = false,
  streetManagementData,
  onStreetManagementPersist,
  portfolioScope,
  portfolioRevision,
  portfolioConfig,
  onOrganizePortfolios,
  onPortfolioChange,
  sundayControl,
  defaultContactFilter = "morning"
}: Props & { portfolioScope: PortfolioScope; portfolioConfig: CollectorPortfolios; portfolioRevision: number; onPortfolioChange: (scope: PortfolioScope) => void; onOrganizePortfolios?: () => void; sundayControl?: import("react").ReactNode; defaultContactFilter?: CollectionContactFilter }) {
  const [now, setNow] = useState<Date>(() => new Date());
  const managementActivity = useManagementActivity();
  const sundayReservation = useSundayUnitReservation();
  const managementDraft = useManagementDraft();
  const automaticRecovery = managementDraft?.automaticRecovery ?? null;
  const automaticRecoveryAttempt = useRef<string | null>(null), recoveryMounted = useRef(false);
  useEffect(() => { recoveryMounted.current = true; return () => { recoveryMounted.current = false; }; }, []);
  const [draftResumeRowId, setDraftResumeRowId] = useState<string | null>(null);
  const [pendingContactDrafts, setPendingContactDrafts] = useState<Record<string, PendingContactDraft>>({});
  const [recoveredRouteDrafts, setRecoveredRouteDrafts] = useState<Record<string, RecoveredRouteDraft>>({});
  const [draftFieldConflicts, setDraftFieldConflicts] = useState<DraftFieldConflict[]>([]);
  const [managementWriteConflict, setManagementWriteConflict] = useState<{ previous:Record<string,CollectionStatusRecord>;records:Record<string,CollectionStatusRecord|null> } | null>(null);
  const persistenceEpochRef = useRef(0);
  const draftUnitRowsRef = useRef(new Map<string,{unitId:string;name:string;status:string}>());
  const managementActivityRef = useRef(managementActivity); managementActivityRef.current = managementActivity;
  const deferredManagementRef = useRef(false);
  const activityPortfolioIdsRef = useRef<ReadonlySet<string>>(new Set());
  const viewStorageKey = receivablesViewKey(dataOwnerUserId, routePermissions?.currentUserId, routePermissions?.currentUserEmail, portfolioScope, getBusinessDateKey(now));
  const completionScopeRef = useRef(viewStorageKey); completionScopeRef.current = viewStorageKey;
  const [localCompletion, setLocalCompletion] = useState<{ id: string; key: string } | null>(null);
  const completedManagementTokensRef = useRef<Record<string, number>>({});
  const completionIntentTokensRef = useRef<Record<string, number>>({});
  const appliedResetRef = useRef((readReceivablesViewValue(viewStorageKey) as { resetId?: string } | null)?.resetId);
  const [savedView] = useState(() => {
    const value = readReceivablesViewValue(viewStorageKey) as { search?: unknown; contactFilter?: unknown } | null;
    return {
      key: viewStorageKey,
      search: typeof value?.search === "string" ? value.search : "",
      contactFilter: typeof value?.contactFilter === "string" && (value.contactFilter === "all" || Object.prototype.hasOwnProperty.call(COLLECTION_CONTACT_FILTER_LABELS, value.contactFilter))
        ? value.contactFilter as CollectionContactFilter : defaultContactFilter
    };
  });
  const [filters, setFilters] = useState<ReceivableFilters>(DEFAULT_RECEIVABLE_FILTERS);
  const [sortField, setSortField] = useState<ReceivableSortField>("unitId");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [selectedDetailRow, setSelectedDetailRow] = useState<ReceivableRow | null>(null);
  const [collectionStatusByClient, setCollectionStatusByClient] = useState<Record<string, CollectionStatusRecord>>({});
  const [dailyContactCloudAttemptsByClient, setDailyContactCloudAttemptsByClient] = useState<Record<string, DailyContactCloudAttempts>>({});
  const [dailyContactSaveStatesByClient, setDailyContactSaveStatesByClient] = useState<Record<string, DailyContactSaveStates>>({});
  const [collectionStatusFilter, setCollectionStatusFilter] = useState<CollectionStatusFilter>("all");
  const [contactNavigationTarget, setContactNavigationTarget] = useState<{ id: string; request: number } | null>(null);
  const [requestedContactFilter, setContactCounterFilter] = useState<CollectionContactFilter>(savedView.contactFilter);
  const [routeTagFilter, setRouteTagFilter] = useState<boolean>(false);
  const [routeReadyFilter, setRouteReadyFilter] = useState<boolean>(false);
  const [whatsAppContactFilter, setWhatsAppContactFilter] = useState<WhatsAppContactFilter>("all");
  const [prioritizeContactTime, setPrioritizeContactTime] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [workflowTab, setWorkflowTab] = useState<ReceivablesWorkflowTab>("management");
  const [essentialSearch, setEssentialSearch] = useState(savedView.search);
  const [essentialSearchDraft, setEssentialSearchDraft] = useState(savedView.search);
  useEffect(() => {
    const resetId = (readReceivablesViewValue(viewStorageKey) as { resetId?: string } | null)?.resetId;
    writeReceivablesViewValue(viewStorageKey, { search: essentialSearch, contactFilter: requestedContactFilter, ...(resetId ? { resetId } : {}) });
  }, [viewStorageKey, essentialSearch, requestedContactFilter]);
  const [essentialPortfolioFilter, setEssentialPortfolioFilter] = useState<EssentialPortfolioFilter>("all");
  const [essentialOperationalFilter, setEssentialOperationalFilter] = useState("all");
  const [essentialManagementFilter, setEssentialManagementFilter] = useState<EssentialManagementFilter>("all");
  const [essentialPriorityLevelFilter, setEssentialPriorityLevelFilter] = useState<EssentialPriorityLevelFilter>("all");
  const [essentialPlanFilter, setEssentialPlanFilter] = useState<EssentialPlanFilter>("all");
  const [essentialInstallmentFilter, setEssentialInstallmentFilter] = useState<EssentialInstallmentFilter>("all");
  const [essentialPaymentDaysFilter, setEssentialPaymentDaysFilter] = useState<EssentialPaymentDaysFilter>("all");
  const [essentialTenureFilter, setEssentialTenureFilter] = useState<EssentialTenureFilter>("all");
  const [essentialContactChecklistFilter, setEssentialContactChecklistFilter] = useState<EssentialContactChecklistFilter>("all");
  const [expectedPaymentAlertFilter, setExpectedPaymentAlertFilter] = useState<ExpectedPaymentAlertFilter>("none");
  const [riskSignalFilter, setRiskSignalFilter] = useState<RiskSignalFilter>("none");
  const viewMode: ReceivablesViewMode = "cartera";
  const [collectionClosuresByDate, setCollectionClosuresByDate] = useState<CollectionClosuresByDate>({});
  const [collectionClosuresLoaded, setCollectionClosuresLoaded] = useState<boolean>(false);
  const [isCollectionClosuresLoading, setIsCollectionClosuresLoading] = useState<boolean>(false);
  const [visibleCollectionCut] = useState<CollectionCutKey | "all">("night");
  const [selectedHistoryDate, setSelectedHistoryDate] = useState<string>("");
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [routeExportMessage, setRouteExportMessage] = useState<string>("");
  const [collectionCutMessage, setCollectionCutMessage] = useState<string | null>(null);
  const [isSavingCollectionCut, setIsSavingCollectionCut] = useState<CollectionCutKey | null>(null);
  const [isClearingCollectionManagement, setIsClearingCollectionManagement] = useState<boolean>(false);
  const [isClearManagementConfirmOpen, setIsClearManagementConfirmOpen] = useState<boolean>(false);
  const [clearManagementConfirmation, setClearManagementConfirmation] = useState<string>("");
  const [clearManagementError, setClearManagementError] = useState<string | null>(null);
  const [isExportConfigOpen, setIsExportConfigOpen] = useState<boolean>(false);
  const [routeExportFormat, setRouteExportFormat] = useState<RouteExportFormat>("jpg");
  const [autoRouteSending, setAutoRouteSending] = useState(false);
  const [autoRouteErrors, setAutoRouteErrors] = useState<Record<string, string>>({});
  const [autoRouteRetry, setAutoRouteRetry] = useState(0);
  const autoRouteAttempted = useRef(new Set<string>());
  const publicationRetries = useRef<ReturnType<typeof createRoutePublicationRetries>>();
  if (!publicationRetries.current) publicationRetries.current = createRoutePublicationRetries(key => {
    autoRouteAttempted.current.delete(key);
    setAutoRouteRetry(value => value + 1);
  });
  const routeManagementRetryAction = useRef<(target: RouteManagementRetryTarget) => boolean>(() => false);
  const routeManagementRetries = useRef<ReturnType<typeof createRouteManagementRetries>>();
  if (!routeManagementRetries.current) routeManagementRetries.current = createRouteManagementRetries(target => routeManagementRetryAction.current(target));
  const autoRouteBusy = useRef(false);
  const [isRouteExportMenuOpen, setIsRouteExportMenuOpen] = useState<boolean>(false);
  const [managementRouteDraft, setManagementRouteDraft] = useState<ManagementRouteDraft | null>(null);
  const [exportFields, setExportFields] = useState<ExportField[]>(INITIAL_EXPORT_FIELDS);
  const [fieldManagementModalClientId, setFieldManagementModalClientId] = useState<string | null>(null);
  const [fieldManagementDraftByClient, setFieldManagementDraftByClient] = useState<
    Record<string, { type: FieldManagementType | ""; amount: string; comment: string }>
  >({});
  const [fieldManagementErrorByClient, setFieldManagementErrorByClient] = useState<Record<string, string>>({});
  const [statusSavingByClient, setStatusSavingByClient] = useState<Record<string, boolean>>({});
  const baseRowsForRoutePublicationRef = useRef<ReceivableRow[]>([]);
  const [confirmedManagement, setConfirmedManagement] = useState<Record<string, CollectionStatusRecord>>({});
  const confirmedManagementRef = useRef<Record<string, CollectionStatusRecord>>({});
  const [managementReadReady, setManagementReadReady] = useState(false);
  const [managementReadError, setManagementReadError] = useState(false);
  const [managementSaveErrors, setManagementSaveErrors] = useState<Record<string, boolean>>({});
  const [visibleUnitId, setVisibleUnitId] = useState<string | null>(null);
  const [visibleUnitCode, setVisibleUnitCode] = useState<string | null>(null);
  const handleVisibleUnitChange = useCallback((clientId: string | null, unitId?: string) => {
    setVisibleUnitId(clientId); setVisibleUnitCode(unitId ?? null);
  }, []);
  const [fleetUnits, setFleetUnits] = useState<ControlUnitRow[]>([]);
  const [fleetUnitsLoaded, setFleetUnitsLoaded] = useState(!dataOwnerUserId);
  const [unitStatusTarget, setUnitStatusTarget] = useState<ReceivableRow | null>(null);
  const [unitStatusDraft, setUnitStatusDraft] = useState<FleetStatus>("activo");
  const [unitStatusSaving, setUnitStatusSaving] = useState(false);
  const [unitStatusError, setUnitStatusError] = useState("");
  const unitStatusSavingRef = useRef(false);
  const mayEditUnitStatus = Boolean(canEditUnitStatus && !readOnly && dataOwnerUserId && onFleetClientStatusSync);
  const [supplementalLastPayments, setSupplementalLastPayments] = useState<Payment[]>([]);
  const [activeRouteItems, setActiveRouteItems] = useState<ActiveRouteItem[]>([]);
  const [activeRouteLoading, setActiveRouteLoading] = useState<boolean>(false);
  const [activeRouteLoadedOwner, setActiveRouteLoadedOwner] = useState<string | null>(null);
  const [activeRouteError, setActiveRouteError] = useState<string>("");
  const [activeRouteMessage, setActiveRouteMessage] = useState<string>("");
  const [publishedRouteAmountDraftByClient, setPublishedRouteAmountDraftByClient] = useState<Record<string, string>>({});
  const [publishedRouteCommentDraftByClient, setPublishedRouteCommentDraftByClient] = useState<Record<string, string>>({});
  const [isPublishedRouteDraftCustomRouteOpen, setIsPublishedRouteDraftCustomRouteOpen] = useState<boolean>(false);
  const [isAddPublishedRouteOpen, setIsAddPublishedRouteOpen] = useState<boolean>(false);
  const [publishedRouteDraft, setPublishedRouteDraft] = useState<{
    clientId: string;
    type: FieldManagementType;
    amount: string;
    comment: string;
    routeAssignment: string;
    urgency: RouteUrgency;
  }>({
    clientId: "",
    type: "solo_cobrar",
    amount: "",
    comment: "",
    routeAssignment: "",
    urgency: "normal"
  });
  const [publishedRouteDraftError, setPublishedRouteDraftError] = useState<string>("");

  const tableScrollRef = useRef<HTMLDivElement>(null);
  const persistStreetTimerRef = useRef<number | null>(null);
  const streetPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastQueuedStreetSnapshotRef = useRef<string>("");
  const lastStreetSnapshotRef = useRef<string>("");
  const streetPersistPendingRef = useRef<boolean>(false);
  const streetManagementLoadedRef = useRef<boolean>(false);
  const optimisticStatusByClientRef = useRef<Record<string, CollectionStatusRecord>>({});
  const activeRouteItemsRef = useRef<ActiveRouteItem[]>([]);
  const activeRouteLoadingRef = useRef(false);
  const activeRouteLoadIdRef = useRef(0);
  const activeRoutePendingDeltasRef = useRef<ActiveRouteDelta[]>([]);
  const activeRouteRevisionRef = useRef(new Map<string, number>());
  const routePublicationScopeRef = useRef(0);
  const saveTokenByClientRef = useRef<Record<string, number>>({});
  const dailyContactSaveTokenRef = useRef<Record<string, number>>({});
  const dailyContactSavedTimerRef = useRef<Record<string, number>>({});
  const dailyContactLoadIdRef = useRef(0);
  const dailyContactRevisionRef = useRef(0);
  const pendingContactsRef = useRef(pendingContactDrafts); pendingContactsRef.current = pendingContactDrafts;
  const contactWritesRef = useRef(new Map<string, Promise<void>>());
  const saveNextBusyRef = useRef(false);
  const managementSaveErrorsRef = useRef(managementSaveErrors); managementSaveErrorsRef.current = managementSaveErrors;
  const draftConflictsRef = useRef(draftFieldConflicts); draftConflictsRef.current = draftFieldConflicts;
  const latestCollectionStatusByClientRef = useRef<Record<string, CollectionStatusRecord>>({});
  latestCollectionStatusByClientRef.current = collectionStatusByClient;
  const streetManagementDataRef = useRef<Record<string, unknown>>(streetManagementData ?? {});
  const paymentSignaturesRef = useRef<Map<string, string>>(new Map(payments.map((payment) => [payment.id, paymentRefreshSignature(payment)])));
  const paymentsByIdRef = useRef<Map<string, Payment>>(new Map(payments.map((payment) => [payment.id, payment])));
  const affectedLatestPaymentTokenRef = useRef<Map<string, number>>(new Map());
  const dataOwnerUserIdRef = useRef(dataOwnerUserId);
  const onStreetManagementPersistRef = useRef(onStreetManagementPersist);
  dataOwnerUserIdRef.current = dataOwnerUserId;
  onStreetManagementPersistRef.current = onStreetManagementPersist;

  useEffect(() => {
    const timerId = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timerId);
  }, []);

  useEffect(() => {
    activeRouteItemsRef.current = activeRouteItems;
  }, [activeRouteItems]);

  const applyStreetManagementData = useCallback((rawData: Record<string, unknown>, confirmed = true): void => {
    const parsed = parseCollectionStatusMapFromStorage(JSON.stringify(rawData ?? {}));
    const merged = mergeRemoteManagement(confirmedManagementRef.current, latestCollectionStatusByClientRef.current, parsed);
    if (confirmed) {
      confirmedManagementRef.current = merged.confirmed;
      setConfirmedManagement(merged.confirmed);
      setManagementReadReady(true);
    }
    latestCollectionStatusByClientRef.current = merged.records;
    setCollectionStatusByClient(merged.records);
    lastStreetSnapshotRef.current = stableSerialize(merged.confirmed);
    streetManagementLoadedRef.current = true;
  }, []);

  const applyStreetManagementItemPayload = useCallback((payload: unknown): void => {
    const event = payload && typeof payload === "object"
      ? payload as { eventType?: unknown; new?: unknown; old?: unknown }
      : null;
    const eventType = typeof event?.eventType === "string" ? event.eventType : "";
    const row = (eventType === "DELETE" ? event?.old : event?.new) as { client_id?: unknown; data?: unknown } | undefined;
    const clientId = typeof row?.client_id === "string" ? row.client_id : "";
    if (!clientId) return;
    const confirmed = { ...confirmedManagementRef.current };
    if (clientId === "__clearedAt") {
      for (const id of Object.keys(confirmed)) delete confirmed[id];
    } else {
      const parsed = eventType === "DELETE" ? {} : parseCollectionStatusMapFromStorage(JSON.stringify({ [clientId]: row?.data }));
      if (parsed[clientId]) confirmed[clientId] = parsed[clientId]; else delete confirmed[clientId];
    }
    const merged = mergeRemoteManagement(confirmedManagementRef.current, latestCollectionStatusByClientRef.current, confirmed);
    confirmedManagementRef.current = merged.confirmed;
    setConfirmedManagement(merged.confirmed);
    setManagementReadReady(true);
    latestCollectionStatusByClientRef.current = merged.records;
    setCollectionStatusByClient(merged.records);
    lastStreetSnapshotRef.current = stableSerialize(merged.confirmed);
    streetManagementLoadedRef.current = true;
  }, []);

  useEffect(() => {
    streetManagementDataRef.current = streetManagementData ?? {};
    if (!dataOwnerUserId) applyStreetManagementData(streetManagementDataRef.current);
  }, [applyStreetManagementData, dataOwnerUserId, streetManagementData]);

  useEffect(() => {
    streetManagementLoadedRef.current = false;
    streetPersistPendingRef.current = false;
    lastStreetSnapshotRef.current = "";
    confirmedManagementRef.current = {};
    setConfirmedManagement({});
    setManagementReadReady(false);
    setManagementSaveErrors({});
    setVisibleUnitId(null);
    setVisibleUnitCode(null);
    setCollectionStatusByClient({});
  }, [dataOwnerUserId]);

  const loadStreetManagementFromCloud = useCallback(async (force = false): Promise<void> => {
    if (!force && managementActivityRef.current?.isProtected()) { deferredManagementRef.current = true; return; }
    setManagementReadError(false);
    if (!dataOwnerUserId) {
      applyStreetManagementData(streetManagementDataRef.current);
      return;
    }
    try {
      const cloudData = await measureReceivablesAsync(
        "street management load",
        () => loadCloudStreetManagement(dataOwnerUserId)
      );
      if (!force && managementActivityRef.current?.isProtected()) { deferredManagementRef.current = true; return; }
      applyStreetManagementData(cloudData);
    } catch (error) {
      if (!force && managementActivityRef.current?.isProtected()) { deferredManagementRef.current = true; return; }
      console.error("No se pudo cargar gestion de cobranza desde nube.", error);
      setManagementReadReady(false);
      setManagementReadError(true);
      // A failed read is not a local edit. Replacing the visible records with
      // an older app snapshot leaves the confirmed baseline unchanged; the
      // next successful read would preserve that fallback as dirty work and
      // autosave removals of already confirmed checks across the portfolio.
      // Keep both confirmed data and unfinished edits until a read succeeds.
    }
  }, [applyStreetManagementData, dataOwnerUserId]);

  const loadActiveRouteFromCloud = useCallback(async (): Promise<void> => {
    const loadId = ++activeRouteLoadIdRef.current;
    activeRoutePendingDeltasRef.current = [];
    if (!dataOwnerUserId) {
      activeRouteLoadingRef.current = false;
      setActiveRouteItems([]);
      activeRouteItemsRef.current = [];
      setActiveRouteLoading(false);
      setActiveRouteError("");
      return;
    }
    activeRouteLoadingRef.current = true;
    setActiveRouteLoading(true);
    setActiveRouteError("");
    try {
      const loadedRows = await measureReceivablesAsync(
        "active route load",
        () => loadCloudActiveRouteItems(dataOwnerUserId)
      );
      if (loadId !== activeRouteLoadIdRef.current) return;
      const rows = activeRoutePendingDeltasRef.current.reduce(applyActiveRouteDelta, loadedRows);
      setActiveRouteItems(rows);
      setActiveRouteLoadedOwner(dataOwnerUserId);
      activeRouteItemsRef.current = rows;
      setPublishedRouteAmountDraftByClient((current) => {
        const visibleClientIds = new Set(rows.map((item) => item.clientId));
        const next: Record<string, string> = {};
        for (const [clientId, draft] of Object.entries(current)) {
          if (visibleClientIds.has(clientId)) next[clientId] = draft;
        }
        return next;
      });
      setPublishedRouteCommentDraftByClient((current) => {
        const visibleClientIds = new Set(rows.map((item) => item.clientId));
        const next: Record<string, string> = {};
        for (const [clientId, draft] of Object.entries(current)) {
          if (visibleClientIds.has(clientId)) next[clientId] = draft;
        }
        return next;
      });
    } catch (error) {
      if (loadId !== activeRouteLoadIdRef.current) return;
      console.error("No se pudo cargar la ruta en calle.", error);
      setActiveRouteError("No se pudo cargar la Ruta en calle.");
    } finally {
      if (loadId === activeRouteLoadIdRef.current) {
        activeRoutePendingDeltasRef.current = [];
        activeRouteLoadingRef.current = false;
        setActiveRouteLoading(false);
      }
    }
  }, [dataOwnerUserId]);

  useEffect(() => {
    void loadStreetManagementFromCloud();
  }, [loadStreetManagementFromCloud]);

  useEffect(() => {
    void loadActiveRouteFromCloud();
  }, [loadActiveRouteFromCloud]);

  useEffect(() => {
    if (!dataOwnerUserId) {
      setFleetUnits([]);
      setFleetUnitsLoaded(true);
      return;
    }
    let cancelled = false;
    setFleetUnitsLoaded(false);
    measureReceivablesAsync("fleet units load", () => loadControlUnits(dataOwnerUserId))
      .then((rows) => {
        if (!cancelled) { setFleetUnits(rows); setFleetUnitsLoaded(true); }
      })
      .catch((error) => {
        console.error("No se pudo cargar la flota para cuentas por cobrar.", error);
        if (!cancelled) { setFleetUnits([]); setFleetUnitsLoaded(true); }
      });
    return () => {
      cancelled = true;
    };
  }, [dataOwnerUserId]);

  const enqueueStreetManagementPersist = useCallback((
    nextSnapshot: Record<string, CollectionStatusRecord>,
    serialized: string,
    ownerUserId: string | null | undefined,
    localPersist: Props["onStreetManagementPersist"]
  ): Promise<void> => {
    const queueKey = `${ownerUserId ?? "local"}:${serialized}`;
    if (serialized === stableSerialize(confirmedManagementRef.current) || queueKey === lastQueuedStreetSnapshotRef.current) {
      return streetPersistQueueRef.current;
    }
    lastQueuedStreetSnapshotRef.current = queueKey;
    streetPersistPendingRef.current = true;
    const saveTokenSnapshot = { ...saveTokenByClientRef.current };
    const intentBase = { ...confirmedManagementRef.current };
    const completionScope = completionScopeRef.current;
    const persistenceEpoch = persistenceEpochRef.current;
    const run = async (): Promise<void> => {
      if(persistenceEpoch!==persistenceEpochRef.current)return;
      let persisted = false;
      const previousSnapshot = confirmedManagementRef.current;
      let appliedSnapshot = nextSnapshot;
      let publishedRoute: ActiveRouteItem | null = null;
      const retryRevisions: Array<[string, string]> = Object.entries(nextSnapshot).flatMap(([id, record]) => {
        const row = baseRowsForRoutePublicationRef.current.find(row => row.id === id);
        if (!record.isRouteTagged || !hasRouteReleaseAmount(record) || !record.routeAssignment?.trim()
          || stableEqual(previousSnapshot[id], record) || !row || !hasActiveOperationalClient(row)
          || portfolioScope !== "all" && !activityPortfolioIdsRef.current.has(id)
          || routeRemovalBlocksRecord(record, activeRouteItemsRef.current.find(item => item.clientId === id))) return [];
        return [[id, record.updatedAt] as [string, string]];
      });
      const routeRetryTarget: RouteManagementRetryTarget | null = ownerUserId && retryRevisions.length
        ? { owner: ownerUserId, epoch: persistenceEpoch, revisions: retryRevisions } : null;
      try {
        if (ownerUserId) {
          const activity = managementActivityRef.current;
          if (activity) {
            const session = await activity.ensure();
            const scoped = (value: Record<string, unknown>) => portfolioScope === "all" ? value
              : Object.fromEntries(Object.entries(value).filter(([id]) => activityPortfolioIdsRef.current.has(id)));
            const intended={...previousSnapshot};
            for(const id of new Set([...Object.keys(intentBase),...Object.keys(nextSnapshot)])){
              const operations=draftOperations((intentBase[id]??{}) as Record<string,unknown>,(nextSnapshot[id]??{}) as Record<string,unknown>);
              if(!operations.length)continue;
              if(!nextSnapshot[id])delete intended[id];
              else intended[id]=applyDraftOperations((previousSnapshot[id]??{}) as Record<string,unknown>,operations,true) as CollectionStatusRecord;
            }
            const publications = Object.entries(intended).flatMap(([clientId, record]) => {
              if (!record.isRouteTagged || !hasRouteReleaseAmount(record) || !record.routeAssignment?.trim()
                || stableEqual(previousSnapshot[clientId], record)
                || activeRouteItemsRef.current.some(item => item.clientId === clientId && !item.removedAt)) return [];
              const row = baseRowsForRoutePublicationRef.current.find(row => row.id === clientId);
              if (!row || !hasActiveOperationalClient(row)) return [];
              const existing = activeRouteItemsRef.current.find(item => item.clientId === clientId);
              if (routeRemovalBlocksRecord(record, existing)) return [];
              const item = buildActiveRouteItem(row, record, new Date().toISOString());
              return item ? [{ item, expectedUpdatedAt: record.updatedAt }] : [];
            });
            const publicationRevisions = new Map(publications.map(({item}) => [item.clientId, {
              revision: activeRouteRevisionRef.current.get(item.clientId) ?? 0,
              before: activeRouteItemsRef.current.find(row => row.clientId === item.clientId)
            }]));
            const result=await saveProtectedManagement(
              session, scoped(previousSnapshot), scoped(intended),
              publications.map(({item,expectedUpdatedAt}) => ({item: item as unknown as Record<string,unknown>,expectedUpdatedAt}))
            );
            if (persistenceEpoch !== persistenceEpochRef.current || ownerUserId !== dataOwnerUserIdRef.current) return;
            const applied=result.applied;
            appliedSnapshot={...intended};for(const[id,value]of Object.entries(applied))if(Object.prototype.hasOwnProperty.call(intended,id)||Object.prototype.hasOwnProperty.call(previousSnapshot,id)){
              if(value&&typeof value==="object")appliedSnapshot[id]=value as CollectionStatusRecord;else if(value===null)delete appliedSnapshot[id];
            }
            const confirmations = result.routeConfirmations ?? (result.routeConfirmation ? [result.routeConfirmation] : []);
            for (const preparation of publications) {
              const confirmation = confirmations.find(value => value && typeof value === "object"
                && (value as Record<string, unknown>).client_id === preparation.item.clientId);
              const delta = routePublicationConfirmation(confirmation, preparation.item.clientId, preparation.item.unitId);
              const captured = publicationRevisions.get(delta.clientId)!;
              if (captured.revision === (activeRouteRevisionRef.current.get(delta.clientId) ?? 0)
                && activeRouteItemsRef.current.find(item => item.clientId === delta.clientId) === captured.before) {
                activeRouteRevisionRef.current.set(delta.clientId, captured.revision + 1);
                if(activeRouteLoadingRef.current) activeRoutePendingDeltasRef.current.push(delta);
                activeRouteItemsRef.current = applyActiveRouteDelta(activeRouteItemsRef.current, delta);
                setActiveRouteItems(activeRouteItemsRef.current);
              }
              if(activeRouteItemsRef.current.some(item => item.clientId === delta.clientId && !item.removedAt)) publishedRoute = delta.item;
            }
            setCollectionStatusByClient(current=>{
              const updated={...current};
              for(const id of new Set([...Object.keys(previousSnapshot),...Object.keys(appliedSnapshot)])){
                if(!Object.prototype.hasOwnProperty.call(applied,id))continue;
                const newer=draftOperations((nextSnapshot[id]??{}) as Record<string,unknown>,(current[id]??{}) as Record<string,unknown>);
                if(appliedSnapshot[id])updated[id]=applyDraftOperations(appliedSnapshot[id] as unknown as Record<string,unknown>,newer,true) as CollectionStatusRecord;
                else if(!newer.length)delete updated[id];
              }
              return updated;
            });
          } else await syncCloudStreetManagementDelta(
            ownerUserId,
            previousSnapshot as Record<string, unknown>,
            nextSnapshot as Record<string, unknown>
          );
          persisted = true;
        } else if (localPersist) {
          persisted = (await localPersist(nextSnapshot as Record<string, unknown>)) !== false;
        } else {
          persisted = true;
        }
        if (!persisted) throw new Error("El guardado de la gestión no fue confirmado.");
        lastStreetSnapshotRef.current = stableSerialize(appliedSnapshot);
        const confirmed = { ...confirmedManagementRef.current };
        for (const clientId of new Set([...Object.keys(previousSnapshot), ...Object.keys(appliedSnapshot)])) {
          if (stableEqual(previousSnapshot[clientId],appliedSnapshot[clientId])) continue;
          if (appliedSnapshot[clientId]) confirmed[clientId] = appliedSnapshot[clientId]; else delete confirmed[clientId];
        }
        confirmedManagementRef.current = confirmed;
        setConfirmedManagement(confirmed);
        if(publishedRoute) setRouteExportMessage(`${publishedRoute.unitId} · Enviada a ruta.`);
        const finishedTokens = Object.keys(saveTokenSnapshot).filter(id => completionIntentTokensRef.current[id] === saveTokenSnapshot[id]
          && saveTokenByClientRef.current[id] === saveTokenSnapshot[id]
          && saveTokenSnapshot[id] > (completedManagementTokensRef.current[id] ?? 0)
          && !stableEqual(previousSnapshot[id],nextSnapshot[id]));
        for (const id of finishedTokens) completedManagementTokensRef.current[id] = saveTokenSnapshot[id];
        if (completionScope === completionScopeRef.current && finishedTokens.length) {
          setLocalCompletion({ id: crypto.randomUUID(), key: completionScope });
        }
        setManagementSaveErrors(current => {
          const next = { ...current };
          for (const [id, token] of Object.entries(saveTokenSnapshot)) if (saveTokenByClientRef.current[id] === token) delete next[id];
          return next;
        });
        if (routeRetryTarget) {
          routeManagementRetries.current?.confirmed(routeRetryTarget);
          setCollectionCutMessage(current => current === "No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente." ? null : current);
        }
      } catch (error) {
        if (routeRetryTarget) routeManagementRetries.current?.failed(routeRetryTarget, error);
        if((error as {code?:string})?.code==="CXC_WRITE_CONFLICT" && ownerUserId===dataOwnerUserIdRef.current){
          persistenceEpochRef.current++;lastQueuedStreetSnapshotRef.current="";if(persistStreetTimerRef.current)window.clearTimeout(persistStreetTimerRef.current);persistStreetTimerRef.current=null;
          setManagementWriteConflict({previous:previousSnapshot,records:(error as unknown as {records:Record<string,CollectionStatusRecord|null>}).records});
          return;
        }
        console.error("No se pudo guardar la gestion de cobranza.", error);
        setCollectionCutMessage("No se pudo guardar la gestion de cobranza. Revisa la conexion e intenta nuevamente.");
        setManagementSaveErrors(current => {
          const next = { ...current };
          for (const [id, token] of Object.entries(saveTokenSnapshot)) if (saveTokenByClientRef.current[id] === token) next[id] = true;
          return next;
        });
      } finally {
        if (lastQueuedStreetSnapshotRef.current === queueKey) lastQueuedStreetSnapshotRef.current = "";
        const latestSerialized = stableSerialize(latestCollectionStatusByClientRef.current);
        if (persisted && (latestSerialized === serialized || latestSerialized === lastStreetSnapshotRef.current)) {
          streetPersistPendingRef.current = false;
        }
        setStatusSavingByClient((current) => {
          const next = { ...current };
          for (const [clientId, token] of Object.entries(saveTokenSnapshot)) {
            if (saveTokenByClientRef.current[clientId] === token) next[clientId] = false;
          }
          return next;
        });
      }
    };
    const queued = streetPersistQueueRef.current.catch(() => undefined).then(run);
    streetPersistQueueRef.current = queued;
    return queued;
  }, []);

  const flushStreetManagementPersist = useCallback((): void => {
    if (!streetPersistPendingRef.current) return;
    if (persistStreetTimerRef.current) {
      window.clearTimeout(persistStreetTimerRef.current);
      persistStreetTimerRef.current = null;
    }
    const latestSnapshot = latestCollectionStatusByClientRef.current;
    const serialized = stableSerialize(latestSnapshot);
    if (serialized === stableSerialize(confirmedManagementRef.current)) {
      streetPersistPendingRef.current = false;
      return;
    }
    void enqueueStreetManagementPersist(
      latestSnapshot,
      serialized,
      dataOwnerUserIdRef.current,
      onStreetManagementPersistRef.current
    );
  }, [enqueueStreetManagementPersist]);

  routeManagementRetryAction.current = target => {
    if (target.owner !== dataOwnerUserIdRef.current || target.epoch !== persistenceEpochRef.current
      || readOnly || isClearingCollectionManagement || managementWriteConflict) return false;
    for (const [id, revision] of target.revisions) {
      const record = latestCollectionStatusByClientRef.current[id];
      const row = baseRowsForRoutePublicationRef.current.find(row => row.id === id);
      if (!record || record.updatedAt !== revision || !record.isRouteTagged || !hasRouteReleaseAmount(record)
        || !record.routeAssignment?.trim() || !row || !hasActiveOperationalClient(row)
        || routeRemovalBlocksRecord(record, activeRouteItemsRef.current.find(item => item.clientId === id))) return false;
      if (sundayReservation?.enabled && !sundayReservation.owns(row.unitId)) {
        if (sundayReservation.target?.clientId !== id) return false;
        routeManagementRetries.current?.failed(target, { code: "08006", message: "Waiting for the unit connection" });
        return true;
      }
    }
    flushStreetManagementPersist();
    return true;
  };
  useEffect(() => () => routeManagementRetries.current?.clear(), [dataOwnerUserId, readOnly]);

  useEffect(() => {
    const serialized = stableSerialize(collectionStatusByClient);
    latestCollectionStatusByClientRef.current = collectionStatusByClient;
    if (!managementReadReady || managementWriteConflict) return;
    if (serialized === stableSerialize(confirmedManagementRef.current)) return;
    streetPersistPendingRef.current = true;
    if (persistStreetTimerRef.current) window.clearTimeout(persistStreetTimerRef.current);
    // An explicit, complete route preparation bypasses the ordinary edit
    // debounce and is saved together with its route publication.
    const hasPreparedRouteToSave = Object.entries(collectionStatusByClient).some(([clientId, record]) => (
      record.isRouteTagged && hasRouteReleaseAmount(record) && !!record.routeAssignment?.trim()
      && record.updatedAt !== confirmedManagementRef.current[clientId]?.updatedAt
      && !activeRouteItemsRef.current.some(item => item.clientId === clientId && !item.removedAt)
    ));
    if (hasPreparedRouteToSave) {
      persistStreetTimerRef.current = null;
      void enqueueStreetManagementPersist(
        collectionStatusByClient,
        serialized,
        dataOwnerUserId,
        onStreetManagementPersist
      );
      return;
    }
    persistStreetTimerRef.current = window.setTimeout(() => {
      persistStreetTimerRef.current = null;
      void enqueueStreetManagementPersist(
        collectionStatusByClient,
        serialized,
        dataOwnerUserId,
        onStreetManagementPersist
      );
    }, STREET_MANAGEMENT_SAVE_DEBOUNCE_MS);
  }, [collectionStatusByClient, dataOwnerUserId, managementReadReady, managementWriteConflict, enqueueStreetManagementPersist, onStreetManagementPersist]);

  useEffect(() => {
    const flushWhenHidden = (): void => {
      if (document.visibilityState === "hidden") flushStreetManagementPersist();
    };
    window.addEventListener("pagehide", flushStreetManagementPersist);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushStreetManagementPersist);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      flushStreetManagementPersist();
    };
  }, [flushStreetManagementPersist]);

  const loadCollectionClosuresFromCloud = useCallback(async (): Promise<void> => {
    if (!dataOwnerUserId) {
      setCollectionClosuresByDate({});
      setCollectionClosuresLoaded(false);
      return;
    }
    setIsCollectionClosuresLoading(true);
    try {
      const rows = await measureReceivablesAsync(
        "collection closures load",
        () => loadCloudCollectionClosures(dataOwnerUserId)
      );
      setCollectionClosuresByDate(rows as CollectionClosuresByDate);
      setCollectionClosuresLoaded(true);
    } catch (error) {
      console.error("No se pudo cargar historial de cierres de cobranza.", error);
    } finally {
      setIsCollectionClosuresLoading(false);
    }
  }, [dataOwnerUserId]);

  useEffect(() => {
    if (!dataOwnerUserId) {
      setCollectionClosuresByDate({});
      setCollectionClosuresLoaded(false);
      return;
    }
    if (collectionClosuresLoaded) return;
    void loadCollectionClosuresFromCloud();
  }, [collectionClosuresLoaded, dataOwnerUserId, loadCollectionClosuresFromCloud]);

  useEffect(() => {
    if (!dataOwnerUserId || !supabase || !collectionClosuresLoaded) return;
    const client = supabase;
    const channel = client
      .channel(`collection-closures-live-${dataOwnerUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "collection_closures_cloud", filter: `user_id=eq.${dataOwnerUserId}` }, (payload) => {
        const nextData = (payload.new as { data?: unknown } | null)?.data;
        if (nextData && typeof nextData === "object" && !Array.isArray(nextData)) {
          setCollectionClosuresByDate(nextData as CollectionClosuresByDate);
          setCollectionClosuresLoaded(true);
          return;
        }
        void loadCollectionClosuresFromCloud();
      })
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [collectionClosuresLoaded, dataOwnerUserId, loadCollectionClosuresFromCloud]);

  useEffect(() => {
    if (!dataOwnerUserId || !supabase) return;
    const client = supabase;
    const channel = client
      .channel(`street-management-items-live-${dataOwnerUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "street_management_items_cloud", filter: `user_id=eq.${dataOwnerUserId}` }, (payload) => {
        if (managementActivityRef.current?.isProtected()) { deferredManagementRef.current = true; return; }
        applyStreetManagementItemPayload(payload);
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        void loadStreetManagementFromCloud();
      });
    return () => {
      void client.removeChannel(channel);
    };
  }, [applyStreetManagementItemPayload, dataOwnerUserId, loadStreetManagementFromCloud]);

  useEffect(() => {
    if (!dataOwnerUserId || !supabase) return;
    const client = supabase;
    const channel = client
      .channel(`active-route-items-live-${dataOwnerUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "active_route_items_cloud", filter: `user_id=eq.${dataOwnerUserId}` }, (payload) => {
        const delta = activeRouteDeltaFromPayload(payload);
        if (!delta) {
          void loadActiveRouteFromCloud();
          return;
        }
        activeRouteRevisionRef.current.set(delta.clientId, (activeRouteRevisionRef.current.get(delta.clientId) ?? 0) + 1);
        if (activeRouteLoadingRef.current) activeRoutePendingDeltasRef.current.push(delta);
        activeRouteItemsRef.current = applyActiveRouteDelta(activeRouteItemsRef.current, delta);
        setActiveRouteItems(activeRouteItemsRef.current);
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        void loadActiveRouteFromCloud();
      });
    return () => {
      void client.removeChannel(channel);
    };
  }, [dataOwnerUserId, loadActiveRouteFromCloud]);

  useEffect(() => {
    const historyDates = getCollectionClosureDateKeys(collectionClosuresByDate);
    if (historyDates.length === 0) {
      setSelectedHistoryDate("");
      return;
    }
    if (!selectedHistoryDate || !collectionClosuresByDate[selectedHistoryDate]) {
      setSelectedHistoryDate(historyDates[0]);
    }
  }, [collectionClosuresByDate, selectedHistoryDate]);

  const todayDateKey = useMemo(() => getBusinessDateKey(now), [now]);
  const contactReadKey = `${dataOwnerUserId ?? "local"}:${todayDateKey}`;
  const [contactReadState, setContactReadState] = useState({ key: "", status: "loading" });
  const contactsReady = !dataOwnerUserId || (contactReadState.key === contactReadKey && contactReadState.status === "ready");

  const applyDailyContactCloudAttempt = useCallback((attempt: CloudDailyContactAttempt): void => {
    dailyContactRevisionRef.current++;
    setDailyContactCloudAttemptsByClient((current) => ({
      ...current,
      [attempt.clientId]: {
        ...(current[attempt.clientId] ?? {}),
        [attempt.shift]: { result: attempt.result, updatedAt: attempt.updatedAt }
      }
    }));
  }, []);

  const loadDailyContactAttemptsFromCloud = useCallback(async (refresh = false, deferIfEditing = false): Promise<void> => {
    const loadId = ++dailyContactLoadIdRef.current;
    const revision = dailyContactRevisionRef.current;
    const deferRead = () => deferIfEditing && (managementActivityRef.current?.isProtected() || revision !== dailyContactRevisionRef.current);
    if (!dataOwnerUserId) {
      setDailyContactCloudAttemptsByClient({});
      return;
    }
    setContactReadState(current => current.key === `${dataOwnerUserId}:${todayDateKey}` && current.status === "ready" ? current : { key: `${dataOwnerUserId}:${todayDateKey}`, status: "loading" });
    try {
      const attempts = await measureReceivablesAsync(
        "daily contact attempts load",
        () => loadCloudDailyContactAttempts(dataOwnerUserId, todayDateKey, refresh)
      );
      if (deferRead()) { deferredManagementRef.current = true; return; }
      const grouped: Record<string, DailyContactCloudAttempts> = {};
      for (const attempt of attempts) {
        grouped[attempt.clientId] = {
          ...(grouped[attempt.clientId] ?? {}),
          [attempt.shift]: { result: attempt.result, updatedAt: attempt.updatedAt }
        };
      }
      if (loadId !== dailyContactLoadIdRef.current) return;
      setDailyContactCloudAttemptsByClient(grouped);
      setContactReadState({ key: `${dataOwnerUserId}:${todayDateKey}`, status: "ready" });
    } catch (error) {
      if (deferRead()) { deferredManagementRef.current = true; return; }
      if (loadId === dailyContactLoadIdRef.current) setContactReadState({ key: `${dataOwnerUserId}:${todayDateKey}`, status: "error" });
      throw error;
    }
  }, [dataOwnerUserId, todayDateKey]);

  useEffect(() => {
    for (const timerId of Object.values(dailyContactSavedTimerRef.current)) window.clearTimeout(timerId);
    dailyContactSavedTimerRef.current = {};
    dailyContactSaveTokenRef.current = {};
    setDailyContactCloudAttemptsByClient({});
    setDailyContactSaveStatesByClient({});
    let cancelled = false;
    if (!dataOwnerUserId) return () => undefined;
    void loadDailyContactAttemptsFromCloud(true).catch((error) => {
      if (cancelled) return;
      console.error("No se pudo cargar el checklist de contacto desde la nube.", error);
      setCollectionCutMessage("No se pudo cargar el checklist de contacto desde la nube.");
    });
    return () => {
      cancelled = true;
      dailyContactLoadIdRef.current += 1;
      for (const timerId of Object.values(dailyContactSavedTimerRef.current)) window.clearTimeout(timerId);
      dailyContactSavedTimerRef.current = {};
    };
  }, [dataOwnerUserId, loadDailyContactAttemptsFromCloud, todayDateKey]);

  useEffect(() => {
    if (!dataOwnerUserId) return;
    if (isLocalContactCopy()) {
      const update = () => { void loadDailyContactAttemptsFromCloud().catch(() => setCollectionCutMessage("No se pudieron cargar los checks de la copia local.")); };
      const refresh = () => { void loadDailyContactAttemptsFromCloud(true).catch(() => setCollectionCutMessage("No se pudieron actualizar los checks del original. Tus cambios locales se conservaron.")); };
      window.addEventListener(CONTACT_COPY_CHANGED, update); window.addEventListener("storage", update);
      window.addEventListener("focus", refresh); window.addEventListener("online", refresh);
      const poll = window.setInterval(refresh, 60_000);
      const channel = supabase?.channel(`cxc-v21-contact-copy:${dataOwnerUserId}:${todayDateKey}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "daily_contact_attempts_cloud", filter: `user_id=eq.${dataOwnerUserId}` }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "street_management_items_cloud", filter: `user_id=eq.${dataOwnerUserId}` }, refresh)
        .subscribe();
      return () => {
        window.removeEventListener(CONTACT_COPY_CHANGED, update); window.removeEventListener("storage", update);
        window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); window.clearInterval(poll);
        if (channel) void supabase?.removeChannel(channel);
      };
    }
    if (!supabase) return;
    const client = supabase;
    const channel = client
      .channel(`daily-contact-attempts-live-${dataOwnerUserId}-${todayDateKey}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "daily_contact_attempts_cloud",
        filter: `user_id=eq.${dataOwnerUserId}`
      }, (payload) => {
        const eventType = typeof payload.eventType === "string" ? payload.eventType : "";
        const rawRow = eventType === "DELETE" ? payload.old : payload.new;
        const attempt = cloudDailyContactAttemptFromRow(rawRow);
        if (!attempt || attempt.contactDate !== todayDateKey) return;
        if (eventType !== "DELETE") {
          applyDailyContactCloudAttempt(attempt);
          return;
        }
        dailyContactRevisionRef.current++;
        setDailyContactCloudAttemptsByClient((current) => {
          const clientAttempts = { ...(current[attempt.clientId] ?? {}) };
          delete clientAttempts[attempt.shift];
          const next = { ...current };
          if (Object.keys(clientAttempts).length > 0) next[attempt.clientId] = clientAttempts;
          else delete next[attempt.clientId];
          return next;
        });
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (managementActivityRef.current?.isProtected()) { deferredManagementRef.current = true; return; }
        void loadDailyContactAttemptsFromCloud(false, true).catch(() => undefined);
      });
    return () => {
      void client.removeChannel(channel);
    };
  }, [applyDailyContactCloudAttempt, dataOwnerUserId, loadDailyContactAttemptsFromCloud, todayDateKey]);

  useEffect(() => {
    if (!dataOwnerUserId || !supabase || isLocalContactCopy()) return;
    // Realtime can miss changes while a device sleeps or reconnects. Keep
    // confirmed data fresh without replacing an unfinished local management.
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadStreetManagementFromCloud();
      if (managementActivityRef.current?.isProtected()) deferredManagementRef.current = true;
      else void loadDailyContactAttemptsFromCloud(true, true).catch(() => undefined);
      void loadActiveRouteFromCloud();
    };
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
    };
  }, [dataOwnerUserId, loadStreetManagementFromCloud, loadDailyContactAttemptsFromCloud, loadActiveRouteFromCloud]);

  const receivablesDate = useMemo(() => dateFromDateKey(todayDateKey, now), [now, todayDateKey]);
  const receivablesDateLabel = useMemo(() => formatDate(receivablesDate), [receivablesDate]);
  const receivablePayments = useMemo(() => {
    if (supplementalLastPayments.length === 0) return payments;
    const byId = new Map<string, Payment>();
    for (const payment of payments) byId.set(payment.id, payment);
    for (const payment of supplementalLastPayments) {
      if (!byId.has(payment.id)) byId.set(payment.id, payment);
    }
    return [...byId.values()];
  }, [payments, supplementalLastPayments]);

  const activeReceivableLookupTargets = useMemo(() => clients
    .filter((client) => client.status !== "archivado" && !client.archivedAt)
    .map((client) => ({
      clientId: client.id,
      unitId: client.unitId,
      name: client.name,
      cedula: client.cedula
    })), [clients]);
  const activeReceivableLookupIdentityKey = JSON.stringify(activeReceivableLookupTargets);
  const agingPaymentsKey = `${dataOwnerUserId ?? "local"}:${activeReceivableLookupIdentityKey}`;
  const [agingPaymentsLoad, setAgingPaymentsLoad] = useState<{ key: string; status: "loading" | "ready" | "error" }>({ key: "", status: "loading" });
  const [agingPaymentsRetry, setAgingPaymentsRetry] = useState(0);

  const baseRows = useMemo(() => {
    const rows = !dataOwnerUserId && clients.length === 0 ? createMockReceivableRows(receivablesDate) : measureReceivablesSync(
      "ledger calculation",
      () => buildReceivableRows(clients, receivablePayments, receivablesDate, fleetUnits)
    );
    return rows.filter(row => normalizeReviewValue(row.operationalStatus ?? "activo") !== "archivado" && unitInPortfolio(row.unitId, portfolioScope, portfolioConfig));
  }, [clients, dataOwnerUserId, fleetUnits, portfolioScope, portfolioConfig, receivablePayments, receivablesDate]);
  baseRowsForRoutePublicationRef.current = baseRows;
  const portfolioClientIds = useMemo(() => new Set(baseRows.map(row => row.id)), [baseRows]);
  activityPortfolioIdsRef.current = portfolioClientIds;
  draftUnitRowsRef.current = new Map(baseRows.map(row=>[row.id,{unitId:row.unitId,name:row.name,status:row.operationalStatus ?? "activo"}]));
  useLayoutEffect(()=>{
    if(!managementWriteConflict)return;
    const fresh={...confirmedManagementRef.current};for(const[id,value]of Object.entries(managementWriteConflict.records)){if(value)fresh[id]=value;else delete fresh[id];}
    const changes=Object.fromEntries(Object.keys(managementWriteConflict.records).map(id=>[id,draftOperations((managementWriteConflict.previous[id]??{}) as Record<string,unknown>,(collectionStatusByClient[id]??{}) as Record<string,unknown>)]));
    const restored=recoverReceivablesRecords(fresh,changes,draftUnitRowsRef.current);
    confirmedManagementRef.current=fresh;setConfirmedManagement(fresh);setCollectionStatusByClient(restored.records);latestCollectionStatusByClientRef.current=restored.records;
    setStatusSavingByClient({});for(const id of restored.changed)markClientStatusAsSaving(id);
    setDraftFieldConflicts(current=>[...current.filter(old=>!restored.conflicts.some(next=>next.clientId===old.clientId&&next.operation.path.join()===old.operation.path.join())),...restored.conflicts]);
    setRecoveredRouteDrafts(current=>({...current,...restored.routes}));setManagementSaveErrors({});setManagementWriteConflict(null);
    setCollectionCutMessage("Otro equipo cambió la gestión. Tus cambios pendientes están conservados; revisa las versiones disponibles.");
  },[managementWriteConflict,collectionStatusByClient]);

  function canManageSundayClient(clientId: string): boolean {
    if (!sundayReservation?.enabled) return true;
    const row = baseRows.find(item => item.id === clientId);
    if (row && sundayReservation.owns(row.unitId)) return true;
    const holder = row ? sundayReservation.forUnit(row.unitId) : undefined;
    setCollectionCutMessage(holder ? holder.collector_name + " está gestionando este auto. Puedes consultar otro." : "Preparando la gestión de este auto. Espera un momento.");
    return false;
  }

  function openUnitStatusEditor(row: ReceivableRow): void {
    if (!canManageSundayClient(row.id)) return;
    if (!mayEditUnitStatus || unitStatusSavingRef.current || !unitInPortfolio(row.unitId, portfolioScope, portfolioConfig)) return;
    const status = row.operationalStatus ?? "activo";
    // A provisional rental has its own lifecycle; its status is derived from that rental.
    if (status === "archivado" || !FLEET_STATUS_OPTIONS.some(option => option.value === status)) return;
    setUnitStatusTarget(row);
    setUnitStatusDraft(status as FleetStatus);
    setUnitStatusError("");
  }

  async function saveUnitStatus(): Promise<void> {
    if (unitStatusTarget && !canManageSundayClient(unitStatusTarget.id)) return;
    if (!unitStatusTarget || !mayEditUnitStatus || !dataOwnerUserId || !onFleetClientStatusSync || unitStatusSavingRef.current) return;
    const unitId = unitStatusTarget.unitId.trim().toUpperCase();
    if (unitStatusDraft === "archivado" || !unitInPortfolio(unitId, portfolioScope, portfolioConfig) || !FLEET_STATUS_OPTIONS.some(option => option.value === unitStatusDraft)) return;
    if (unitStatusDraft === unitStatusTarget.operationalStatus) {
      setUnitStatusTarget(null);
      return;
    }
    unitStatusSavingRef.current = true;
    setUnitStatusSaving(true);
    setUnitStatusError("");
    try {
      // The same transaction used by Autos updates fleet_units_cloud and its linked clients.
      const result = await setControlUnitStatus(dataOwnerUserId, unitId, unitStatusDraft);
      if (result.unit_id !== unitId || result.status !== unitStatusDraft) {
        throw new Error("No se pudo confirmar el estado guardado. Recarga antes de volver a intentarlo.");
      }
      const archivedAt = new Date().toISOString();
      const archivesClient = unitStatusDraft === "libre";
      onFleetClientStatusSync({
        unitId,
        status: unitStatusDraft,
        archivedClientIds: result.archived_client_ids ?? [],
        updatedClientIds: result.updated_client_ids ?? [],
        archivedAt: archivesClient ? archivedAt : undefined,
        statusComment: archivesClient
          ? `Archivado automaticamente al cambiar la unidad ${unitId} a ${unitStatusDraft.toUpperCase()} desde Autos el ${getBusinessDateKey()}`
          : unitStatusDraft === "activo" ? undefined : `Estado actualizado automaticamente desde Autos para unidad ${unitId} el ${getBusinessDateKey()}`
      });
      setFleetUnits(current => current.map(unit => unit.unit_id.trim().toUpperCase() === unitId
        ? { ...unit, operational_status: unitStatusDraft } : unit));
      setCollectionStatusByClient(current => {
        let next = current;
        for (const [id, record] of Object.entries(current)) {
          if (id !== unitStatusTarget.id && normalizeReviewValue(record.operationalReviewChecks?.unitId ?? "") !== normalizeReviewValue(unitId)) continue;
          if (!record.operationalReviewChecks && !record.operationalReviewStatus) continue;
          const updated = { ...record, updatedAt: archivedAt, operationalReviewStatus: undefined, operationalReviewedAt: undefined,
            operationalReviewChecks: { unitId, status: unitStatusDraft, gpsReviewed: false, billingGroupAbsent: false, updatedAt: archivedAt } };
          if (next === current) next = { ...current };
          next[id] = updated;
          optimisticStatusByClientRef.current[id] = updated;
        }
        return next;
      });
      setUnitStatusTarget(null);
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error ? String(error.message) : "Intenta de nuevo.";
      setUnitStatusError(`No se pudo actualizar el estado. ${message}`);
    } finally {
      unitStatusSavingRef.current = false;
      setUnitStatusSaving(false);
    }
  }
  const rentWeek = useMemo(() => currentRentWeek(todayDateKey), [todayDateKey]);
  const weeklyPaymentsFrom = baseRows.some(row => row.hasActiveClient && row.plan === "daily") ? rentWeek.start : todayDateKey;
  const commitmentReads = useMemo(() => extraCommitmentReads(baseRows, clients, otherChargesRetentionByClient ?? {}, todayDateKey, weeklyPaymentsFrom, lateFeeSettings), [baseRows, clients, otherChargesRetentionByClient, todayDateKey, weeklyPaymentsFrom, lateFeeSettings]);
  const paymentsToday = usePaymentsToday(dataOwnerUserId, todayDateKey, receivablePayments, weeklyPaymentsFrom, commitmentReads);
  const collectionRequirementByClient = useMemo(() => collectionRequirements(baseRows, clients, otherChargesRetentionByClient ?? {}, paymentsToday.payments, todayDateKey,
    () => paymentsToday.ready, lateFeeSettings), [baseRows, clients, otherChargesRetentionByClient, paymentsToday.payments, paymentsToday.ready, todayDateKey, lateFeeSettings]);
  const collectionsReady = managementReadReady && ![...collectionRequirementByClient].some(([id, requirement]) => requirement.status === "checking" && confirmedManagement[id]?.status !== "contacted");
  const paymentReviewUnits = useMemo(() => baseRows.filter(row => collectionRequirementByClient.get(row.id)?.status === "review").map(row => row.unitId), [baseRows, collectionRequirementByClient]);
  const paymentTodayByClient = useMemo(() => paymentsTodayByClient(baseRows, paymentsToday.payments, todayDateKey), [baseRows, paymentsToday.payments, todayDateKey]);
  const weeklyRentSummaryByClient = useMemo(() => weeklyRentByClient(baseRows, clients, paymentsToday.payments, todayDateKey), [baseRows, clients, paymentsToday.payments, todayDateKey]);
  const { summary: contactSummary, groups: contactGroups } = useMemo(() => collectionContactOverview(baseRows, confirmedManagement, dailyContactCloudAttemptsByClient, paymentTodayByClient, todayDateKey, collectionRequirementByClient), [baseRows, confirmedManagement, dailyContactCloudAttemptsByClient, paymentTodayByClient, todayDateKey, collectionRequirementByClient]);
  const shiftAccess = useMemo(() => contactShiftAccess(routePermissions?.isAdmin === true, contactSummary, contactsReady && collectionsReady), [routePermissions?.isAdmin, contactSummary, contactsReady, collectionsReady]);
  const filterIsBlocked = (filter: CollectionContactFilter) => (filter === "morning" || filter === "afternoon" || filter === "night") && shiftAccess[filter].locked;
  const contactCounterFilter = contactsReady && collectionsReady && filterIsBlocked(requestedContactFilter) ? "morning" : requestedContactFilter;
  useEffect(() => {
    if (contactsReady && collectionsReady && filterIsBlocked(requestedContactFilter)) setContactCounterFilter("morning");
  }, [contactsReady, collectionsReady, requestedContactFilter, shiftAccess]);

  useEffect(() => {
    setSupplementalLastPayments([]);
  }, [dataOwnerUserId]);

  useEffect(() => {
    if (!dataOwnerUserId || activeReceivableLookupTargets.length === 0) {
      setSupplementalLastPayments([]);
      setAgingPaymentsLoad({ key: agingPaymentsKey, status: "ready" });
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    let retryCount = 0;
    const targetTokensAtLoad = new Map(activeReceivableLookupTargets.map((target) => [
      target.clientId,
      affectedLatestPaymentTokenRef.current.get(target.clientId) ?? 0
    ]));
    const loadLatestPayments = (): void => {
      setAgingPaymentsLoad({ key: agingPaymentsKey, status: "loading" });
      void measureReceivablesAsync(
        "latest payments load",
        () => loadCloudLatestPaymentsForReceivableTargets(dataOwnerUserId, activeReceivableLookupTargets)
      )
        .then((latestPayments) => {
          if (cancelled) return;
          setAgingPaymentsLoad({ key: agingPaymentsKey, status: "ready" });
          setSupplementalLastPayments((current) => {
            const targetsChangedWhileLoading = activeReceivableLookupTargets.filter((target) => (
              (affectedLatestPaymentTokenRef.current.get(target.clientId) ?? 0) !== targetTokensAtLoad.get(target.clientId)
            ));
            const unchangedTargets = activeReceivableLookupTargets.filter((target) => !targetsChangedWhileLoading.includes(target));
            return [
              ...current.filter((payment) => targetsChangedWhileLoading.some((target) => paymentMatchesTargetIdentity(payment, target))),
              ...latestPayments.filter((payment) => unchangedTargets.some((target) => paymentMatchesTargetIdentity(payment, target)))
            ];
          });
        })
        .catch((error) => {
          if (cancelled) return;
          console.error("No se pudieron completar los ultimos pagos para cuentas por cobrar.", error);
          if (retryCount >= 2) { setAgingPaymentsLoad({ key: agingPaymentsKey, status: "error" }); return; }
          retryCount += 1;
          retryTimer = window.setTimeout(loadLatestPayments, 1_500 * retryCount);
        });
    };
    loadLatestPayments();

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [activeReceivableLookupIdentityKey, dataOwnerUserId, agingPaymentsRetry]);

  useEffect(() => {
    const previousSignatures = paymentSignaturesRef.current;
    const previousPaymentsById = paymentsByIdRef.current;
    const nextSignatures = new Map(payments.map((payment) => [payment.id, paymentRefreshSignature(payment)]));
    paymentSignaturesRef.current = nextSignatures;
    paymentsByIdRef.current = new Map(payments.map((payment) => [payment.id, payment]));
    if (!dataOwnerUserId || activeReceivableLookupTargets.length === 0) return;

    const changedPayments: Payment[] = [];
    const currentById = new Map(payments.map((payment) => [payment.id, payment]));
    for (const payment of payments) {
      if (previousSignatures.get(payment.id) !== nextSignatures.get(payment.id)) changedPayments.push(payment);
    }
    for (const paymentId of previousSignatures.keys()) {
      if (nextSignatures.has(paymentId)) continue;
      const previousPayment = previousPaymentsById.get(paymentId);
      if (previousPayment) changedPayments.push(previousPayment);
    }
    if (changedPayments.length === 0) return;

    const affectedTargets = activeReceivableLookupTargets.filter((target) => (
      changedPayments.some((payment) => paymentMatchesTargetIdentity(payment, target))
    ));
    if (affectedTargets.length === 0) return;
    const targetTokens = new Map(affectedTargets.map((target) => {
      const token = (affectedLatestPaymentTokenRef.current.get(target.clientId) ?? 0) + 1;
      affectedLatestPaymentTokenRef.current.set(target.clientId, token);
      return [target.clientId, token] as const;
    }));
    void measureReceivablesAsync(
      "affected latest payments refresh",
      () => loadCloudLatestPaymentsForReceivableTargets(dataOwnerUserId, affectedTargets)
    ).then((latestPayments) => {
      if (dataOwnerUserIdRef.current !== dataOwnerUserId) return;
      const currentTargets = affectedTargets.filter((target) => (
        affectedLatestPaymentTokenRef.current.get(target.clientId) === targetTokens.get(target.clientId)
      ));
      if (currentTargets.length === 0) return;
      setSupplementalLastPayments((current) => [
        ...current.filter((payment) => !currentTargets.some((target) => paymentMatchesTargetIdentity(payment, target))),
        ...latestPayments.filter((payment) => (
          !currentById.has(payment.id) && currentTargets.some((target) => paymentMatchesTargetIdentity(payment, target))
        ))
      ]);
    }).catch((error) => {
      if (dataOwnerUserIdRef.current === dataOwnerUserId) console.error("No se pudo refrescar el ultimo pago afectado.", error);
    });
  }, [activeReceivableLookupIdentityKey, dataOwnerUserId, payments]);

  useEffect(() => {
    tableScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [collectionStatusFilter, essentialContactChecklistFilter, essentialInstallmentFilter, essentialManagementFilter, essentialOperationalFilter, essentialPaymentDaysFilter, essentialPlanFilter, essentialPortfolioFilter, essentialPriorityLevelFilter, essentialSearch, essentialTenureFilter, filters, routeTagFilter, sortDirection, sortField, viewMode, whatsAppContactFilter, workflowTab]);

  const clientStatusById = useMemo(() => {
    const map = new Map<string, Client["status"]>();
    for (const client of clients) map.set(client.id, client.status);
    return map;
  }, [clients]);

  const availableGroups = useMemo(() => {
    const groups = Array.from(
      new Set(
        baseRows
          .map((row) => getGroupFromUnit(row.unitId))
          .filter((group) => group.length > 0)
      )
    );
    return groups.sort((a, b) => a.localeCompare(b));
  }, [baseRows]);

  const todayCollectionCuts: Partial<Record<CollectionCutKey, { items: CollectionClosureItem[] }>> = useMemo(() => ({}), []);
  const isTodayCollectionClosed = false;
  const isCollectionLocked = readOnly || isTodayCollectionClosed || isClearingCollectionManagement || (!!dataOwnerUserId && !managementReadReady);

  useEffect(() => {
    if (dataOwnerUserId && (activeRouteLoadingRef.current || activeRouteError)) return;
    const routeEntries = Object.entries(collectionStatusByClient).filter(([clientId, record]) => (
      portfolioClientIds.has(clientId) &&
      record.isRouteTagged === true &&
      typeof record.routeReleaseAmount === "number" &&
      record.routeReleaseAmount > 0
    ));
    if (routeEntries.length === 0) return;

    const releasedClientIds = new Set<string>();
    for (const [clientId, record] of routeEntries) {
      // Daily requests are reconciled against closing charges on the server.
      if (clients.some(client => client.id === clientId && client.frequency === "daily")) continue;
      const publishedItem = activeRouteItems.find(item => item.clientId === clientId);
      if (publishedItem?.removedAt) continue;
      const releaseAmount = publishedItem?.releaseAmount ?? record.routeReleaseAmount ?? 0;
      const routeStartedAt = record.routeTaggedAt ?? record.routeReleaseUpdatedAt ?? record.managementUpdatedAt ?? record.updatedAt;
      const target = publishedItem ?? { clientId, routeStartedAt };
      const hasReleasePayment = releaseAmount > 0 && routeRentAmountSincePublication(payments, target, getBusinessDateKey()) >= releaseAmount;
      if (hasReleasePayment) releasedClientIds.add(clientId);
    }
    if (releasedClientIds.size === 0) return;

    let changedStatus = false;
    const nextStatusByClient = { ...collectionStatusByClient };
    for (const clientId of releasedClientIds) {
      const previous = nextStatusByClient[clientId];
      if (!previous || !previous.isRouteTagged) continue;
      const updatedRecord = buildPendingRouteRecord(previous, new Date().toISOString());
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      nextStatusByClient[clientId] = updatedRecord;
      changedStatus = true;
    }
    if (changedStatus) {
      setCollectionStatusByClient(nextStatusByClient);
      latestCollectionStatusByClientRef.current = nextStatusByClient;
      if (dataOwnerUserId) {
        for (const clientId of releasedClientIds) {
          void removeCloudActiveRouteItem(dataOwnerUserId, clientId, "paid").catch((error) => {
            console.error("No se pudo limpiar la Ruta en calle por pago.", error);
          });
        }
      }
    }
  }, [collectionStatusByClient, dataOwnerUserId, payments, portfolioClientIds, activeRouteItems, activeRouteLoading, activeRouteError, clients]);

  const filteredRows = useMemo(() => filterReceivableRows(baseRows, filters), [baseRows, filters]);
  const whatsAppGroupRowsByClient = useMemo(() => {
    const rowsByPhone = new Map<string, ReceivableRow[]>();
    const rowsByClient = new Map<string, ReceivableRow[]>();
    for (const row of baseRows) {
      const phone = normalizeWhatsAppPhoneForFilter(row.whatsAppPhone);
      if (!phone || !hasPendingRentForWhatsApp(row)) continue;
      const phoneRows = rowsByPhone.get(phone) ?? [];
      phoneRows.push(row);
      rowsByPhone.set(phone, phoneRows);
    }
    for (const groupRows of rowsByPhone.values()) {
      const sortedGroupRows = sortReceivableRows(groupRows, "unitId", "asc");
      for (const row of sortedGroupRows) rowsByClient.set(row.id, sortedGroupRows);
    }
    return rowsByClient;
  }, [baseRows]);
  const statementGroupRowsByClient = useMemo(() => {
    const eligibleRows = baseRows.filter((row) => row.hasActiveClient);
    const rowsByIdentity = new Map<string, ReceivableRow[]>();
    const rowsByClient = new Map<string, ReceivableRow[]>();
    for (const row of eligibleRows) {
      const cedula = statementCedulaKey(row);
      const phone = normalizeWhatsAppPhoneForFilter(row.whatsAppPhone);
      const identity = phone
        ? `phone:${phone}`
        : cedula
          ? `cedula:${cedula}`
          : `client:${row.id}`;
      const identityRows = rowsByIdentity.get(identity) ?? [];
      identityRows.push(row);
      rowsByIdentity.set(identity, identityRows);
    }
    for (const groupRows of rowsByIdentity.values()) {
      const sortedGroupRows = sortReceivableRows(groupRows, "unitId", "asc");
      for (const row of sortedGroupRows) rowsByClient.set(row.id, sortedGroupRows);
    }
    return rowsByClient;
  }, [baseRows]);
  const activeRouteEligibleClientIds = useMemo(
    () => new Set(baseRows.filter((row) => hasActiveOperationalClient(row)).map((row) => row.id)),
    [baseRows]
  );
  const activeVisibleRouteItems = useMemo(() => (
    activeRouteItems
      .filter((item) => !item.removedAt)
      .filter((item) => activeRouteEligibleClientIds.has(item.clientId))
      .filter((item) => !activeRouteItemReleasedByPayment(item, payments))
      .sort(compareActiveRouteItems)
  ), [activeRouteEligibleClientIds, activeRouteItems, payments]);
  const removedRouteClientIds = useMemo(
    () => new Set(activeRouteItems.filter((item) => !!item.removedAt && portfolioClientIds.has(item.clientId)).map((item) => item.clientId)),
    [activeRouteItems, portfolioClientIds]
  );
  const removedRouteItemByClient = useMemo(() => (
    new Map(activeRouteItems
      .filter((item) => !!item.removedAt)
      .map((item) => [item.clientId, item] as const))
  ), [activeRouteItems]);
  const blockingRemovedRouteClientIds = useMemo(() => (
    new Set(Array.from(removedRouteItemByClient.entries())
      .filter(([clientId, item]) => routeRemovalBlocksRecord(collectionStatusByClient[clientId], item))
      .map(([clientId]) => clientId))
  ), [collectionStatusByClient, removedRouteItemByClient]);
  const inactiveVisibleRouteItems = useMemo(() => (
    activeRouteItems.filter((item) => {
      if (item.removedAt) return false;
      const row = baseRows.find((candidate) => candidate.id === item.clientId);
      // La ausencia temporal de la fila durante una recarga no confirma que la
      // unidad este inactiva. Solo se desmonta con una fila cargada y no elegible.
      return !!row && !hasActiveOperationalClient(row);
    })
  ), [activeRouteItems, baseRows]);
  const activeVisibleRouteClientIds = useMemo(
    () => new Set(activeVisibleRouteItems.map((item) => item.clientId)),
    [activeVisibleRouteItems]
  );
  useEffect(() => {
    if (inactiveVisibleRouteItems.length === 0) return;
    const removedAt = new Date().toISOString();
    const inactiveClientIds = new Set(inactiveVisibleRouteItems.map((item) => item.clientId));
    const nextActiveRouteItems: ActiveRouteItem[] = activeRouteItemsRef.current.map((item) => (
      inactiveClientIds.has(item.clientId)
        ? { ...item, removedAt, removedReason: "inactive" }
        : item
    ));
    activeRouteItemsRef.current = nextActiveRouteItems;
    setActiveRouteItems(nextActiveRouteItems);
    if (!readOnly) {
      setCollectionStatusByClient((current) => {
        const next = { ...current };
        let changedStatus = false;
        for (const clientId of inactiveClientIds) {
          if (managementActivityRef.current && clientId !== visibleUnitId) continue;
          const previous = next[clientId];
          if (!isRouteManagementRecord(previous)) continue;
          const updatedRecord = buildPendingRouteRecord(previous, removedAt);
          next[clientId] = updatedRecord;
          optimisticStatusByClientRef.current[clientId] = updatedRecord;
          markClientStatusAsSaving(clientId, false);
          changedStatus = true;
        }
        return changedStatus ? next : current;
      });
    }
    if (!dataOwnerUserId) return;
    for (const clientId of inactiveClientIds) {
      void removeCloudActiveRouteItem(dataOwnerUserId, clientId, "inactive").catch((error) => {
        console.error("No se pudo sacar de la Ruta en calle por estado inactivo.", error);
      });
    }
  }, [dataOwnerUserId, inactiveVisibleRouteItems, readOnly, baseRows, visibleUnitId]);
  useEffect(() => {
    if (removedRouteClientIds.size === 0 || isCollectionLocked) return;
    const nowIso = new Date().toISOString();
    let changedStatus = false;
    setCollectionStatusByClient((current) => {
      const next = { ...current };
      for (const clientId of removedRouteClientIds) {
        if (managementActivityRef.current && clientId !== visibleUnitId) continue;
        const previous = next[clientId];
        if (!isRouteManagementRecord(previous)) continue;
        const removedItem = removedRouteItemByClient.get(clientId);
        if (!routeRemovalBlocksRecord(previous, removedItem)) continue;
        const updatedRecord = buildPendingRouteRecord(previous, nowIso);
        next[clientId] = updatedRecord;
        optimisticStatusByClientRef.current[clientId] = updatedRecord;
        markClientStatusAsSaving(clientId, false);
        changedStatus = true;
      }
      return changedStatus ? next : current;
    });
  }, [collectionStatusByClient, isCollectionLocked, removedRouteClientIds, removedRouteItemByClient, baseRows, visibleUnitId]);
  const routeWorkflowRowsCount = useMemo(
    () => baseRows.filter((row) => isRouteReadyToSendRow(row)).length,
    [activeVisibleRouteClientIds, baseRows, blockingRemovedRouteClientIds, collectionStatusByClient, todayCollectionCuts]
  );
  const canDownloadPublishedRoute = activeVisibleRouteItems.length > 0;
  useEffect(() => {
    routePublicationScopeRef.current += 1;
    return () => {
      routePublicationScopeRef.current += 1;
      publicationRetries.current?.clear();
      autoRouteAttempted.current.clear();
    };
  }, [dataOwnerUserId, readOnly, isCollectionLocked]);

  const preparedRouteCandidates = useMemo(() => {
    if (!dataOwnerUserId || !supabase || !clients.length || readOnly || isCollectionLocked || activeRouteLoading || activeRouteError || !streetManagementLoadedRef.current) return [];
    return baseRows.filter(row => {
      if (sundayReservation?.enabled && !sundayReservation.owns(row.unitId)) return false;
      const record = collectionStatusByClient[row.id];
      return hasActiveOperationalClient(row) && collectionRequirementByClient.get(row.id)?.status === "due" && record?.isRouteTagged && hasRouteReleaseAmount(record)
        && !!record.routeAssignment?.trim() && !statusSavingByClient[row.id]
        && !managementSaveErrors[row.id] && managementReadReady
        && confirmedManagement[row.id]?.updatedAt === record.updatedAt
        && !activeRouteItems.some(item => item.clientId === row.id && !item.removedAt)
        && !routeRemovalBlocksRecord(record, removedRouteItemByClient.get(row.id));
    });
  }, [dataOwnerUserId, clients.length, readOnly, isCollectionLocked, activeRouteLoading, activeRouteError, baseRows, collectionRequirementByClient, collectionStatusByClient, confirmedManagement, managementReadReady, managementSaveErrors, statusSavingByClient, activeRouteItems, removedRouteItemByClient, sundayReservation]);
  const preparedRouteCandidatesRef = useRef(new Map<string, { row: ReceivableRow; record: CollectionStatusRecord }>());
  preparedRouteCandidatesRef.current = new Map(preparedRouteCandidates.map(row => [row.id, { row, record: collectionStatusByClient[row.id] }]));

  useEffect(() => {
    if (autoRouteBusy.current || !dataOwnerUserId) return;
    const candidates = preparedRouteCandidates.filter(row => !autoRouteAttempted.current.has(
      JSON.stringify([dataOwnerUserId, row.id, collectionStatusByClient[row.id].updatedAt])
    ));
    if (!candidates.length) return;
    const scope = routePublicationScopeRef.current;
    const isCurrentScope = () => scope === routePublicationScopeRef.current && dataOwnerUserIdRef.current === dataOwnerUserId;
    autoRouteBusy.current = true; setAutoRouteSending(true);
    void (async () => {
      let nextIndex = 0;
      const publishNext = async (): Promise<void> => {
        while (nextIndex < candidates.length && isCurrentScope()) {
          const row = candidates[nextIndex++];
          const record = collectionStatusByClient[row.id];
          const currentPreparation = preparedRouteCandidatesRef.current.get(row.id);
          // A queued unit may have been edited or withdrawn while another
          // publication was running. Let the next render re-evaluate it.
          if (!currentPreparation || !stableEqual(currentPreparation.record,record)
            || latestCollectionStatusByClientRef.current[row.id]?.updatedAt !== record.updatedAt
            || confirmedManagementRef.current[row.id]?.updatedAt !== record.updatedAt) continue;
          const key = JSON.stringify([dataOwnerUserId, row.id, record.updatedAt]);
          autoRouteAttempted.current.add(key);
          const item = buildActiveRouteItem(currentPreparation.row, record, new Date().toISOString());
          if (!item) continue;
          try {
            // Capture before publication: Realtime may deliver the committed
            // route, a later custody change or a withdrawal before HTTP returns.
            const revision = activeRouteRevisionRef.current.get(row.id) ?? 0;
            const itemBeforePublication = activeRouteItemsRef.current.find(item => item.clientId === row.id);
            const { data, error } = await supabase!.rpc("publish_prepared_route_item_with_confirmation", { p_user_id: dataOwnerUserId, p_item: item, p_expected_updated_at: record.updatedAt }).abortSignal(AbortSignal.timeout(15_000));
            if (error) throw error;
            if (!isCurrentScope()) return;
            const delta = routePublicationConfirmation(data, row.id, currentPreparation.row.unitId);
            if (revision === (activeRouteRevisionRef.current.get(row.id) ?? 0)
              && activeRouteItemsRef.current.find(item => item.clientId === row.id) === itemBeforePublication) {
              if (activeRouteLoadingRef.current) activeRoutePendingDeltasRef.current.push(delta);
              activeRouteItemsRef.current = applyActiveRouteDelta(activeRouteItemsRef.current, delta);
              setActiveRouteItems(activeRouteItemsRef.current);
            }
            publicationRetries.current?.confirmed(key);
            setAutoRouteErrors(current => { const next = { ...current }; delete next[row.id]; return next; });
            if (activeRouteItemsRef.current.some(item => item.clientId === row.id && !item.removedAt)) {
              setRouteExportMessage(row.unitId + " · Enviada a ruta.");
            }
          } catch (cause) {
            if (!isCurrentScope()) return;
            publicationRetries.current?.failed(key, cause);
            console.error("No se pudo enviar la unidad a ruta.", cause);
            setAutoRouteErrors(current => ({ ...current, [row.id]: row.unitId }));
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, publishNext));
      } finally { autoRouteBusy.current = false; setAutoRouteSending(false); }
    })();
  }, [dataOwnerUserId, preparedRouteCandidates, collectionStatusByClient, autoRouteRetry, autoRouteSending]);

  useEffect(() => {
    const resume = () => { if (document.visibilityState !== "hidden") { publicationRetries.current?.resume(); routeManagementRetries.current?.resume(); } };
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  async function retryAutoRoutePublication(): Promise<void> {
    if (!dataOwnerUserId || readOnly || autoRouteBusy.current) return;
    autoRouteBusy.current = true; setAutoRouteSending(true);
    try {
      const cloud = await loadCloudStreetManagement(dataOwnerUserId);
      await syncCloudStreetManagementDelta(dataOwnerUserId, cloud, { ...cloud, ...latestCollectionStatusByClientRef.current });
      await loadStreetManagementFromCloud();
      await loadActiveRouteFromCloud();
      autoRouteAttempted.current.clear(); setAutoRouteErrors({}); setAutoRouteRetry(value => value + 1);
    } catch (cause) { console.error("No se pudo reintentar el envío.", cause); }
    finally { autoRouteBusy.current = false; setAutoRouteSending(false); }
  }

  const publishedRouteAddRows = useMemo(
    () => baseRows.filter((row) => hasActiveOperationalClient(row) && !activeVisibleRouteClientIds.has(row.id)),
    [activeVisibleRouteClientIds, baseRows]
  );
  const publishedRouteDraftSelectedRow = useMemo(
    () => baseRows.find((row) => row.id === publishedRouteDraft.clientId),
    [baseRows, publishedRouteDraft.clientId]
  );
  const publishedRouteSuggestedReleaseAmount = publishedRouteDraftSelectedRow?.overdueBalance && publishedRouteDraftSelectedRow.overdueBalance > 0
    ? publishedRouteDraftSelectedRow.overdueBalance
    : 0;
  const canSavePublishedRouteDraft = !!publishedRouteDraftSelectedRow && !!parsePositiveMoneyInput(publishedRouteDraft.amount);
  const managementWorkflowRowsCount = baseRows.length;
  const priorityWorkflowRowsCount = baseRows.filter((row) => hasActiveOperationalClient(row) && row.overdueBalance > 0).length;
  const canClearPortfolioManagement = !readOnly && (routePermissions?.isAdmin === true || portfolioScope !== "all"
    && portfolioConfig.collectors.some(collector => collector.id === portfolioScope && collector.userId === routePermissions?.currentUserId));
  const clearableManagementRecordsCount = Object.keys(collectionStatusByClient).filter(id => portfolioScope === "all" || portfolioClientIds.has(id)).length;
  const canConfirmClearManagement = clearManagementConfirmation.trim().toUpperCase() === CLEAR_COLLECTION_MANAGEMENT_CONFIRMATION;
  const workflowRows = useMemo(() => (
    workflowTab === "route"
      ? filteredRows.filter((row) => isRouteReadyToSendRow(row))
      : filteredRows
  ), [activeVisibleRouteClientIds, blockingRemovedRouteClientIds, filteredRows, workflowTab, collectionStatusByClient, todayCollectionCuts]);
  const collectionStatusCounts = useMemo(() => {
    const counts = createEmptyCollectionStatusCounts();
    for (const row of workflowRows) {
      const status = getWorkflowStatus(row) || "unassigned";
      counts[status] += 1;
    }
    return counts;
  }, [workflowRows, collectionStatusByClient, todayCollectionCuts]);
  const routeTaggedManagementCount = workflowTab === "management"
    ? workflowRows.filter((row) => activeVisibleRouteClientIds.has(row.id)).length
    : 0;
  const routePendingCount = collectionStatusCounts.pending;
  const managementAlertCount = workflowTab === "route"
    ? routePendingCount
    : collectionStatusFilter === "covered"
    ? collectionStatusCounts.covered
    : collectionStatusCounts.pending;
  const managementAlertText = workflowTab === "route"
    ? `${managementAlertCount} cobro${managementAlertCount === 1 ? "" : "s"} en ruta activo${managementAlertCount === 1 ? "" : "s"}`
    : collectionStatusFilter === "covered"
    ? `${managementAlertCount} gestion${managementAlertCount === 1 ? "" : "es"} cubierta${managementAlertCount === 1 ? "" : "s"}`
    : `${managementAlertCount} gestion${managementAlertCount === 1 ? "" : "es"} pendiente${managementAlertCount === 1 ? "" : "s"}`;
  const collectionStatusFilterOptions = workflowTab === "route" ? ROUTE_COLLECTION_STATUS_OPTIONS : DAILY_COLLECTION_STATUS_OPTIONS;
  const collectionStatusFilterHelp = collectionStatusFilter === "all"
    ? "Muestra todos los estados de gestion."
    : collectionStatusFilterOptions.find((option) => option.value === collectionStatusFilter)?.description ?? COLLECTION_STATUS_HELP[collectionStatusFilter];
  const filteredByCollectionStatusRows = useMemo(() => {
    const statusRows = collectionStatusFilter === "all"
      ? workflowRows
      : workflowRows.filter((row) => getWorkflowStatus(row) === collectionStatusFilter);
    if (workflowTab !== "management") return statusRows;
    if (routeReadyFilter) return statusRows.filter((row) => isRouteReadyToSendRow(row));
    if (routeTagFilter) return statusRows.filter((row) => activeVisibleRouteClientIds.has(row.id));
    return statusRows;
  }, [activeVisibleRouteClientIds, collectionStatusFilter, routeReadyFilter, routeTagFilter, workflowRows, collectionStatusByClient, now, todayCollectionCuts, workflowTab]);
  const whatsAppContactCounts = useMemo(() => {
    const counts: Record<WhatsAppContactFilter, number> = {
      all: filteredByCollectionStatusRows.length,
      pending: 0,
      ready: 0,
      sent: 0,
      idle: 0
    };
    for (const row of filteredByCollectionStatusRows) {
      const status = getWhatsAppContactStatus(row, collectionStatusByClient[row.id], now);
      counts[status] += 1;
      if (status === "ready") counts.pending += 1;
    }
    return counts;
  }, [collectionStatusByClient, filteredByCollectionStatusRows, now]);
  const whatsAppAlertCount = whatsAppContactFilter === "sent"
    ? whatsAppContactCounts.sent
    : whatsAppContactFilter === "idle"
    ? whatsAppContactCounts.idle
    : whatsAppContactCounts.pending;
  const whatsAppAlertText = whatsAppContactFilter === "sent"
    ? `${whatsAppAlertCount} enviado${whatsAppAlertCount === 1 ? "" : "s"}`
    : whatsAppContactFilter === "idle"
    ? `${whatsAppAlertCount} sin sugerencia`
    : `${whatsAppAlertCount} sugerido${whatsAppAlertCount === 1 ? "" : "s"}`;
  const filteredByWhatsAppRows = useMemo(() => {
    if (whatsAppContactFilter === "all") return filteredByCollectionStatusRows;
    if (whatsAppContactFilter === "pending") {
      return filteredByCollectionStatusRows.filter((row) => (
        getWhatsAppContactStatus(row, collectionStatusByClient[row.id], now) === "ready"
      ));
    }
    return filteredByCollectionStatusRows.filter((row) => (
      getWhatsAppContactStatus(row, collectionStatusByClient[row.id], now) === whatsAppContactFilter
    ));
  }, [collectionStatusByClient, filteredByCollectionStatusRows, now, whatsAppContactFilter]);

  function contactTimeMinutes(row: ReceivableRow): number {
    if (getEffectiveStatus(row) !== "pending") return Number.POSITIVE_INFINITY;
    const time = collectionStatusByClient[row.id]?.contactTime;
    if (!time) return Number.POSITIVE_INFINITY;
    const match = time.match(/^(\d{1,2}):(\d{2})\s(AM|PM)$/);
    if (!match) return Number.POSITIVE_INFINITY;
    const hour12 = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isFinite(hour12) || !Number.isFinite(minute)) return Number.POSITIVE_INFINITY;
    const hour24 = (hour12 % 12) + (match[3] === "PM" ? 12 : 0);
    return hour24 * 60 + minute;
  }

  const sortedRows = useMemo(() => {
    const naturalRows = sortReceivableRows(filteredByWhatsAppRows, sortField, sortDirection);
    if (!prioritizeContactTime) return naturalRows;
    return [...naturalRows].sort((a, b) => {
      const timeDiff = contactTimeMinutes(a) - contactTimeMinutes(b);
      if (timeDiff !== 0) return timeDiff;
      return a.unitId.localeCompare(b.unitId, undefined, { numeric: true });
    });
  }, [collectionStatusByClient, filteredByWhatsAppRows, prioritizeContactTime, sortDirection, sortField]);
  const rows = sortedRows;
  const essentialPriorityRows = useMemo(
    () => measureReceivablesSync(
      "priority calculation",
      () => buildPriorityReceivables(baseRows, clients, receivablePayments, collectionStatusByClient, now)
    ),
    [baseRows, clients, collectionStatusByClient, now, receivablePayments]
  );
  const essentialPriorityByClient = useMemo(
    () => new Map(essentialPriorityRows.map((item) => [item.row.id, item])),
    [essentialPriorityRows]
  );
  const clientById = useMemo(() => new Map(clients.map((client) => [client.id, client])), [clients]);
  const clientTenureById = useMemo(() => new Map(clients.map(client => [client.id, clientTenureProfile(client, now)])), [clients, now]);
  const essentialTenureLabelByClient = useMemo(() => {
    const priorityByClient = new Map(essentialPriorityRows.map((item) => [item.row.id, item]));
    return new Map(baseRows.map((row) => {
      const priorityItem = priorityByClient.get(row.id);
      if (priorityItem) return [row.id, formatCalendarDuration(priorityItem.tenureStart, now)] as const;
      const client = clientById.get(row.id);
      const createdAt = client?.createdAt ? new Date(client.createdAt) : null;
      const label = createdAt && !Number.isNaN(createdAt.getTime())
        ? formatCalendarDuration(createdAt, now)
        : "Sin antigüedad";
      return [row.id, label] as const;
    }));
  }, [baseRows, clientById, essentialPriorityRows, now]);
  const expectedPaymentAlertByClient = useMemo(() => (
    new Map(baseRows.flatMap((row) => {
      const alert = expectedPaymentAlertForRow(row);
      return alert ? [[row.id, alert] as const] : [];
    }))
  ), [baseRows]);
  const riskSignalsByClient = useMemo(() => (
    new Map(baseRows.map((row) => {
      const client = clientById.get(row.id);
      const pendingLateFeeAmount = client ? pendingLateFeeAmountForClient(client, lateFeeSettings) : 0;
      return [row.id, receivableRiskSignalsForRow(row, receivablesDate, pendingLateFeeAmount)] as const;
    }))
  ), [baseRows, clientById, lateFeeSettings, receivablesDate]);
  const matchesEssentialFilters = useCallback((row: ReceivableRow, omittedFilter?: EssentialFilterKey): boolean => {
    const search = normalizeEssentialFilterValue(essentialSearch);
    const compactSearch = search.replace(/[^a-z0-9]/g, "");
    const matchesSearch = !search || normalizeEssentialFilterValue(`${row.unitId} ${row.name} ${row.cedula}`).includes(search)
      || !!compactSearch && [row.unitId, row.cedula].some(value => normalizeEssentialFilterValue(value).replace(/[^a-z0-9]/g, "").includes(compactSearch));
    const operationalStatus = row.operationalStatus ?? clientStatusById.get(row.id) ?? "activo";
    const operationalValue = normalizeEssentialFilterValue(operationalStatus);
    const unitGroup = row.unitId.trim().charAt(0).toUpperCase();
    const portfolioValue: Exclude<EssentialPortfolioFilter, "all"> | "other" = ["A", "C", "E"].includes(unitGroup)
      ? "portfolio-1"
      : ["B", "D", "T"].includes(unitGroup)
        ? "portfolio-2"
        : "other";
    const isOperationallyActive = row.hasActiveClient && operationalValue === "activo";
    const statusRecord = collectionStatusByClient[row.id];
    const isOperationallyReviewed = operationalReviewProgress(statusRecord, row.unitId, operationalValue).complete;
    const managementValue: Exclude<EssentialManagementFilter, "all"> = isOperationallyActive
      ? statusRecord?.status === "contacted" ? "contacted" : "pending"
      : isOperationallyReviewed ? "automatic" : "pending";
    const [checklistShift, checklistStatus] = essentialContactChecklistFilter === "all"
      ? ["", ""]
      : essentialContactChecklistFilter.split(":");
    const dailyContactAttempts = resolveDailyContactAttempts(
      statusRecord,
      todayDateKey,
      dailyContactCloudAttemptsByClient[row.id]
    );
    const checklistIsContacted = checklistShift
      ? dailyContactAttempts[checklistShift as DailyContactShift]?.result === "contacted"
      : false;
    const priorityItem = essentialPriorityByClient.get(row.id);
    const overdueInstallments = priorityOverdueInstallmentCount(row.overdueBalance, row.rentAmount);
    const paymentDays = essentialPaymentDaysAgo(row.lastPaymentDate, now);
    const expectedPaymentAlert = expectedPaymentAlertByClient.get(row.id);
    const riskSignals = riskSignalsByClient.get(row.id) ?? [];

    return (omittedFilter === "search" || matchesSearch)
      && (omittedFilter === "portfolio" || essentialPortfolioFilter === "all" || portfolioValue === essentialPortfolioFilter)
      && (omittedFilter === "operational" || essentialOperationalFilter === "all" || operationalValue === essentialOperationalFilter)
      && (omittedFilter === "management" || essentialManagementFilter === "all" || managementValue === essentialManagementFilter)
      && (omittedFilter === "priority" || essentialPriorityLevelFilter === "all" || priorityItem?.level === essentialPriorityLevelFilter)
      && (omittedFilter === "plan" || essentialPlanFilter === "all" || row.plan === essentialPlanFilter)
      && (omittedFilter === "installments" || essentialInstallmentFilter === "all" || overdueInstallments === Number(essentialInstallmentFilter))
      && (omittedFilter === "paymentDays" || essentialPaymentDaysFilter === "all"
        || (essentialPaymentDaysFilter === "no-payments" ? paymentDays === null : paymentDays === Number(essentialPaymentDaysFilter)))
      && (omittedFilter === "tenure" || essentialTenureFilter === "all"
        || (priorityItem ? priorityTenureBucket(priorityItem.tenureDays) === essentialTenureFilter : false))
      && (omittedFilter === "contactChecklist" || essentialContactChecklistFilter === "all"
        || (isOperationallyActive && (checklistStatus === "contacted" ? checklistIsContacted : !checklistIsContacted)))
      && (omittedFilter === "expectedPayment" || expectedPaymentAlertFilter === "none"
        || (expectedPaymentAlertFilter === "all" ? !!expectedPaymentAlert : expectedPaymentAlert?.kind === expectedPaymentAlertFilter))
      && (omittedFilter === "riskSignal" || riskSignalFilter === "none"
        || (riskSignalFilter === "all" ? riskSignals.length > 0 : riskSignals.some((signal) => signal.kind === riskSignalFilter)));
  }, [clientStatusById, collectionStatusByClient, dailyContactCloudAttemptsByClient, essentialContactChecklistFilter, essentialInstallmentFilter, essentialManagementFilter, essentialOperationalFilter, essentialPaymentDaysFilter, essentialPlanFilter, essentialPortfolioFilter, essentialPriorityByClient, essentialPriorityLevelFilter, essentialSearch, essentialTenureFilter, expectedPaymentAlertByClient, expectedPaymentAlertFilter, now, riskSignalFilter, riskSignalsByClient, todayDateKey]);
  const essentialOperationalOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const row of baseRows) {
      if (!matchesEssentialFilters(row, "operational")) continue;
      const operationalStatus = row.operationalStatus ?? clientStatusById.get(row.id) ?? "activo";
      const value = normalizeEssentialFilterValue(operationalStatus);
      if (!value || options.has(value)) continue;
      options.set(value, clientOperationalStatusLabel(operationalStatus));
    }
    return Array.from(options, ([value, label]) => ({ value, label }))
      .sort((a, b) => {
        if (a.value === "activo") return -1;
        if (b.value === "activo") return 1;
        return a.label.localeCompare(b.label, "es");
      });
  }, [baseRows, clientStatusById, matchesEssentialFilters]);
  const essentialInstallmentOptions = useMemo(() => {
    const values = new Set(baseRows
      .filter((row) => matchesEssentialFilters(row, "installments"))
      .map((row) => priorityOverdueInstallmentCount(row.overdueBalance, row.rentAmount))
      .filter((value) => value > 0));
    if (essentialInstallmentFilter !== "all") values.add(Number(essentialInstallmentFilter));
    return Array.from(values).sort((a, b) => b - a);
  }, [baseRows, essentialInstallmentFilter, matchesEssentialFilters]);
  const essentialPaymentDayOptions = useMemo(() => {
    const values = new Set(baseRows
      .filter((row) => matchesEssentialFilters(row, "paymentDays"))
      .map((row) => essentialPaymentDaysAgo(row.lastPaymentDate, now))
      .filter((value): value is number => value !== null));
    if (essentialPaymentDaysFilter !== "all" && essentialPaymentDaysFilter !== "no-payments") {
      values.add(Number(essentialPaymentDaysFilter));
    }
    return Array.from(values).sort((a, b) => b - a);
  }, [baseRows, essentialPaymentDaysFilter, matchesEssentialFilters, now]);
  const essentialRows = useMemo(() => (
    baseRows
      .filter((row) => matchesEssentialFilters(row))
      .sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }))
  ), [baseRows, matchesEssentialFilters]);
  // Each shift traverses its confirmed pending cases. Keep an unfinished save
  // visible until it settles; Ver todas retains the complete portfolio.
  const pendingContactShift = contactCounterFilter === "morning" || contactCounterFilter === "afternoon" || contactCounterFilter === "night" ? contactCounterFilter : null;
  const unitAttentionByClient = useMemo(() => new Map(baseRows.map(row => [row.id, unitAttention({
    row, admin: routePermissions?.isAdmin === true || Boolean(sundayReservation?.enabled && !sundayReservation.owns(row.unitId)), loaded: managementReadReady, record: collectionStatusByClient[row.id],
    confirmed: confirmedManagement[row.id], requirement: collectionRequirementByClient.get(row.id), saving: statusSavingByClient[row.id],
    saveError: managementSaveErrors[row.id], contactSaves: dailyContactSaveStatesByClient[row.id],
    dailyContacts: contactsReady ? resolveDailyContactAttempts(confirmedManagement[row.id], todayDateKey, dailyContactCloudAttemptsByClient[row.id]) : undefined,
    shift: pendingContactShift ?? "morning", today: todayDateKey,
    routeConfirmed: (!dataOwnerUserId || activeRouteLoadedOwner === dataOwnerUserId) && !activeRouteError
      && activeVisibleRouteItems.some(item => item.clientId === row.id && item.releaseAmount > 0 && !!item.routeAssignment?.trim())
  })])), [baseRows, routePermissions?.isAdmin, managementReadReady, collectionStatusByClient, confirmedManagement, collectionRequirementByClient,
    statusSavingByClient, managementSaveErrors, dailyContactSaveStatesByClient, contactsReady, todayDateKey, dailyContactCloudAttemptsByClient,
    dataOwnerUserId, activeRouteLoadedOwner, activeRouteError, activeVisibleRouteItems, pendingContactShift, sundayReservation]);
  const requiredUnitRow = useMemo(() => {
    if (essentialSearch.trim() || routePermissions?.isAdmin || readOnly || !collectionsReady || !contactsReady) return undefined;
    const pendingIds = new Set(contactGroups[pendingContactShift ?? "morning"]);
    return baseRows.filter(row => pendingIds.has(row.id) && unitAttentionByClient.get(row.id)?.blocked)
      .sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }))[0];
  }, [essentialSearch, routePermissions?.isAdmin, readOnly, collectionsReady, contactsReady, contactGroups, pendingContactShift, baseRows, unitAttentionByClient]);
  const physicalUnitKey = (value: string) => value.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const currentPhysicalRow = (visibleUnitCode ? baseRows.find(row => physicalUnitKey(row.unitId) === physicalUnitKey(visibleUnitCode)) : undefined)
    ?? baseRows.find(row => row.id === visibleUnitId);
  const currentUnitAttention = currentPhysicalRow ? unitAttentionByClient.get(currentPhysicalRow.id) : undefined;
  const pendingContactShiftLabel = pendingContactShift ? { morning: "Mañana", afternoon: "Tarde", night: "Noche" }[pendingContactShift] : null;
  const contactCounterRows = useMemo(() => {
    // Consult the assigned portfolio without injecting unfinished units or
    // restricting results to the current shift's pending cases.
    if (essentialSearch.trim()) return essentialRows;
    const ids = pendingContactShift ? new Set(contactGroups[pendingContactShift]) : null;
    let shiftRows = ids ? essentialRows.filter(row => ids.has(row.id)) : essentialRows;
    if (requiredUnitRow && !shiftRows.some(row => row.id === requiredUnitRow.id)) {
      shiftRows = [...shiftRows, requiredUnitRow].sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }));
    }
    const recovering = draftResumeRowId ? baseRows.find(row => row.id === draftResumeRowId) : undefined;
    if (recovering && !shiftRows.some(row => row.id === recovering.id)) return [...shiftRows, recovering].sort((a,b) => a.unitId.localeCompare(b.unitId,undefined,{numeric:true}));
    if (!currentPhysicalRow || !currentUnitAttention?.blocked || shiftRows.some(row => row.id === currentPhysicalRow.id)) return shiftRows;
    return [...shiftRows, currentPhysicalRow].sort((a,b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }));
  }, [essentialSearch, essentialRows, contactGroups, pendingContactShift, currentPhysicalRow, currentUnitAttention?.blocked, draftResumeRowId, baseRows, requiredUnitRow]);

  const draftChanges = useMemo(() => Object.fromEntries(Object.entries(collectionStatusByClient).filter(([id]) => portfolioClientIds.has(id))
    .map(([id,record]) => [id,draftOperations((confirmedManagement[id] ?? {}) as Record<string,unknown>,record as unknown as Record<string,unknown>)])
    .filter(([,ops]) => (ops as unknown[]).length)), [collectionStatusByClient, confirmedManagement, portfolioClientIds]);
  const pendingRouteEdits = Object.entries(publishedRouteAmountDraftByClient).some(([id,value]) => value !== String(activeRouteItems.find(row=>row.clientId===id)?.releaseAmount ?? ""))
    || Object.entries(publishedRouteCommentDraftByClient).some(([id,value]) => value !== (activeRouteItems.find(row=>row.clientId===id)?.comment ?? ""));
  const workspaceDataPending = Object.keys(draftChanges).length>0 || Object.keys(pendingContactDrafts).length>0 || Object.keys(recoveredRouteDrafts).length>0
    || Boolean(managementRouteDraft || fieldManagementModalClientId || unitStatusTarget || isAddPublishedRouteOpen) || pendingRouteEdits || draftFieldConflicts.length>0;
  const workspaceDraft: ReceivablesWorkspaceDraft = { changes:draftChanges, contacts:Object.values(pendingContactDrafts),conflicts:draftFieldConflicts,navigationOnly:!workspaceDataPending && Boolean(localCompletion),
    navigation:{rowId:visibleUnitId,unitId:visibleUnitCode,search:essentialSearch,searchDraft:essentialSearchDraft,filter:requestedContactFilter,workflowTab},
    forms:{managementRouteDraft,recoveredRoutes:recoveredRouteDrafts,fieldManagementModalClientId,fieldManagementDraftByClient,
      unitStatusRowId:unitStatusTarget?.id ?? null,unitStatusDraft,publishedRouteAmountDraftByClient,publishedRouteCommentDraftByClient,
      isAddPublishedRouteOpen,publishedRouteDraft,customPublishedRoute:isPublishedRouteDraftCustomRouteOpen} };
  useManagementDraftSection("workspace", { value:workspaceDraft,rowId:visibleUnitId ?? undefined,unitId:visibleUnitCode ?? undefined,
    pending:workspaceDataPending || Boolean(managementActivity && localCompletion) },
    !readOnly && managementReadReady && contactsReady && fleetUnitsLoaded && paymentsToday.ready && !managementWriteConflict, raw => {
      const saved=raw as ReceivablesWorkspaceDraft; if (!saved?.navigation || !saved.forms || !saved.changes) return;
      const referenced = [saved.navigation.rowId, ...Object.keys(saved.changes), ...(saved.conflicts ?? []).map(v=>v.clientId),
        ...(saved.contacts ?? []).map(v=>v.clientId), saved.forms.managementRouteDraft?.clientId,
        saved.forms.fieldManagementModalClientId, saved.forms.unitStatusRowId,
        ...(saved.forms.isAddPublishedRouteOpen ? [saved.forms.publishedRouteDraft?.clientId] : []),
        ...Object.keys(saved.forms.recoveredRoutes ?? {}), ...Object.keys(saved.forms.fieldManagementDraftByClient ?? {}),
        ...Object.keys(saved.forms.publishedRouteAmountDraftByClient ?? {}), ...Object.keys(saved.forms.publishedRouteCommentDraftByClient ?? {}),
        ...Object.values(managementDraft?.recovery?.data.sections ?? {}).filter(v=>v.pending).map(v=>v.rowId)];
      if (referenced.some(id=>id && !portfolioClientIds.has(id))) {
        managementDraft?.rejectRecovery("La unidad cambió de cliente o de cartera. El borrador sigue guardado: puedes revisar y copiar sus datos sin aplicarlos al cliente actual.");
        return false;
      }
      const changes={...saved.changes};for(const conflict of saved.conflicts ?? [])changes[conflict.clientId]=[...(changes[conflict.clientId] ?? []),conflict.operation];
      const restored=recoverReceivablesRecords(confirmedManagementRef.current,changes,draftUnitRowsRef.current);
      setDraftFieldConflicts(restored.conflicts);
      for(const id of restored.changed) markClientStatusAsSaving(id);
      setCollectionStatusByClient(restored.records); latestCollectionStatusByClientRef.current=restored.records;
      const forms=saved.forms, routes={...forms.recoveredRoutes,...restored.routes};setRecoveredRouteDrafts(routes);
      setManagementRouteDraft(forms.managementRouteDraft ?? Object.values(routes)[0] ?? null);
      setFieldManagementModalClientId(forms.fieldManagementModalClientId);setFieldManagementDraftByClient(forms.fieldManagementDraftByClient ?? {});
      setUnitStatusTarget(baseRows.find(row=>row.id===forms.unitStatusRowId) ?? null);setUnitStatusDraft(forms.unitStatusDraft as FleetStatus);
      setPublishedRouteAmountDraftByClient(forms.publishedRouteAmountDraftByClient ?? {});setPublishedRouteCommentDraftByClient(forms.publishedRouteCommentDraftByClient ?? {});
      setIsAddPublishedRouteOpen(Boolean(forms.isAddPublishedRouteOpen));if(forms.publishedRouteDraft)setPublishedRouteDraft(forms.publishedRouteDraft);
      setIsPublishedRouteDraftCustomRouteOpen(Boolean(forms.customPublishedRoute));
      setEssentialSearch(saved.navigation.search ?? "");setEssentialSearchDraft(saved.navigation.searchDraft ?? saved.navigation.search ?? "");
      const filter=saved.navigation.filter;if(filter==="all" || Object.prototype.hasOwnProperty.call(COLLECTION_CONTACT_FILTER_LABELS,filter))setContactCounterFilter(filter as CollectionContactFilter);
      const target=baseRows.find(row=>row.id===saved.navigation.rowId)?.id ?? restored.changed[0] ?? null;
      setDraftResumeRowId(target);setVisibleUnitId(target);setVisibleUnitCode(baseRows.find(row=>row.id===target)?.unitId ?? null);
      if(target)setContactNavigationTarget(current=>({id:target,request:(current?.request ?? 0)+1}));
      if(saved.navigation.workflowTab==="route")setWorkflowTab("route");
      const contacts=Array.isArray(saved.contacts)?saved.contacts.filter(v=>portfolioClientIds.has(v.clientId)):[];
      setPendingContactDrafts(Object.fromEntries(contacts.map(v=>[`${v.clientId}:${v.date}:${v.shift}`,v])));
      for(const contact of contacts)if(!contact.conflict)window.setTimeout(()=>void handleDailyContactAttemptChange(contact.clientId,contact.shift,contact.result,contact.date,contact),0);
      setCollectionCutMessage("Gestión pendiente recuperada. Revisa los formularios antes de enviarlos.");
    });
  useEffect(()=>{if(draftResumeRowId && managementDraft?.hasRecovered("workspace") && !managementDraft.pending)setDraftResumeRowId(null);},[draftResumeRowId,managementDraft,managementDraft?.pending]);
  useEffect(()=>{setRecoveredRouteDrafts(current=>{const next=Object.fromEntries(Object.entries(current).filter(([id,draft])=>!activeVisibleRouteItems.some(row=>row.clientId===id && row.releaseAmount===Number(draft.amount) && row.routeAssignment===draft.routeAssignment)));return Object.keys(next).length===Object.keys(current).length?current:next;});},[activeVisibleRouteItems]);
  function resolveDraftConflict(index:number,useDraft:boolean):void{
    const conflict=draftFieldConflicts[index];if(!conflict)return;
    if(useDraft){
      const current=latestCollectionStatusByClientRef.current[conflict.clientId] ?? confirmedManagementRef.current[conflict.clientId] ?? {status:"unassigned",comment:"",updatedAt:new Date().toISOString()};
      let before:unknown=current;for(const key of conflict.operation.path)before=before&&typeof before==="object"?(before as Record<string,unknown>)[key]:undefined;
      const restored=recoverReceivablesRecords({[conflict.clientId]:current},{[conflict.clientId]:[{...conflict.operation,beforePresent:true,before}]},draftUnitRowsRef.current);
      if(restored.changed.length){markClientStatusAsSaving(conflict.clientId);setCollectionStatusByClient(records=>({...records,[conflict.clientId]:restored.records[conflict.clientId]}));}
    }
    setDraftFieldConflicts(current=>current.filter((_,i)=>i!==index));
  }

  useEffect(() => {
    if (!automaticRecovery || !managementDraft || readOnly || !managementReadReady || !contactsReady || !fleetUnitsLoaded || !paymentsToday.ready || managementWriteConflict) return;
    const saved = automaticRecovery.data.sections.workspace?.value as ReceivablesWorkspaceDraft | undefined;
    const targetId = saved?.navigation?.rowId || Object.keys(saved?.changes ?? {})[0] || saved?.contacts?.[0]?.clientId;
    const target = baseRows.find(row => row.id === targetId);
    const defer = (message: string) => managementDraft.deferAutomaticRecovery(message);
    if (!saved?.navigation || !saved.forms || !saved.changes || !target || !portfolioClientIds.has(target.id)) {
      defer("El borrador sigue guardado. Revisa la unidad y la cartera desde Ver gestiones guardadas."); return;
    }
    if (saved.navigation.unitId && physicalUnitKey(saved.navigation.unitId) !== physicalUnitKey(target.unitId)) {
      defer("La unidad cambió desde que se guardó el borrador. Los datos se conservaron para revisarlos en Ver gestiones guardadas."); return;
    }
    const statusOperation = saved.changes[target.id]?.find(operation => operation.path?.[0] === "operationalReviewChecks" && operation.path[1] === "status");
    if (typeof statusOperation?.value === "string" && normalizeReviewValue(statusOperation.value) !== normalizeReviewValue(target.operationalStatus ?? "activo")) {
      defer("El estado de la unidad cambió desde la revisión pendiente. El borrador se conservó para revisarlo antes de aplicar los checks."); return;
    }
    const restoredSearch = typeof saved.navigation.search === "string" ? saved.navigation.search : "";
    const savedFilter = saved.navigation.filter;
    const restoredFilter: CollectionContactFilter = savedFilter === "all" || Object.prototype.hasOwnProperty.call(COLLECTION_CONTACT_FILTER_LABELS, savedFilter) ? savedFilter as CollectionContactFilter : "all";
    if (workflowTab !== "management" || currentPhysicalRow?.id !== target.id || essentialSearch !== restoredSearch || requestedContactFilter !== restoredFilter) {
      setWorkflowTab("management"); setDraftResumeRowId(target.id);
      setEssentialSearch(restoredSearch); setEssentialSearchDraft(restoredSearch);
      setContactCounterFilter(restoredFilter);
      setContactNavigationTarget(current => ({ id: target.id, request: (current?.request ?? 0) + 1 }));
      return;
    }
    if (sundayReservation?.enabled && !sundayReservation.owns(target.unitId)) {
      const holder = sundayReservation.forUnit(target.unitId);
      if (sundayReservation.ready && holder && holder.session_id !== managementActivity?.sessionId)
        defer(`El borrador se conservó porque ${holder.collector_name} está gestionando ${target.unitId}. Puedes pasar a otro auto y retomarlo desde Ver gestiones guardadas cuando quede disponible.`);
      return;
    }
    if (automaticRecoveryAttempt.current) return;
    automaticRecoveryAttempt.current = automaticRecovery.id;
    void (async () => {
      try {
        const session = await managementActivity?.recoverDraft();
        if (!recoveryMounted.current || managementDraft.automaticRecovery?.id !== automaticRecovery.id) return;
        const before = automaticRecovery.data.generation, current = session?.generation ?? null;
        if (!before || !current) {
          defer("No se pudo comprobar la versión del borrador. Los datos se conservaron para revisarlos en Ver gestiones guardadas."); return;
        }
        if (before.all !== current.all || before.scope !== current.scope) {
          defer("La cartera se limpió mientras la pantalla estaba cerrada. El borrador se conservó; revísalo en Ver gestiones guardadas antes de retomarlo."); return;
        }
        managementDraft.recover({ ...automaticRecovery, data: { ...automaticRecovery.data, sections: { ...automaticRecovery.data.sections,
          workspace: { ...automaticRecovery.data.sections.workspace, value: { ...saved, navigation: { ...saved.navigation,
            rowId: target.id, unitId: target.unitId, search: restoredSearch, searchDraft: restoredSearch, filter: restoredFilter, workflowTab: "management" } } }
        } } }, current);
      } catch (error) {
        if (recoveryMounted.current && managementDraft.automaticRecovery?.id === automaticRecovery.id)
          defer((error as { message?: string })?.message || "El borrador se conservó. Reintenta desde Ver gestiones guardadas.");
      } finally { automaticRecoveryAttempt.current = null; }
    })();
  }, [automaticRecovery, managementDraft, readOnly, managementReadReady, contactsReady, fleetUnitsLoaded, paymentsToday.ready, managementWriteConflict,
    workflowTab, currentPhysicalRow?.id, essentialSearch, requestedContactFilter, baseRows, portfolioClientIds, sundayReservation, managementActivity]);

  const editingNavigation = Boolean(automaticRecovery) || !fleetUnitsLoaded || !collectionsReady || !contactsReady || !paymentsToday.ready
    || workflowTab !== "management"
    || essentialSearchDraft !== essentialSearch || Boolean(selectedDetailRow || unitStatusTarget || fieldManagementModalClientId || managementRouteDraft)
    || isAddPublishedRouteOpen || isClearManagementConfirmOpen || Boolean(isSavingCollectionCut) || isClearingCollectionManagement || isExporting || isExportConfigOpen
    || Object.values(statusSavingByClient).some(Boolean) || Object.values(managementSaveErrors).some(Boolean)
    || Object.values(dailyContactSaveStatesByClient).some(states => Object.values(states).some(state => state === "saving" || state === "error"))
    || !stableEqual(collectionStatusByClient,confirmedManagement);
  const draftOperationalPending = Object.entries(managementDraft?.sections ?? {}).some(([key,section])=>section.pending && !(key==="workspace" && (section.value as ReceivablesWorkspaceDraft)?.navigationOnly));
  const activeOperationalDraft = Boolean(draftOperationalPending && managementDraft && (!managementDraft.recovery || managementDraft.hasRecovered("workspace")));
  // A saved unit can acknowledge its position even when the next unit still needs review.
  const navigationCompletionBusy = editingNavigation || activeOperationalDraft;
  const navigationBusy = navigationCompletionBusy || Boolean(currentUnitAttention?.blocked);
  const managementInProgress = Boolean(selectedDetailRow || unitStatusTarget || fieldManagementModalClientId || managementRouteDraft)
    || isAddPublishedRouteOpen || Boolean(isSavingCollectionCut)
    || Object.values(statusSavingByClient).some(Boolean) || Object.values(managementSaveErrors).some(Boolean)
    || Object.values(dailyContactSaveStatesByClient).some(states => Object.values(states).some(state => state === "saving" || state === "error"))
    || managementReadReady && !stableEqual(collectionStatusByClient,confirmedManagement)
    || managementReadReady && activeOperationalDraft;
  const clearManagementBlockedReason = !managementReadReady ? "Cargando la gestión antes de permitir la limpieza…"
    : managementInProgress ? "Termina y guarda la gestión actual antes de limpiar."
    : managementActivity?.clearReason;
  useReportManagementActivity(managementActivity, {
    editable: !readOnly,
    busy: managementInProgress,
    reservationRequired: sundayReservation?.enabled,
    authorizeReservation: sundayReservation?.authorize,
    refresh: async force => {
      if (!force && !deferredManagementRef.current) return;
      deferredManagementRef.current = false;
      await loadStreetManagementFromCloud(Boolean(force)); await loadDailyContactAttemptsFromCloud(Boolean(force));
    }
  });
  useLayoutEffect(() => {
    const busy = unitStatusSaving || autoRouteSending || Boolean(isSavingCollectionCut) || Boolean(managementWriteConflict)
      || Object.values(statusSavingByClient).some(Boolean) || Object.values(managementSaveErrors).some(Boolean)
      || Object.values(dailyContactSaveStatesByClient).some(states => Object.values(states).some(state => state === "saving" || state === "error"))
      || managementReadReady && !stableEqual(collectionStatusByClient, confirmedManagement);
    sundayReservation?.register(!readOnly && workflowTab === "management" && currentPhysicalRow ? { clientId: currentPhysicalRow.id, unitId: currentPhysicalRow.unitId, busy } : null);
  }, [sundayReservation?.register, readOnly, workflowTab, currentPhysicalRow?.id, currentPhysicalRow?.unitId, unitStatusSaving, autoRouteSending, isSavingCollectionCut,
    managementWriteConflict, statusSavingByClient, managementSaveErrors, dailyContactSaveStatesByClient, managementReadReady, collectionStatusByClient, confirmedManagement]);
  useLiveNavigation(viewStorageKey, {
    canComplete: () => !navigationCompletionBusy,
    canApply: rows => {
      const view = rows.find(row => row.key === "view")?.value as { contactFilter?: CollectionContactFilter } | undefined;
      const reset = (rows.find(row => row.key === "view")?.value as { resetId?: string } | undefined)?.resetId;
      if (reset && reset !== appliedResetRef.current) return !editingNavigation && !localCompletion;
      return !navigationBusy && (!view?.contactFilter || !filterIsBlocked(view.contactFilter));
    },
    apply: rows => {
      const view = (rows.find(row => row.key === "view")?.value ?? readReceivablesViewValue(viewStorageKey)) as { search?: string; contactFilter?: CollectionContactFilter } | null;
      const search = typeof view?.search === "string" ? view.search : essentialSearch;
      const filter = view?.contactFilter && (view.contactFilter === "all" || Object.prototype.hasOwnProperty.call(COLLECTION_CONTACT_FILTER_LABELS, view.contactFilter))
        ? view.contactFilter : requestedContactFilter;
      const resetId = (view as { resetId?: string } | null)?.resetId;
      const reset = Boolean(resetId && resetId !== appliedResetRef.current);
      if (resetId) appliedResetRef.current = resetId;
      if (reset) {
        setEssentialPortfolioFilter("all"); setEssentialOperationalFilter("all"); setEssentialManagementFilter("all");
        setEssentialPriorityLevelFilter("all"); setEssentialPlanFilter("all"); setEssentialInstallmentFilter("all");
        setEssentialPaymentDaysFilter("all"); setEssentialTenureFilter("all"); setEssentialContactChecklistFilter("all");
        setExpectedPaymentAlertFilter("none"); setRiskSignalFilter("none"); setCollectionStatusFilter("all"); setWhatsAppContactFilter("all");
      }
      const group = receivablesNavigationGroup(dataOwnerUserId, portfolioScope, normalizeEssentialFilterValue(search), filter);
      if (!reset && search === essentialSearch && filter === requestedContactFilter && !rows.some(row => row.key === `selection:${group}`)) return;
      const saved = readReceivablesSelection(viewStorageKey, group);
      setVisibleUnitId(null); setVisibleUnitCode(null);
      setEssentialSearch(search); setEssentialSearchDraft(search); setContactCounterFilter(filter);
      setContactNavigationTarget(current => ({ id: saved?.rowId ?? (reset ? baseRows[0]?.id ?? "" : ""), request: (current?.request ?? 0) + 1 }));
    },
    completed: id => {
      // A finished local management supersedes any clear already included in its ACK.
      // Adopt the reset marker so a later remote move cannot replay that old clear.
      const resetId = (readReceivablesViewValue(viewStorageKey) as { resetId?: string } | null)?.resetId;
      if (resetId) appliedResetRef.current = resetId;
      setLocalCompletion(current => current?.id === id ? null : current);
    },
    completion: () => {
      if (!localCompletion || localCompletion.key !== viewStorageKey || navigationCompletionBusy || !currentPhysicalRow) return null;
      const group = receivablesNavigationGroup(dataOwnerUserId, portfolioScope, normalizeEssentialFilterValue(essentialSearch), contactCounterFilter);
      const rowIds = contactCounterRows.map(row => row.id);
      if (!rowIds.includes(currentPhysicalRow.id)) return null;
      return { id: localCompletion.id, key: `selection:${group}`, view: { search: essentialSearch, contactFilter: contactCounterFilter },
        selection: { group, rowId: currentPhysicalRow.id, rowIds } };
    }
  });

  function changeContactCounterFilter(filter: CollectionContactFilter): void {
    if (currentUnitAttention?.blocked) { setCollectionCutMessage(currentUnitAttention.reason); return; }
    if (!collectionsReady && ["morning", "afternoon", "night", "pending"].includes(filter)) return;
    if (filterIsBlocked(filter)) return;
    if (["contactedPaid", "contactedUnpaidWithBalance", "contactedUnpaidWithoutBalance"].includes(filter) && !paymentsToday.ready) return;
    if (filter === "morning") {
      clearFilters();
      setCollectionCutMessage("");
      setContactCounterFilter("morning");
      const group = receivablesNavigationGroup(dataOwnerUserId, portfolioScope, "", "morning");
      const saved = readReceivablesSelection(viewStorageKey, group);
      const pendingIds = new Set(contactGroups.morning);
      const rowIds = baseRows.filter(row => pendingIds.has(row.id))
        .sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true })).map(row => row.id);
      const id = saved ? reconcileUnitSelection(saved, group, rowIds).rowId : rowIds[0];
      setContactNavigationTarget(current => ({ id: id ?? "", request: (current?.request ?? 0) + 1 }));
      return;
    }
    const ids = filter === "all" ? null : new Set(contactGroups[filter]);
    const target = essentialRows.find(row => !ids || ids.has(row.id));
    if (!target && filter !== "afternoon" && filter !== "night") {
      setCollectionCutMessage(filter === "all" ? "No hay unidades con los filtros actuales." : `No hay unidades en «${COLLECTION_CONTACT_FILTER_LABELS[filter]}» con los filtros actuales. El recorrido conserva todas las unidades.`);
      return;
    }
    flushStreetManagementPersist();
    setCollectionCutMessage("");
    setContactCounterFilter(filter);
    setContactNavigationTarget(current => ({ id: target?.id ?? "", request: (current?.request ?? 0) + 1 }));
  }
  const selectedHistoryCuts = useMemo(
    () => selectedHistoryDate ? getCollectionClosureCuts(collectionClosuresByDate[selectedHistoryDate]) : {},
    [collectionClosuresByDate, selectedHistoryDate]
  );
  const selectedHistoryRows = useMemo(() => {
    const rowsByClient = new Map<string, ReceivablesHistoryRow>();
    for (const option of COLLECTION_CUT_OPTIONS) {
      const closure = selectedHistoryCuts[option.key];
      if (!closure) continue;
      for (const item of closure.items) {
        const existing = rowsByClient.get(item.clientId);
        if (existing) {
          existing.cuts[option.key] = item;
          continue;
        }
        rowsByClient.set(item.clientId, {
          clientId: item.clientId,
          unitId: item.unitId,
          clientName: item.clientName,
          lastPaymentDate: item.lastPaymentDate,
          lastPaymentAt: item.lastPaymentAt,
          receivableState: item.receivableState,
          totalPending: item.totalPending,
          cuts: { [option.key]: item }
        });
      }
    }
    return Array.from(rowsByClient.values()).sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }));
  }, [selectedHistoryCuts]);
  const closureBlockers = useMemo(() => {
    const pendingManagementRows = baseRows.filter((row) => {
      const status = getEffectiveStatus(row);
      return status === "unassigned";
    });
    const pendingWhatsAppRows: ReceivableRow[] = [];
    return {
      pendingManagementRows,
      pendingWhatsAppRows
    };
  }, [baseRows, collectionStatusByClient, todayCollectionCuts]);

  function getEffectiveStatusFromMap(
    row: ReceivableRow,
    statusByClient: Record<string, CollectionStatusRecord>
  ): CollectionStatus | "" {
    const dailyStatus = getCutItemForClient("night", row.id)?.collectionStatus;
    if (statusByClient[row.id]?.isRouteTagged) return "pending";
    if (dailyStatus) return dailyStatus;
    const stored = statusByClient[row.id]?.status;
    if (stored === "unassigned" || stored === "pending" || stored === "contacted" || stored === "covered") return stored;
    if (stored === "paid") return "covered";
    if (stored === "route" || stored === "route_collection" || stored === "route_not_sent") return "pending";
    if (shouldDefaultToCovered(row)) return "covered";
    return "unassigned";
  }

  function buildClosureBlockersForStatus(statusByClient: Record<string, CollectionStatusRecord>) {
    const pendingManagementRows = baseRows.filter((row) => {
      const status = getEffectiveStatusFromMap(row, statusByClient);
      return status === "unassigned";
    });
    const pendingWhatsAppRows: ReceivableRow[] = [];
    return { pendingManagementRows, pendingWhatsAppRows };
  }
  function updateFilter<K extends keyof ReceivableFilters>(key: K, value: ReceivableFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function handleStateFilterToggle(value: ReceivableState | "all") {
    if (value === "all") {
      updateFilter("state", []);
      return;
    }
    const current = filters.state;
    if (current.includes(value)) {
      updateFilter(
        "state",
        current.filter((item) => item !== value)
      );
      return;
    }
    updateFilter("state", [...current, value]);
  }

  function applyEssentialSearch(value: string): void {
    flushStreetManagementPersist();
    setCollectionCutMessage("");
    setContactCounterFilter("all");
    if (normalizeEssentialFilterValue(value) !== normalizeEssentialFilterValue(essentialSearch)) {
      // A consultation must not keep the previous unit pinned to the results.
      setVisibleUnitId(null);
      setVisibleUnitCode(null);
      setContactNavigationTarget(current => ({ id: "", request: (current?.request ?? 0) + 1 }));
    }
    setEssentialSearch(value);
    setEssentialSearchDraft(value);
  }

  function clearFilters() {
    if (currentUnitAttention?.blocked) { setCollectionCutMessage(currentUnitAttention.reason); return; }
    flushStreetManagementPersist();
    setContactCounterFilter("all");
    setContactNavigationTarget(null);
    setFilters(DEFAULT_RECEIVABLE_FILTERS);
    setCollectionStatusFilter("all");
    setRouteTagFilter(false);
    setWhatsAppContactFilter("all");
    setEssentialSearch("");
    setEssentialSearchDraft("");
    setEssentialPortfolioFilter("all");
    setEssentialOperationalFilter("all");
    setEssentialManagementFilter("all");
    setEssentialPriorityLevelFilter("all");
    setEssentialPlanFilter("all");
    setEssentialInstallmentFilter("all");
    setEssentialPaymentDaysFilter("all");
    setEssentialTenureFilter("all");
    setEssentialContactChecklistFilter("all");
    setExpectedPaymentAlertFilter("none");
    setRiskSignalFilter("none");
    setMobileFiltersOpen(false);
  }

  function handleSort(field: ReceivableSortField) {
    if (sortField === field) return setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
    setSortField(field);
    setSortDirection("asc");
  }

  function hasPaymentToday(row: ReceivableRow): boolean {
    if (!row.lastPaymentDate) return false;
    return isToday(new Date(`${row.lastPaymentDate}T12:00:00`), now);
  }

  function hasAutoPaidStatus(row: ReceivableRow): boolean {
    return row.state === "alDia" || hasPaymentToday(row);
  }

  function hasRouteCollection(row: ReceivableRow): boolean {
    const management = collectionStatusByClient[row.id];
    if (!management) return false;
    const hasType = management.managementType === "solo_cobrar" || management.managementType === "cobrar_o_quitar" || management.managementType === "desiste" || management.managementType === "quitar";
    return hasType && !!management.managementAmount && management.managementAmount > 0;
  }

  function isNightRouteCollection(row: ReceivableRow): boolean {
    return collectionStatusByClient[row.id]?.isRouteTagged === true;
  }

  function isRouteWorkflowRow(row: ReceivableRow): boolean {
    const record = collectionStatusByClient[row.id];
    return record?.isRouteTagged === true;
  }

  function isRouteReadyToSendRow(row: ReceivableRow): boolean {
    return hasActiveOperationalClient(row)
      && isRouteWorkflowRow(row)
      && !activeVisibleRouteClientIds.has(row.id)
      && !blockingRemovedRouteClientIds.has(row.id);
  }

  function buildWhatsAppReceivableMessage(row: ReceivableRow): string {
    const groupedRows = whatsAppGroupRowsByClient.get(row.id) ?? [row];
    if (groupedRows.length > 1) return buildWhatsAppReceivableGroupMessage(groupedRows);

    const today = formatDateForTitle(now);
    const firstName = row.name.trim().split(/\s+/)[0] || row.name;
    const lastPayment = row.lastPaymentDate
      ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`))
      : "Sin pagos registrados";
    const totalPending = Math.max(0, row.totalPending);
    const overdueAmount = overdueRentForWhatsAppDate(row, now);
    const currentAmount = currentRentForWhatsApp(row, now);
    const hasOverdue = overdueAmount > 0;
    const hasCurrent = currentAmount > 0;
    const planLabel = PLAN_LABEL[row.plan]?.toLowerCase() ?? "plan";
    const currentPeriodLabel: Record<ReceivableRow["plan"], string> = {
      daily: "del dia de hoy",
      weekly: "de la semana actual",
      biweekly: "de la quincena actual",
      monthly: "del mes actual"
    };
    function installmentText(amount: number, statusLabel: string): string {
      const installments = row.rentAmount > 0 ? Math.ceil(amount / row.rentAmount) : 0;
      if (installments <= 0) return "";
      return `${installments} cuota${installments === 1 ? "" : "s"} ${planLabel}${statusLabel ? ` ${statusLabel}` : ""}`;
    }
    const mixedInstallmentsText = [
      installmentText(overdueAmount, "vencida"),
      installmentText(currentAmount, "corriente")
    ].filter(Boolean).join(" + ");

    const detailParts = [
      installmentText(overdueAmount, "vencida")
    ].filter(Boolean);
    const installmentsText = detailParts.length > 0
      ? detailParts.join(" + ")
      : "Sin cuotas pendientes";
    const message = [
      `Hola, ${firstName}.`,
      "",
      hasOverdue && hasCurrent
        ? `Le escribimos para recordarle que mantiene saldo pendiente al ${today}.`
        : hasCurrent
          ? `Le escribimos sobre el saldo corriente ${currentPeriodLabel[row.plan]}: ${formatCurrency(currentAmount)}.`
          : `Le escribimos para recordarle que tiene renta vencida al ${today}.`,
      "",
      ...(hasOverdue && hasCurrent
        ? [
            `Total pendiente: ${formatCurrency(totalPending)}.`,
            `Detalle: ${mixedInstallmentsText || "incluye renta vencida y saldo corriente"}.`
          ]
        : hasCurrent
          ? [
              `Detalle: ${installmentText(currentAmount, "corriente") || installmentsText}.`
            ]
          : [
              `Renta vencida: ${formatCurrency(overdueAmount)}.`,
              `Ultimo pago registrado: ${lastPayment}.`,
              `Detalle: ${installmentsText}.`
            ]),
      "",
      hasCurrent && !hasOverdue
        ? "Por favor, realice el pago durante el periodo correspondiente."
        : "Agradecemos pueda realizar el pago pronto.",
      "",
      "Gracias."
    ].join("\n");
    return message;
  }

  function buildWhatsAppReceivableGroupMessage(groupRows: ReceivableRow[]): string {
    const today = formatDateForTitle(now);
    const primaryRow = groupRows[0];
    const firstName = primaryRow.name.trim().split(/\s+/)[0] || primaryRow.name;
    const totalOverdueRent = groupRows.reduce((sum, item) => sum + overdueRentForWhatsAppDate(item, now), 0);
    const totalCurrentRent = groupRows.reduce((sum, item) => sum + currentRentForWhatsApp(item, now), 0);
    const totalPendingRent = groupRows.reduce((sum, item) => sum + Math.max(0, item.totalPending), 0);
    const totalOverdueInstallments = groupRows.reduce((sum, item) => {
      const amount = overdueRentForWhatsAppDate(item, now);
      return sum + (item.rentAmount > 0 ? Math.ceil(amount / item.rentAmount) : 0);
    }, 0);
    const totalCurrentInstallments = groupRows.reduce((sum, item) => {
      const amount = currentRentForWhatsApp(item, now);
      return sum + (item.rentAmount > 0 ? Math.ceil(amount / item.rentAmount) : 0);
    }, 0);
    const hasOverdue = totalOverdueRent > 0;
    const hasCurrent = totalCurrentRent > 0;
    const mixedGroupDetail = [
      totalOverdueInstallments > 0 ? `${totalOverdueInstallments} cuota${totalOverdueInstallments === 1 ? "" : "s"} vencida${totalOverdueInstallments === 1 ? "" : "s"}` : "",
      totalCurrentInstallments > 0 ? `${totalCurrentInstallments} cuota${totalCurrentInstallments === 1 ? "" : "s"} corriente${totalCurrentInstallments === 1 ? "" : "s"}` : ""
    ].filter(Boolean).join(" + ");
    const unitBlocks = groupRows.map((item) => {
      const amount = hasCurrent ? Math.max(0, item.totalPending) : overdueRentForWhatsAppDate(item, now);
      return `Unidad ${item.unitId}: ${formatCurrency(amount)}`;
    });

    return [
      `Hola, ${firstName}.`,
      "",
      hasOverdue && hasCurrent
        ? `Le escribimos para recordarle que mantiene saldo pendiente al ${today}:`
        : hasCurrent
          ? "Le escribimos sobre el saldo corriente del dia de hoy:"
          : `Le escribimos para recordarle que tiene renta vencida al ${today}:`,
      unitBlocks.join("\n"),
      hasCurrent
        ? `Total pendiente: ${formatCurrency(totalPendingRent)}.`
        : `Total renta vencida: ${formatCurrency(totalOverdueRent)}.`,
      ...(hasOverdue && hasCurrent ? [`Detalle: ${mixedGroupDetail || "incluye renta vencida y saldo corriente"}.`] : []),
      "",
      hasCurrent && !hasOverdue
        ? "Por favor, realice el pago durante el periodo correspondiente."
        : "Agradecemos pueda realizar el pago pronto.",
      "",
      "Gracias."
    ].join("\n");
  }

  function getWhatsAppGroupRows(row: ReceivableRow): ReceivableRow[] | undefined {
    return whatsAppGroupRowsByClient.get(row.id);
  }

  function getStatementGroupRows(row: ReceivableRow): ReceivableRow[] | undefined {
    return statementGroupRowsByClient.get(row.id);
  }

  function getEffectiveStatus(row: ReceivableRow): CollectionStatus | "" {
    const dailyStatus = getCutItemForClient("night", row.id)?.collectionStatus;
    if (collectionStatusByClient[row.id]?.isRouteTagged) return "pending";
    if (dailyStatus) return dailyStatus;
    const stored = collectionStatusByClient[row.id]?.status;
    if (stored === "unassigned" || stored === "pending" || stored === "contacted" || stored === "covered") return stored;
    if (stored === "paid") return "covered";
    if (stored === "route" || stored === "route_collection" || stored === "route_not_sent") return "pending";
    if (shouldDefaultToCovered(row)) return "covered";
    return "unassigned";
  }

  function getWorkflowStatus(row: ReceivableRow): CollectionStatus | "" {
    if (workflowTab === "route" && collectionStatusByClient[row.id]?.isRouteTagged) return "pending";
    return getEffectiveStatus(row);
  }

  function getCutItemForClient(cutKey: CollectionCutKey, clientId: string): CollectionClosureItem | undefined {
    return todayCollectionCuts[cutKey]?.items.find((item) => item.clientId === clientId);
  }

  function isTerminalForCut(cutKey: CollectionCutKey, status: CollectionStatus): boolean {
    if (status === "covered") return true;
    if (cutKey === "morning") return status === "reminder" || status === "paid";
    if (cutKey === "afternoon") return status === "paid";
    return status === "route" || status === "route_collection" || status === "route_not_sent";
  }

  function isRowEligibleForCut(row: ReceivableRow, cutKey: CollectionCutKey): boolean {
    if (cutKey === "morning") return true;
    const morningItem = getCutItemForClient("morning", row.id);
    if (morningItem && isTerminalForCut("morning", morningItem.collectionStatus)) return false;
    if (cutKey === "afternoon") return true;
    const afternoonItem = getCutItemForClient("afternoon", row.id);
    if (afternoonItem && isTerminalForCut("afternoon", afternoonItem.collectionStatus)) return false;
    return true;
  }

  function handleSupportNoteChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    const note = normalizeSupportNote(value);
    const nowIso = new Date().toISOString();
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: previous?.status ?? "unassigned",
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType,
        managementAmount: previous?.managementAmount,
        managementComment: previous?.managementComment,
        managementUpdatedAt: previous?.managementUpdatedAt,
        routeReleaseAmount: previous?.routeReleaseAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: note,
        supportNoteUpdatedAt: nowIso,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function handleContactTimeChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    const contactTime = normalizeContactTime(value);
    const nowIso = new Date().toISOString();
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: previous?.status ?? "unassigned",
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        contactTime,
        contactTimeUpdatedAt: nowIso
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function contactClientLabel(clientId: string): string {
    const row = draftUnitRowsRef.current.get(clientId);
    return [row?.unitId.trim(), row?.name.trim()].filter(Boolean).join(" · ") || "Cliente sin identificar";
  }

  function setDailyContactSaveState(
    clientId: string,
    shift: DailyContactShift,
    state: DailyContactSaveStates[DailyContactShift] | undefined
  ): void {
    setDailyContactSaveStatesByClient((current) => {
      const clientStates = { ...(current[clientId] ?? {}) };
      if (state) clientStates[shift] = state;
      else delete clientStates[shift];
      const next = { ...current };
      if (Object.keys(clientStates).length > 0) next[clientId] = clientStates;
      else delete next[clientId];
      return next;
    });
  }

  function writePendingContact(key: string, value?: PendingContactDraft): void {
    const next = { ...pendingContactsRef.current };
    if (value) next[key] = value; else delete next[key];
    pendingContactsRef.current = next;
    setPendingContactDrafts(next);
  }

  function handleDailyContactAttemptChange(
    clientId: string, shift: DailyContactShift, result: DailyContactResult | "pending", contactDate = todayDateKey,
    restored?: PendingContactDraft
  ): Promise<void> {
    const key = `${clientId}:${contactDate}:${shift}`;
    const running = contactWritesRef.current.get(key);
    if (running) return running;
    const draft = restored ?? pendingContactsRef.current[key] ?? { clientId, date: contactDate, shift, result,
      expected: contactDate === todayDateKey ? dailyContactCloudAttemptsByClient[clientId]?.[shift] ?? null : null };
    const promise = persistDailyContactAttempt(clientId, shift, result, contactDate, draft)
      .finally(() => { if (contactWritesRef.current.get(key) === promise) contactWritesRef.current.delete(key); });
    contactWritesRef.current.set(key, promise);
    return promise;
  }

  async function persistDailyContactAttempt(
    clientId: string,
    shift: DailyContactShift,
    result: DailyContactResult | "pending", contactDate: string, draft: PendingContactDraft
  ): Promise<void> {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    if (contactDate === todayDateKey && shiftAccess[shift].locked) return;
    const row = baseRows.find((item) => item.id === clientId);
    if (!row || !hasActiveOperationalClient(row)) return;
    const saveKey = `${clientId}:${contactDate}:${shift}`;
    const contactSaveError = `No se pudo guardar el contacto de ${contactClientLabel(clientId)} en la nube. El cambio sigue pendiente; pulsa «Reintentar guardado».`;
    const contactSessionError = `El contacto de ${contactClientLabel(clientId)} sigue pendiente: se necesita una sesión con acceso a la nube para guardarlo.`;
    const clearContactError = () => setCollectionCutMessage(current => current === contactSaveError || current === contactSessionError ? null : current);
    clearContactError();
    writePendingContact(saveKey, { ...draft, result });
    const saveToken = (dailyContactSaveTokenRef.current[saveKey] ?? 0) + 1;
    const completionScope = completionScopeRef.current;
    dailyContactSaveTokenRef.current[saveKey] = saveToken;
    const previousTimer = dailyContactSavedTimerRef.current[saveKey];
    if (previousTimer) window.clearTimeout(previousTimer);
    delete dailyContactSavedTimerRef.current[saveKey];
    setDailyContactSaveState(clientId, shift, "saving");

    if (!dataOwnerUserId) {
      setDailyContactSaveState(clientId, shift, "error");
      setCollectionCutMessage(contactSessionError);
      return;
    }

    try {
      const activity = managementActivityRef.current;
      const save = async () => {
        if (!activity) return saveCloudDailyContactAttempt(dataOwnerUserId, clientId, contactDate, shift, result);
        try {
          return await saveProtectedContact(await activity.ensure(), clientId, contactDate, shift, result, draft.expected ?? null);
        } catch (error) {
          if ((error as { code?: string })?.code !== "55000") throw error;
          return saveProtectedContact(await activity.renew(), clientId, contactDate, shift, result, draft.expected ?? null);
        }
      };
      const saved = await save();
      if (dailyContactSaveTokenRef.current[saveKey] !== saveToken) return;
      if(contactDate===todayDateKey)applyDailyContactCloudAttempt(saved);
      writePendingContact(saveKey);
      if (completionScope === completionScopeRef.current) setLocalCompletion({ id: crypto.randomUUID(), key: completionScope });
      setDailyContactSaveState(clientId, shift, "saved");
      clearContactError();
      dailyContactSavedTimerRef.current[saveKey] = window.setTimeout(() => {
        if (dailyContactSaveTokenRef.current[saveKey] !== saveToken) return;
        setDailyContactSaveState(clientId, shift, undefined);
        delete dailyContactSavedTimerRef.current[saveKey];
      }, 2500);
    } catch (error) {
      if (dailyContactSaveTokenRef.current[saveKey] !== saveToken) return;
      if ((error as { code?: string })?.code === "CXC_CONTACT_CONFLICT") {
        writePendingContact(saveKey, { ...draft, result, conflict: true });
        setDailyContactSaveState(clientId, shift, "error");
        setCollectionCutMessage("Un check cambió en otra pestaña. Conservamos tu cambio pendiente para que elijas qué guardar.");
        await loadDailyContactAttemptsFromCloud(true).catch(() => undefined);
        return;
      }
      console.error("No se pudo guardar el checklist de contacto en la nube.", error);
      setDailyContactSaveState(clientId, shift, "error");
      setCollectionCutMessage(contactSaveError);
    }
  }

  async function resolveContactConflict(contact: PendingContactDraft, useDraft: boolean): Promise<void> {
    const key = `${contact.clientId}:${contact.date}:${contact.shift}`;
    if (contactWritesRef.current.has(key) || !dataOwnerUserId) return;
    try {
      const attempts = await loadCloudDailyContactAttempts(dataOwnerUserId, contact.date, true);
      const saved = attempts.find(row => row.clientId === contact.clientId && row.shift === contact.shift);
      if (contact.date === todayDateKey) {
        if (saved) applyDailyContactCloudAttempt(saved);
        else setDailyContactCloudAttemptsByClient(current => {
          const next = { ...current }, shifts = { ...next[contact.clientId] };
          delete shifts[contact.shift]; next[contact.clientId] = shifts;
          return next;
        });
      }
      setCollectionCutMessage(current => current?.startsWith("Un check cambió") ? null : current);
      if (!useDraft) {
        writePendingContact(key);
        setDailyContactSaveState(contact.clientId, contact.shift, undefined);
      } else {
        const expected = saved ? { result: saved.result, updatedAt: saved.updatedAt } : null;
        await handleDailyContactAttemptChange(contact.clientId, contact.shift, contact.result, contact.date, { ...contact, expected, conflict: false });
      }
    } catch {
      setCollectionCutMessage("No se pudo comprobar el check guardado. Tu cambio pendiente se conserva; vuelve a intentarlo.");
    }
  }

  async function saveCurrentManagement(clientId: string): Promise<boolean> {
    if (saveNextBusyRef.current || readOnly || !managementReadReady || managementWriteConflict) return false;
    saveNextBusyRef.current = true;
    const epoch = persistenceEpochRef.current, owner = dataOwnerUserIdRef.current;
    try {
      // Blur commits row drafts before this click. Wait for those state updates,
      // then drain the real write queue, including edits made during a save.
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
        if (persistStreetTimerRef.current) window.clearTimeout(persistStreetTimerRef.current);
        persistStreetTimerRef.current = null;
        const snapshot = latestCollectionStatusByClientRef.current;
        await enqueueStreetManagementPersist(snapshot, stableSerialize(snapshot), owner, onStreetManagementPersistRef.current);
        await Promise.all([...contactWritesRef.current].filter(([key]) => key.startsWith(`${clientId}:`)).map(([, write]) => write));
        await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
        if (epoch !== persistenceEpochRef.current || owner !== dataOwnerUserIdRef.current) return false;
        if (managementSaveErrorsRef.current[clientId] || draftConflictsRef.current.some(conflict => conflict.clientId === clientId)
          || Object.values(pendingContactsRef.current).some(contact => contact.clientId === clientId)) return false;
        if (stableEqual(latestCollectionStatusByClientRef.current[clientId], confirmedManagementRef.current[clientId])) return true;
      }
      return false;
    } finally { saveNextBusyRef.current = false; }
  }

  function handleOperationalReviewChange(clientId: string, operationalStatus: string, check: OperationalReviewCheck, checked: boolean): void {
    if (!canManageSundayClient(clientId)) return;
    const row = baseRows.find(item => item.id === clientId);
    if (isCollectionLocked || !row || !portfolioClientIds.has(clientId) || normalizeReviewValue(row.operationalStatus ?? "activo") !== normalizeReviewValue(operationalStatus)) return;
    if (check === "billingGroupAbsent" && normalizeReviewValue(operationalStatus) !== "libre") return;
    const reviewRules = operationalReviewProgress(undefined, row.unitId, operationalStatus);
    if (check === "whatsAppBalancesReviewed" && !reviewRules.requiresWhatsAppCheck
      || check === "workshopConfirmed" && !reviewRules.requiresWorkshopCheck
      || check === "gpsReviewed" && reviewRules.requiresWhatsAppCheck) return;
    markClientStatusAsSaving(clientId);
    const nowIso = new Date().toISOString();
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const progress = operationalReviewProgress(previous, row.unitId, operationalStatus, todayDateKey);
      const checks = { unitId: row.unitId, status: normalizeReviewValue(operationalStatus), gpsReviewed: progress.gpsReviewed,
        billingGroupAbsent: progress.billingGroupAbsent, whatsAppBalancesReviewed: progress.whatsAppBalancesReviewed,
        workshopConfirmed: progress.workshopConfirmed, [check]: checked, updatedAt: nowIso };
      const reviewed = operationalReviewProgress({ operationalReviewChecks: checks }, row.unitId, operationalStatus).complete;
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: previous?.status ?? "unassigned",
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        operationalReviewStatus: reviewed ? normalizeEssentialFilterValue(operationalStatus) : undefined,
        operationalReviewedAt: reviewed ? nowIso : undefined,
        operationalReviewChecks: checks
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function computeCutTotals(items: CollectionClosureItem[]): Record<CollectionStatus, number> {
    const totals = createEmptyCollectionStatusCounts();
    for (const item of items) totals[item.collectionStatus] += 1;
    return totals;
  }

  async function clearLiveCollectionStatusAfterClosure(): Promise<void> {
    if (readOnly) throw new Error("El usuario no tiene permiso para editar cuentas por cobrar.");
    if (!canClearPortfolioManagement) throw new Error("Solo puedes limpiar la gestión de tu cartera asignada.");
    if (isLocalContactCopy()) {
      if (!dataOwnerUserId) throw new Error("No se ha identificado al propietario de la copia.");
      await clearCloudDailyContactAttempts(dataOwnerUserId, todayDateKey, portfolioScope === "all" ? undefined : portfolioClientIds);
      await loadDailyContactAttemptsFromCloud();
      setDailyContactSaveStatesByClient({});
      return;
    }
    flushStreetManagementPersist();
    await streetPersistQueueRef.current;
    const scopeSnapshot = (records: Record<string, CollectionStatusRecord>) => portfolioScope === "all" ? records
      : Object.fromEntries(Object.entries(records).filter(([id]) => portfolioClientIds.has(id)));
    if (!stableEqual(scopeSnapshot(latestCollectionStatusByClientRef.current),scopeSnapshot(confirmedManagementRef.current))) {
      throw new Error("Hay cambios sin guardar. Guarda la gestión antes de limpiarla.");
    }
    const nowIso = new Date().toISOString();
    const activeRouteStatus: Record<string, CollectionStatusRecord> = {};
    for (const [clientId, record] of Object.entries(latestCollectionStatusByClientRef.current)) {
      if (!record.isRouteTagged) {
        const preservedSupportNote = record.supportNote ?? "";
        if ((record.priorityDebtCap && record.priorityDebtCap > 0) || preservedSupportNote.trim()) {
          activeRouteStatus[clientId] = {
            status: "unassigned",
            comment: "",
            updatedAt: nowIso,
            supportNote: preservedSupportNote || undefined,
            supportNoteUpdatedAt: preservedSupportNote ? record.supportNoteUpdatedAt ?? nowIso : undefined,
            priorityDebtCap: record.priorityDebtCap,
            priorityDebtCapUpdatedAt: record.priorityDebtCap && record.priorityDebtCap > 0
              ? record.priorityDebtCapUpdatedAt ?? nowIso
              : undefined
          };
        }
        continue;
      }
      activeRouteStatus[clientId] = {
        ...record,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: record.routeTaggedAt ?? record.updatedAt ?? nowIso,
        updatedAt: nowIso
      };
    }
    for (const item of activeRouteItemsRef.current.filter(item => !item.removedAt && !item.routeInactiveAt)) {
      activeRouteStatus[item.clientId] = buildManagementRecordFromActiveRouteItem(
        item,
        latestCollectionStatusByClientRef.current[item.clientId],
        nowIso
      );
    }
    const nextStatusByClient = activeRouteStatus;
    if (persistStreetTimerRef.current) {
      window.clearTimeout(persistStreetTimerRef.current);
      persistStreetTimerRef.current = null;
    }
    // Finish pending writes before checking the expected cloud snapshot.
    await streetPersistQueueRef.current;
    let savedStatus = nextStatusByClient;
    if (dataOwnerUserId) {
      const cloudData = await clearConfirmedManagement(dataOwnerUserId, todayDateKey, confirmedManagementRef.current as Record<string, unknown>, nextStatusByClient as Record<string, unknown>, portfolioScope, portfolioRevision, managementActivityRef.current?.sessionId);
      savedStatus = parseCollectionStatusMapFromStorage(JSON.stringify(cloudData));
    } else if (portfolioScope !== "all") {
      throw new Error("No se ha identificado al propietario de la cartera.");
    } else if (onStreetManagementPersist) {
      const ok = await onStreetManagementPersist(nextStatusByClient as Record<string, unknown>);
      if (ok === false) throw new Error("No se pudieron limpiar los estados vivos de cobranza.");
    }
    dailyContactLoadIdRef.current += 1;
    optimisticStatusByClientRef.current = {};
    saveTokenByClientRef.current = {};
    completedManagementTokensRef.current = {}; completionIntentTokensRef.current = {};
    latestCollectionStatusByClientRef.current = savedStatus;
    lastStreetSnapshotRef.current = stableSerialize(savedStatus);
    confirmedManagementRef.current = savedStatus;
    setConfirmedManagement(savedStatus);
    streetPersistPendingRef.current = false;
    setStatusSavingByClient({});
    setManagementSaveErrors({});
    setDailyContactCloudAttemptsByClient(current => portfolioScope === "all" ? {}
      : Object.fromEntries(Object.entries(current).filter(([id]) => !portfolioClientIds.has(id))));
    setDailyContactSaveStatesByClient({});
    setCollectionStatusByClient(savedStatus);
  }

  async function handleClearCollectionManagement(): Promise<void> {
    if (!canConfirmClearManagement || !canClearPortfolioManagement || isClearingCollectionManagement) return;
    if (managementInProgress) { setCollectionCutMessage("Termina y guarda la gestión actual antes de limpiar."); return; }
    if (managementActivityRef.current?.clearBlocked) { setCollectionCutMessage(managementActivityRef.current.clearReason); return; }
    setCollectionCutMessage(null);
    setClearManagementError(null);
    setExportError(null);
    setIsClearingCollectionManagement(true);
    try {
      await clearLiveCollectionStatusAfterClosure();
      setLocalCompletion(null);
      setEssentialSearch(""); setEssentialSearchDraft(""); setContactCounterFilter("morning");
      setEssentialPortfolioFilter("all"); setEssentialOperationalFilter("all"); setEssentialManagementFilter("all");
      setEssentialPriorityLevelFilter("all"); setEssentialPlanFilter("all"); setEssentialInstallmentFilter("all");
      setEssentialPaymentDaysFilter("all"); setEssentialTenureFilter("all"); setEssentialContactChecklistFilter("all");
      setExpectedPaymentAlertFilter("none"); setRiskSignalFilter("none");
      setVisibleUnitId(null); setVisibleUnitCode(null);
      setContactNavigationTarget(current => ({ id: baseRows[0]?.id ?? "", request: (current?.request ?? 0) + 1 }));
      setCollectionStatusFilter("all");
      setWhatsAppContactFilter("all");
      setFieldManagementModalClientId(null);
      setIsRouteExportMenuOpen(false);
      setIsClearManagementConfirmOpen(false);
      setClearManagementConfirmation("");
      setCollectionCutMessage(isLocalContactCopy() ? "Checks de prueba limpiados. Cuentas por cobrar no se modificó." : portfolioScope === "all"
        ? "Gestión limpiada. Las notas se conservaron y la Ruta en calle se mantuvo activa."
        : `Gestión de ${portfolioLabel(portfolioScope, portfolioConfig)} limpiada. Las demás carteras, las notas y las rutas se conservaron.`);
    } catch (error) {
      console.error("No se pudo limpiar la gestion de cobranza.", error);
      const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message : "Reintenta sin cerrar esta pantalla.";
      setClearManagementError(message);
      setCollectionCutMessage(`No se confirmó la limpieza. ${message}`);
    } finally {
      setIsClearingCollectionManagement(false);
    }
  }

  function cancelClearCollectionManagement(): void {
    if (isClearingCollectionManagement) return;
    setIsClearManagementConfirmOpen(false);
    setClearManagementConfirmation("");
    setClearManagementError(null);
  }

  function applyCollectionCutStatus(clientId: string, nextStatus: CollectionStatus, contactTime?: string): void {
    if (isCollectionLocked) return;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const normalizedStatus: CollectionStatus = previous?.isRouteTagged ? "pending" : nextStatus;
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: normalizedStatus,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.isRouteTagged ? previous.managementType : undefined,
        managementAmount: previous?.isRouteTagged ? previous.managementAmount : undefined,
        managementComment: previous?.isRouteTagged ? previous.managementComment : "",
        managementUpdatedAt: previous?.isRouteTagged ? previous.managementUpdatedAt : undefined,
        routeReleaseAmount: previous?.isRouteTagged ? previous.routeReleaseAmount : undefined,
        routeReleaseUpdatedAt: previous?.isRouteTagged ? previous.routeReleaseUpdatedAt : undefined,
        routeAssignment: previous?.isRouteTagged ? previous.routeAssignment : undefined,
        routeAssignmentUpdatedAt: previous?.isRouteTagged ? previous.routeAssignmentUpdatedAt : undefined,
        routeUrgency: previous?.isRouteTagged ? previous.routeUrgency : undefined,
        routeUrgencyUpdatedAt: previous?.isRouteTagged ? previous.routeUrgencyUpdatedAt : undefined,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        contactTime: normalizedStatus === "pending" ? contactTime ?? previous?.contactTime : previous?.contactTime,
        contactTimeUpdatedAt: normalizedStatus === "pending" && contactTime ? nowIso : previous?.contactTimeUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function handleCollectionCutStatusChange(cutKey: CollectionCutKey, clientId: string, nextStatus: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked || cutKey !== "night") return;
    if (collectionStatusByClient[clientId]?.isRouteTagged && nextStatus !== "pending") return;
    applyCollectionCutStatus(clientId, nextStatus as CollectionStatus);
  }

  async function handleRouteTagChange(clientId: string, tagged: boolean): Promise<boolean> {
    if (!canManageSundayClient(clientId)) return false;
    if (isCollectionLocked) return false;
    if (!tagged) {
      if (activeVisibleRouteClientIds.has(clientId)) return handleRemoveFromPublishedRoute(clientId);
      return handleRemoveFromRoute(clientId);
    }
    const routeCandidate = baseRows.find((row) => row.id === clientId);
    if (!routeCandidate || !hasActiveOperationalClient(routeCandidate)) return false;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: previous?.managementAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: previous?.managementUpdatedAt ?? nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        routeUrgency: previous?.routeUrgency ?? "normal",
        routeUrgencyUpdatedAt: previous?.routeUrgencyUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        contactTime: previous?.contactTime,
        contactTimeUpdatedAt: previous?.contactTimeUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return { ...current, [clientId]: updatedRecord };
    });
    return true;
  }

  function handlePrioritySendToRoute(request: PriorityRouteRequest): void {
    if (isCollectionLocked) return;
    const routeCandidate = baseRows.find((row) => row.id === request.clientId);
    if (!routeCandidate || !hasActiveOperationalClient(routeCandidate)) return;
    const routeAssignment = normalizeRouteAssignment(request.routeAssignment);
    if (!routeAssignment || !(request.releaseAmount > 0)) return;
    const nowIso = new Date().toISOString();
    const releaseAmount = Math.round((request.releaseAmount + Number.EPSILON) * 100) / 100;
    markClientStatusAsSaving(request.clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[request.clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: request.managementType,
        managementAmount: releaseAmount,
        managementComment: normalizeFieldManagementComment(request.comment),
        managementUpdatedAt: nowIso,
        routeReleaseAmount: releaseAmount,
        routeReleaseUpdatedAt: nowIso,
        routeAssignment,
        routeAssignmentUpdatedAt: nowIso,
        routeUrgency: normalizeRouteUrgency(request.urgency),
        routeUrgencyUpdatedAt: request.urgency === "normal" ? undefined : nowIso,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        contactTime: previous?.contactTime,
        contactTimeUpdatedAt: previous?.contactTimeUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt,
        priorityDebtCap: previous?.priorityDebtCap,
        priorityDebtCapUpdatedAt: previous?.priorityDebtCapUpdatedAt
      };
      optimisticStatusByClientRef.current[request.clientId] = updatedRecord;
      return { ...current, [request.clientId]: updatedRecord };
    });
    setRouteExportMessage(`${routeCandidate.unitId} · Preparada para envío automático a ${routeAssignment}.`);
  }

  function handleOpenManagementRoute(clientId: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const row = baseRows.find((item) => item.id === clientId);
    if (!row || !hasActiveOperationalClient(row)) return;
    const priorityItem = essentialPriorityByClient.get(clientId);
    setManagementRouteDraft({
      clientId: row.id,
      unitId: row.unitId,
      clientName: row.name,
      amount: row.overdueBalance > 0 ? String(Math.round(row.overdueBalance)) : "",
      routeAssignment: "",
      customRoute: false,
      managementType: "solo_cobrar",
      urgency: priorityItem ? routeUrgencyForPriority(priorityItem.level) : "normal",
      comment: ""
    });
  }

  function handleSaveManagementRoute(): void {
    if (managementRouteDraft && !canManageSundayClient(managementRouteDraft.clientId)) return;
    if (!managementRouteDraft) return;
    const releaseAmount = Number(managementRouteDraft.amount);
    const routeAssignment = normalizeRouteAssignment(managementRouteDraft.routeAssignment);
    if (!(releaseAmount > 0) || !routeAssignment) return;
    handlePrioritySendToRoute({
      clientId: managementRouteDraft.clientId,
      releaseAmount,
      routeAssignment,
      managementType: managementRouteDraft.managementType,
      urgency: managementRouteDraft.urgency,
      comment: managementRouteDraft.comment.trim()
    });
    setManagementRouteDraft(null);
  }

  function handlePriorityDebtCapChange(clientId: string, value: number | null): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const normalizedValue = value && value > 0
      ? Math.round((value + Number.EPSILON) * 100) / 100
      : undefined;
    const previous = collectionStatusByClient[clientId];
    if (!previous && normalizedValue === undefined) return;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const currentRecord = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...currentRecord,
        status: currentRecord?.status ?? "unassigned",
        comment: currentRecord?.comment ?? "",
        updatedAt: nowIso,
        priorityDebtCap: normalizedValue,
        priorityDebtCapUpdatedAt: nowIso
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return { ...current, [clientId]: updatedRecord };
    });
  }

  function handleRouteWorkflowStatusChange(clientId: string, nextStatus: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    if (!ROUTE_COLLECTION_STATUS_OPTIONS.some((option) => option.value === nextStatus)) return;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: previous?.managementAmount ?? previous?.routeReleaseAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: previous?.managementUpdatedAt ?? nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount ?? previous?.managementAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt ?? nowIso,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function handleRouteManagementTypeChange(clientId: string, managementType: FieldManagementType): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType,
        managementAmount: previous?.managementAmount ?? previous?.routeReleaseAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount ?? previous?.managementAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt
          ?? (previous?.routeReleaseAmount || previous?.managementAmount ? nowIso : undefined),
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    updatePublishedRouteItem(clientId, (item) => ({ ...item, managementType }));
  }

  function handleRouteManagementCommentChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const nowIso = new Date().toISOString();
    const managementComment = normalizeFieldManagementComment(value);
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: previous?.managementAmount ?? previous?.routeReleaseAmount,
        managementComment,
        managementUpdatedAt: nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount ?? previous?.managementAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    updatePublishedRouteItem(clientId, (item) => ({ ...item, comment: managementComment }));
  }

  function handleRouteAssignmentChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const routeAssignment = normalizeRouteAssignment(value);
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: previous?.managementAmount ?? previous?.routeReleaseAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: previous?.managementUpdatedAt ?? nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount ?? previous?.managementAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment,
        routeAssignmentUpdatedAt: routeAssignment ? nowIso : undefined,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    updatePublishedRouteItem(clientId, (item) => ({
      ...item,
      routeAssignment,
      zone: activeRouteFilterValue(item.routeAssignment) === activeRouteFilterValue(routeAssignment)
        ? item.zone
        : undefined
    }));
  }

  function handleRouteUrgencyChange(clientId: string, value: RouteUrgency): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const routeUrgency = normalizeRouteUrgency(value);
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: previous?.managementAmount ?? previous?.routeReleaseAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: previous?.managementUpdatedAt ?? nowIso,
        routeReleaseAmount: previous?.routeReleaseAmount ?? previous?.managementAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        routeUrgency,
        routeUrgencyUpdatedAt: routeUrgency === "normal" ? undefined : nowIso,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    updatePublishedRouteItem(clientId, (item) => ({
      ...item,
      urgency: routeUrgency
    }));
  }

  function buildManagementRecordFromActiveRouteItem(
    item: ActiveRouteItem,
    previous: CollectionStatusRecord | undefined,
    nowIso: string
  ): CollectionStatusRecord {
    const routeAssignment = normalizeRouteAssignment(item.routeAssignment ?? "");
    const routeUrgency = normalizeRouteUrgency(item.urgency);

    return {
      ...previous,
      status: "pending",
      isRouteTagged: true,
      routeTaggedAt: previous?.routeTaggedAt ?? item.routeStartedAt ?? item.publishedAt ?? nowIso,
      comment: previous?.comment ?? "",
      updatedAt: nowIso,
      managementType: item.managementType ?? previous?.managementType ?? "solo_cobrar",
      managementAmount: item.releaseAmount > 0 ? item.releaseAmount : undefined,
      managementComment: normalizeFieldManagementComment(item.comment ?? previous?.managementComment ?? ""),
      managementUpdatedAt: nowIso,
      routeReleaseAmount: item.releaseAmount > 0 ? item.releaseAmount : undefined,
      routeReleaseUpdatedAt: item.releaseAmount > 0 ? nowIso : undefined,
      routeAssignment,
      routeAssignmentUpdatedAt: routeAssignment ? nowIso : undefined,
      routeUrgency,
      routeUrgencyUpdatedAt: routeUrgency === "normal" ? undefined : nowIso,
      whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
      whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
      whatsAppMessageText: previous?.whatsAppMessageText,
      supportNote: previous?.supportNote,
      supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
      contactTime: previous?.contactTime,
      contactTimeUpdatedAt: previous?.contactTimeUpdatedAt,
      paymentPromiseDate: previous?.paymentPromiseDate,
      paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
    };
  }

  function syncActiveRouteItemsToManagement(items: ActiveRouteItem[], successMessage?: string): void {
    if (isCollectionLocked) {
      setActiveRouteMessage("");
      setActiveRouteError(`La gestion de ${receivablesDateLabel} ya esta cerrada.`);
      return;
    }
    const visibleItems = items.filter((item) => !item.removedAt);
    if (visibleItems.length === 0) return;
    const nowIso = new Date().toISOString();
    for (const item of visibleItems) markClientStatusAsSaving(item.clientId);
    setCollectionStatusByClient((current) => {
      const next = { ...current };
      for (const item of visibleItems) {
        const updatedRecord = buildManagementRecordFromActiveRouteItem(item, current[item.clientId], nowIso);
        next[item.clientId] = updatedRecord;
        optimisticStatusByClientRef.current[item.clientId] = updatedRecord;
      }
      return next;
    });
    if (successMessage) {
      setActiveRouteError("");
      setActiveRouteMessage(successMessage);
    }
  }

  async function handleRemoveFromRoute(clientId: string): Promise<boolean> {
    if (!canManageSundayClient(clientId)) return false;
    if (isCollectionLocked) return false;
    const previousRecord = collectionStatusByClient[clientId];
    let removedAt = new Date().toISOString();
    setActiveRouteError("");
    try {
      if (dataOwnerUserId) {
        removedAt = await removeCloudActiveRouteItemFromReceivables({
          userId: dataOwnerUserId,
          clientId,
          expectedUpdatedAt: previousRecord?.updatedAt
        });
      }
      const nextActiveRouteItems: ActiveRouteItem[] = activeRouteItemsRef.current.map((item) => (
        item.clientId === clientId && !item.removedAt
          ? { ...item, inCustody: false, custodySince: undefined, removedAt, removedReason: "manual_management" }
          : item
      ));
      activeRouteItemsRef.current = nextActiveRouteItems;
      setActiveRouteItems(nextActiveRouteItems);
      markClientStatusAsSaving(clientId);
      setCollectionStatusByClient((current) => {
        const previous = current[clientId];
        if (!previous) return current;
        const updatedRecord = buildPendingRouteRecord(previous, removedAt);
        optimisticStatusByClientRef.current[clientId] = updatedRecord;
        return {
          ...current,
          [clientId]: updatedRecord
        };
      });
      setActiveRouteMessage("La unidad fue retirada de Ruta en calle y volvió a Pendiente.");
      return true;
    } catch (error) {
      console.error("No se pudo sacar de la Ruta en calle.", error);
      setActiveRouteError("No se pudo sacar de la Ruta en calle. Actualiza e intenta nuevamente.");
      return false;
    }
  }

  async function handleRemoveFromPublishedRoute(clientId: string): Promise<boolean> {
    if (!canManageSundayClient(clientId)) return false;
    if (readOnly) return false;
    setActiveRouteError("");
    const previousRecord = collectionStatusByClient[clientId];
    let removedAt = new Date().toISOString();
    try {
      if (dataOwnerUserId) {
        removedAt = await removeCloudActiveRouteItemFromReceivables({
          userId: dataOwnerUserId,
          clientId,
          expectedUpdatedAt: previousRecord?.updatedAt
        });
      }
      setPublishedRouteAmountDraftByClient((current) => {
        const next = { ...current };
        delete next[clientId];
        return next;
      });
      setPublishedRouteCommentDraftByClient((current) => {
        const next = { ...current };
        delete next[clientId];
        return next;
      });
      const nextActiveRouteItems: ActiveRouteItem[] = activeRouteItemsRef.current.map((item) => (
        item.clientId === clientId && !item.removedAt
          ? { ...item, inCustody: false, custodySince: undefined, removedAt, removedReason: "manual_management" }
          : item
      ));
      activeRouteItemsRef.current = nextActiveRouteItems;
      setActiveRouteItems(nextActiveRouteItems);
      markClientStatusAsSaving(clientId);
      setCollectionStatusByClient((current) => {
        const previous = current[clientId];
        const updatedRecord = buildPendingRouteRecord(previous, removedAt);
        optimisticStatusByClientRef.current[clientId] = updatedRecord;
        return {
          ...current,
          [clientId]: updatedRecord
        };
      });
      setActiveRouteMessage("La unidad fue retirada de Ruta en calle y volvió a Pendiente.");
      return true;
    } catch (error) {
      console.error("No se pudo sacar de la Ruta en calle.", error);
      setActiveRouteError("No se pudo sacar de la Ruta en calle. Actualiza e intenta nuevamente.");
      return false;
    }
  }

  function updatePublishedRouteItem(clientId: string, updater: (item: ActiveRouteItem) => ActiveRouteItem): void {
    if (!canManageSundayClient(clientId)) return;
    if (readOnly || !dataOwnerUserId) return;
    setActiveRouteMessage("");
    // A removed item is route history, not the route currently being edited.
    // Updating it while preparing a new route preserves its old start time and
    // can make an earlier same-day payment remove the new route immediately.
    const currentItem = activeRouteItemsRef.current.find((item) => item.clientId === clientId && !item.removedAt);
    const updatedItem = currentItem ? updater(currentItem) : null;
    if (!updatedItem) return;
    activeRouteItemsRef.current = activeRouteItemsRef.current.map((item) => (
      item.clientId === clientId ? updatedItem : item
    ));
    setActiveRouteItems(activeRouteItemsRef.current);
    void saveCloudActiveRouteItem(dataOwnerUserId, updatedItem).catch((error) => {
      console.error("No se pudo guardar la Ruta en calle.", error);
      setActiveRouteError("No se pudo guardar la Ruta en calle.");
      void loadActiveRouteFromCloud();
    });
    syncActiveRouteItemsToManagement([updatedItem]);
  }

  function handlePublishedRouteTypeChange(clientId: string, managementType: FieldManagementType): void {
    updatePublishedRouteItem(clientId, (item) => ({ ...item, managementType }));
  }

  function handlePublishedRouteReleaseAmountChange(clientId: string, value: string): void {
    setPublishedRouteAmountDraftByClient((current) => ({
      ...current,
      [clientId]: value
    }));
  }

  function commitPublishedRouteReleaseAmount(clientId: string): void {
    const draft = publishedRouteAmountDraftByClient[clientId];
    if (draft === undefined) return;
    const parsedAmount = parsePositiveMoneyInput(draft);
    if (!parsedAmount) {
      setPublishedRouteAmountDraftByClient((current) => {
        const next = { ...current };
        delete next[clientId];
        return next;
      });
      updatePublishedRouteItem(clientId, (item) => ({ ...item, releaseAmount: 0 }));
      return;
    }
    setPublishedRouteAmountDraftByClient((current) => {
      const next = { ...current };
      delete next[clientId];
      return next;
    });
    updatePublishedRouteItem(clientId, (item) => ({ ...item, releaseAmount: parsedAmount }));
  }

  function handlePublishedRouteCommentChange(clientId: string, value: string): void {
    setPublishedRouteCommentDraftByClient((current) => ({
      ...current,
      [clientId]: normalizeFieldManagementComment(value)
    }));
  }

  function commitPublishedRouteComment(clientId: string): void {
    const draft = publishedRouteCommentDraftByClient[clientId];
    if (draft === undefined) return;
    setPublishedRouteCommentDraftByClient((current) => {
      const next = { ...current };
      delete next[clientId];
      return next;
    });
    updatePublishedRouteItem(clientId, (item) => ({
      ...item,
      comment: normalizeFieldManagementComment(draft).trim() || undefined
    }));
  }

  function handlePublishedRouteAssignmentChange(clientId: string, value: string): void {
    updatePublishedRouteItem(clientId, (item) => ({
      ...item,
      routeAssignment: normalizeRouteAssignment(value),
      zone: activeRouteFilterValue(item.routeAssignment) === activeRouteFilterValue(normalizeRouteAssignment(value))
        ? item.zone
        : undefined
    }));
  }

  function handlePublishedRouteUrgencyChange(clientId: string, value: RouteUrgency): void {
    updatePublishedRouteItem(clientId, (item) => ({
      ...item,
      urgency: normalizeRouteUrgency(value)
    }));
  }

  function openAddPublishedRoute(clientId?: string): void {
    const firstRow = publishedRouteAddRows.find((row) => row.id === clientId) ?? publishedRouteAddRows[0];
    setPublishedRouteDraft({
      clientId: firstRow?.id ?? "",
      type: "solo_cobrar",
      amount: firstRow && firstRow.overdueBalance > 0 ? String(firstRow.overdueBalance) : "",
      comment: "",
      routeAssignment: "",
      urgency: "normal"
    });
    setPublishedRouteDraftError("");
    setIsPublishedRouteDraftCustomRouteOpen(false);
    setIsAddPublishedRouteOpen(true);
  }

  function updatePublishedRouteDraftClient(clientId: string): void {
    setPublishedRouteDraft((current) => ({
      ...current,
      clientId,
      amount: ""
    }));
  }

  async function handleAddPublishedRoute(): Promise<void> {
    if (!canManageSundayClient(publishedRouteDraft.clientId)) return;
    if (readOnly || !dataOwnerUserId) return;
    const row = baseRows.find((item) => item.id === publishedRouteDraft.clientId);
    if (!row) {
      setPublishedRouteDraftError("Selecciona una unidad.");
      return;
    }
    const releaseAmount = parsePositiveMoneyInput(publishedRouteDraft.amount);
    if (!releaseAmount) {
      setPublishedRouteDraftError("Indica el MIN. LIBERAR.");
      return;
    }
    const nowIso = new Date().toISOString();
    const item: ActiveRouteItem = {
      clientId: row.id,
      unitId: row.unitId,
      clientName: row.name,
      clientCedula: row.cedula && row.cedula !== "-" ? row.cedula : undefined,
      whatsAppPhone: row.whatsAppPhone,
      routeAssignment: normalizeRouteAssignment(publishedRouteDraft.routeAssignment),
      managementType: publishedRouteDraft.type,
      urgency: normalizeRouteUrgency(publishedRouteDraft.urgency),
      releaseAmount,
      pendingAmount: row.totalPending,
      overdueBalance: row.overdueBalance,
      rentAmount: row.rentAmount,
      daysLate: row.daysLate,
      lastPaymentDate: row.lastPaymentDate,
      comment: normalizeFieldManagementComment(publishedRouteDraft.comment).trim() || undefined,
      publishedAt: nowIso,
      routeStartedAt: nowIso
    };
    setPublishedRouteDraftError("");
    setActiveRouteMessage("");
    try {
      await saveCloudActiveRouteItem(dataOwnerUserId, item);
      const remaining = activeRouteItemsRef.current.filter((currentItem) => currentItem.clientId !== item.clientId);
      activeRouteItemsRef.current = [item, ...remaining];
      setActiveRouteItems(activeRouteItemsRef.current);
      syncActiveRouteItemsToManagement([item]);
      setIsAddPublishedRouteOpen(false);
    } catch (error) {
      console.error("No se pudo agregar unidad a Ruta en calle.", error);
      setPublishedRouteDraftError("No se pudo agregar la unidad.");
    }
  }

  function handleSyncActiveRouteToManagement(): void {
    if (readOnly) return;
    syncActiveRouteItemsToManagement(activeVisibleRouteItems, "Ruta en calle sincronizada con Gestion.");
  }

  function handleRouteReleaseAmountChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const parsedAmount = parsePositiveMoneyInput(value);
    const activePublishedItem = activeRouteItemsRef.current.find((item) => item.clientId === clientId && !item.removedAt);
    const nextAmount = parsedAmount ?? undefined;
    const nowIso = new Date().toISOString();
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: "pending",
        isRouteTagged: true,
        routeTaggedAt: previous?.routeTaggedAt ?? nowIso,
        comment: previous?.comment ?? "",
        updatedAt: nowIso,
        managementType: previous?.managementType ?? "solo_cobrar",
        managementAmount: nextAmount,
        managementComment: previous?.managementComment ?? "",
        managementUpdatedAt: nowIso,
        routeReleaseAmount: nextAmount,
        routeReleaseUpdatedAt: nextAmount ? nowIso : undefined,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    if (activePublishedItem) {
      updatePublishedRouteItem(clientId, (item) => ({
        ...item,
        releaseAmount: nextAmount ?? 0
      }));
    }
  }

  function handleCollectionCutCommentChange(cutKey: CollectionCutKey, clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    if (cutKey !== "night") return;
    handleSupportNoteChange(clientId, value);
  }

  function markClientStatusAsSaving(clientId: string, completionIntent = true): void {
    saveTokenByClientRef.current[clientId] = (saveTokenByClientRef.current[clientId] ?? 0) + 1;
    if (completionIntent) completionIntentTokensRef.current[clientId] = saveTokenByClientRef.current[clientId];
    setStatusSavingByClient((current) => ({ ...current, [clientId]: true }));
  }

  function handleCollectionStatusChange(clientId: string, nextStatus: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    if (nextStatus !== "no_answer" && nextStatus !== "reminder" && nextStatus !== "call_later" && nextStatus !== "paid") {
      setCollectionStatusByClient((current) => {
        const next = { ...current };
        delete next[clientId];
        delete optimisticStatusByClientRef.current[clientId];
        return next;
      });
      return;
    }
    setCollectionStatusByClient((current) => {
      const currentComment = current[clientId]?.comment ?? "";
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: nextStatus,
        comment: nextStatus === "call_later" ? normalizeComment(currentComment) : "",
        updatedAt: new Date().toISOString(),
        managementType: previous?.managementType,
        managementAmount: previous?.managementAmount,
        managementComment: previous?.managementComment,
        managementUpdatedAt: previous?.managementUpdatedAt,
        routeReleaseAmount: previous?.routeReleaseAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function handleWhatsAppMessageSent(clientId: string, message: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    const targetRows = whatsAppGroupRowsByClient.get(clientId) ?? baseRows.filter((row) => row.id === clientId);
    const targetClientIds = targetRows.length > 0 ? targetRows.map((row) => row.id) : [clientId];
    for (const targetClientId of targetClientIds) markClientStatusAsSaving(targetClientId);
    const sentAt = new Date().toISOString();
    setCollectionStatusByClient((current) => {
      const next = { ...current };
      for (const targetClientId of targetClientIds) {
        const previous = current[targetClientId];
        const updatedRecord: CollectionStatusRecord = {
          ...previous,
          status: previous?.status ?? "unassigned",
          comment: previous?.comment ?? "",
          updatedAt: sentAt,
          managementType: previous?.managementType,
          managementAmount: previous?.managementAmount,
          managementComment: previous?.managementComment,
          managementUpdatedAt: previous?.managementUpdatedAt,
          routeReleaseAmount: previous?.routeReleaseAmount,
          routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
          routeAssignment: previous?.routeAssignment,
          routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
          whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt ?? sentAt,
          whatsAppMessageSentAt: sentAt,
          whatsAppMessageText: message,
          supportNote: previous?.supportNote,
          supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
          paymentPromiseDate: previous?.paymentPromiseDate,
          paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
        };
        optimisticStatusByClientRef.current[targetClientId] = updatedRecord;
        next[targetClientId] = updatedRecord;
      }
      return next;
    });
  }

  function handleCallLaterCommentChange(clientId: string, value: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const currentStatus = current[clientId]?.status ?? "call_later";
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: currentStatus,
        comment: normalizeComment(value),
        updatedAt: new Date().toISOString(),
        managementType: previous?.managementType,
        managementAmount: previous?.managementAmount,
        managementComment: previous?.managementComment,
        managementUpdatedAt: previous?.managementUpdatedAt,
        routeReleaseAmount: previous?.routeReleaseAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        routeAssignment: previous?.routeAssignment,
        routeAssignmentUpdatedAt: previous?.routeAssignmentUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  function handleOpenFieldManagementModal(clientId: string): void {
    if (!canManageSundayClient(clientId)) return;
    const stored = collectionStatusByClient[clientId];
    setFieldManagementDraftByClient((drafts) => ({
      ...drafts,
      [clientId]: {
        type: stored?.managementType ?? "",
        amount: stored?.managementAmount ? String(stored.managementAmount) : "",
        comment: stored?.managementComment ?? ""
      }
    }));
    setFieldManagementErrorByClient((current) => ({ ...current, [clientId]: "" }));
    setFieldManagementModalClientId(clientId);
  }

  function handleFieldManagementDraftChange(
    clientId: string,
    patch: Partial<{ type: FieldManagementType | ""; amount: string; comment: string }>
  ): void {
    if (!canManageSundayClient(clientId)) return;
    setFieldManagementErrorByClient((current) => ({ ...current, [clientId]: "" }));
    setFieldManagementDraftByClient((current) => {
      const existing = current[clientId] ?? { type: "", amount: "", comment: "" };
      return {
        ...current,
        [clientId]: {
          ...existing,
          ...patch,
          comment: patch.comment !== undefined ? normalizeFieldManagementComment(patch.comment) : existing.comment
        }
      };
    });
  }

  function handleSaveFieldManagement(clientId: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    const draft = fieldManagementDraftByClient[clientId] ?? { type: "", amount: "", comment: "" };
    if (draft.type !== "solo_cobrar" && draft.type !== "cobrar_o_quitar" && draft.type !== "desiste" && draft.type !== "quitar") {
      setFieldManagementErrorByClient((current) => ({ ...current, [clientId]: "Selecciona tipo de gestion." }));
      return;
    }
    const managementType: FieldManagementType = draft.type;
    const parsedAmount = Number(draft.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFieldManagementErrorByClient((current) => ({ ...current, [clientId]: "Monto a pagar obligatorio." }));
      return;
    }

    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        status: previous?.status ?? "reminder",
        comment: previous?.comment ?? "",
        updatedAt: previous?.updatedAt ?? new Date().toISOString(),
        managementType,
        managementAmount: parsedAmount,
        managementComment: normalizeFieldManagementComment(draft.comment),
        managementUpdatedAt: new Date().toISOString(),
        routeReleaseAmount: previous?.routeReleaseAmount,
        routeReleaseUpdatedAt: previous?.routeReleaseUpdatedAt,
        whatsAppMessageCopiedAt: previous?.whatsAppMessageCopiedAt,
        whatsAppMessageSentAt: previous?.whatsAppMessageSentAt,
        whatsAppMessageText: previous?.whatsAppMessageText,
        supportNote: previous?.supportNote,
        supportNoteUpdatedAt: previous?.supportNoteUpdatedAt,
        paymentPromiseDate: previous?.paymentPromiseDate,
        paymentPromiseUpdatedAt: previous?.paymentPromiseUpdatedAt
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
    setFieldManagementErrorByClient((current) => ({ ...current, [clientId]: "" }));
    setFieldManagementModalClientId(null);
  }

  function handleRemoveFieldManagement(clientId: string): void {
    if (!canManageSundayClient(clientId)) return;
    if (isCollectionLocked) return;
    markClientStatusAsSaving(clientId);
    setCollectionStatusByClient((current) => {
      const previous = current[clientId];
      if (!previous) return current;
      const updatedRecord: CollectionStatusRecord = {
        ...previous,
        managementType: undefined,
        managementAmount: undefined,
        managementComment: "",
        managementUpdatedAt: new Date().toISOString()
      };
      optimisticStatusByClientRef.current[clientId] = updatedRecord;
      return {
        ...current,
        [clientId]: updatedRecord
      };
    });
  }

  async function handleExportExcel() {
    const headers = ["Unidad", "Renta vencida", "Ult. pago / Estado", "ESTADO COBRANZA", "COBRO EN RUTA"];
    setIsExporting(true);
    setExportError(null);
    try {
      await exportReceivablesToExcel(headers, rows.map((row) => headers.map((header) => {
        const effectiveStatus = getEffectiveStatus(row);
        const collectionStatusLabel = COLLECTION_STATUS_OPTIONS.find((option) => option.value === effectiveStatus)?.label ?? "Seleccionar";
        const totalDue = row.overdueBalance + row.totalOtherCharges;
        if (header === "Unidad") return row.unitId;
        if (header === "Renta vencida") {
          return `${pendingSummaryText(row.overdueBalance, row.rentAmount)} | Otros cargos: ${formatCurrency(row.totalOtherCharges)} | Total general: ${formatCurrency(totalDue)} | Letra: ${formatCurrency(row.rentAmount)} | ${row.name}`;
        }
        if (header === "Ult. pago / Estado") {
          const sourceClient = clients.find((client) => client.id === row.id);
          const operationalStatus = row.operationalStatus ?? sourceClient?.status ?? "activo";
          const lastPaymentLabel = row.lastPaymentDate ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) : "Sin pagos";
          return `${lastPaymentLabel} | ${STATE_LABEL[row.state]} | ${clientOperationalStatusLabel(operationalStatus)}`;
        }
        if (header === "ESTADO COBRANZA") return collectionStatusLabel;
        if (header === "COBRO EN RUTA") return hasRouteCollection(row) || isNightRouteCollection(row) ? "SI" : "NO";
        return "";
      })), now);
    } catch {
      setExportError("No se pudo exportar el archivo Excel.");
    } finally {
      setIsExporting(false);
    }
  }

  async function handleExportPdf() {
    const selectedFields = exportFields.filter((field) => field.enabled);
    const headers = selectedFields.map((field) => field.label);
    if (selectedFields.length === 0) return setExportError("Selecciona al menos una columna para exportar.");
    setIsExporting(true);
    setExportError(null);
    try {
      await exportReceivablesToPdf(headers, rows.map((row) => selectedFields.map((field) => {
        const effectiveStatus = getEffectiveStatus(row);
        if (field.key === "unitId") return row.unitId;
        if (field.key === "name") return row.name;
        if (field.key === "rentAmount") return row.rentAmount;
        if (field.key === "pendingSummary") {
          return `${pendingSummaryText(row.overdueBalance, row.rentAmount)} | Otros cargos: ${formatCurrency(row.totalOtherCharges)} | Total general: ${formatCurrency(row.overdueBalance + row.totalOtherCharges)}`;
        }
        if (field.key === "lastPaymentDate") return row.lastPaymentDate ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) : "-";
        if (field.key === "collectionStatus") return COLLECTION_STATUS_OPTIONS.find((option) => option.value === effectiveStatus)?.label ?? "Seleccionar";
        if (field.key === "routeCollection") return hasRouteCollection(row) || isNightRouteCollection(row) ? "SI" : "NO";
        return STATE_LABEL[row.state];
      })), now);
    } catch {
      setExportError("No se pudo exportar el archivo PDF.");
    } finally {
      setIsExporting(false);
    }
  }

  async function handleDownloadPublishedRoute(): Promise<void> {
    if (!canDownloadPublishedRoute) return;
    setExportError(null); setRouteExportMessage(""); setIsExporting(true);
    try {
      const rows: ReceivableRow[] = [];
      const statusByClient: Record<string, CollectionStatusRecord> = {};
      const [latestItems, latestReports] = dataOwnerUserId ? await Promise.all([
        loadCloudActiveRouteItems(dataOwnerUserId),
        loadRoutePaymentReports(dataOwnerUserId, { reviewOnly: true })
      ]) : [activeRouteItems, []];
      const workItems = getRouteWorkItems(latestItems, payments, getBusinessDateKey(), latestReports);
      for (const item of workItems) {
        const row = baseRows.find(candidate => candidate.id === item.clientId);
        if (!row) continue;
        rows.push({ ...row, unitId: item.unitId, name: item.clientName });
        statusByClient[item.clientId] = { status: "pending", isRouteTagged: true, updatedAt: item.publishedAt,
          routeAssignment: item.routeAssignment, routeReleaseAmount: item.releaseAmount, managementAmount: item.releaseAmount,
          managementType: item.managementType, routeUrgency: item.urgency, managementComment: item.comment, comment: "" };
      }
      const exported = await exportRouteCollection({ rows, statusByClient, format: routeExportFormat, now });
      if (!exported) throw new Error("No hay unidades en ruta para descargar.");
      setRouteExportMessage('Ruta descargada: ' + rows.length + ' unidades.');
    } catch (error) {
      console.error("No se pudo descargar la ruta.", error);
      setExportError("No se pudo descargar la ruta. Puedes volver a intentar.");
    } finally { setIsExporting(false); }
  }

  async function handleSaveCollectionCut(cutKey: CollectionCutKey): Promise<void> {
    setCollectionCutMessage(null);
    setExportError(null);
    if (isCollectionLocked) {
      setCollectionCutMessage(`La gestion de ${receivablesDateLabel} ya esta cerrada.`);
      return;
    }
    if (!dataOwnerUserId) {
      setCollectionCutMessage("No se pudo guardar el corte: falta conexion con la nube del negocio.");
      return;
    }
    const cutOption = COLLECTION_CUT_OPTIONS.find((option) => option.key === cutKey);
    const cutLabel = cutKey === "night" ? "Gestion diaria" : cutOption?.shortLabel ?? "Corte";
    let statusByClientForClosure = collectionStatusByClient;
    if (dataOwnerUserId) {
      const cloudStreetManagement = await loadCloudStreetManagement(dataOwnerUserId);
      statusByClientForClosure = parseCollectionStatusMapFromStorage(JSON.stringify(cloudStreetManagement));
      applyStreetManagementData(cloudStreetManagement);
    }
    if (cutKey === "night") {
      const freshClosureBlockers = buildClosureBlockersForStatus(statusByClientForClosure);
      const blockerMessages: string[] = [];
      if (freshClosureBlockers.pendingManagementRows.length > 0) {
        blockerMessages.push(`${freshClosureBlockers.pendingManagementRows.length} unidad(es) con gestion pendiente`);
      }
      if (freshClosureBlockers.pendingWhatsAppRows.length > 0) {
        blockerMessages.push(`${freshClosureBlockers.pendingWhatsAppRows.length} WhatsApp pendiente(s) por enviar o confirmar`);
      }
      if (blockerMessages.length > 0) {
        setCollectionCutMessage(`No se puede cerrar la gestion de ${receivablesDateLabel}: ${blockerMessages.join(" y ")}.`);
        if (freshClosureBlockers.pendingManagementRows.length > 0) setCollectionStatusFilter("unassigned");
        else setWhatsAppContactFilter("pending");
        return;
      }
      const routeRowsMissingAmount = baseRows.filter((row) => (
        statusByClientForClosure[row.id]?.isRouteTagged === true &&
        !hasRouteReleaseAmount(statusByClientForClosure[row.id])
      ));
      if (routeRowsMissingAmount.length > 0) {
        setCollectionCutMessage(routeMissingAmountMessage(routeRowsMissingAmount));
        return;
      }
    }
    setIsSavingCollectionCut(cutKey);
    try {
      const validStatuses = new Set(getStatusOptionsForCut(cutKey).map((option) => option.value));
      const eligibleRows = cutKey === "night" ? baseRows : baseRows.filter((row) => isRowEligibleForCut(row, cutKey));
      const closureItems: CollectionClosureItem[] = [];
      for (const row of eligibleRows) {
        const statusRecord = statusByClientForClosure[row.id];
        const existingItem = getCutItemForClient(cutKey, row.id);
        const savedStatus = existingItem?.collectionStatus;
        const autoStatus = cutKey === "night"
          ? (shouldDefaultToCovered(row) ? "covered" : "unassigned")
          : (hasAutoPaidStatus(row) ? "paid" : "");
        const freshStatus = getEffectiveStatusFromMap(row, statusByClientForClosure);
        const status = savedStatus && validStatuses.has(savedStatus)
          ? savedStatus
          : freshStatus && validStatuses.has(freshStatus)
            ? freshStatus
            : autoStatus;
        if (!status || !validStatuses.has(status)) continue;
        closureItems.push({
          clientId: row.id,
          unitId: row.unitId,
          clientName: row.name,
          lastPaymentDate: row.lastPaymentDate,
          lastPaymentAt: row.lastPaymentAt,
          receivableState: row.state,
          totalPending: row.totalPending,
          collectionStatus: status,
          comment: existingItem?.comment ?? "",
          autoApplied: !existingItem,
          managementType: statusRecord?.managementType,
          managementAmount: statusRecord?.managementAmount,
          managementComment: statusRecord?.managementComment,
          contactTime: statusRecord?.contactTime,
          whatsAppMessageCopiedAt: statusRecord?.whatsAppMessageCopiedAt,
          whatsAppMessageSentAt: statusRecord?.whatsAppMessageSentAt,
          dailyContactAttempts: resolveDailyContactAttempts(
            statusRecord,
            todayDateKey,
            dailyContactCloudAttemptsByClient[row.id]
          )
        });
      }
      const closureTotals = computeCutTotals(closureItems);
      const snapshot = {
        date: todayDateKey,
        cutKey,
        cutLabel,
        closedAt: new Date().toISOString(),
        actor: "Operador",
        reason: cutKey === "night" ? "Gestion diaria de cobranza" : cutOption?.label ?? cutLabel,
        totals: closureTotals,
        items: closureItems
      };
      const cloudClosures = await loadCloudCollectionClosures(dataOwnerUserId) as CollectionClosuresByDate;
      const existingCuts = getCollectionClosureCuts(cloudClosures[todayDateKey]);
      const nextClosures: CollectionClosuresByDate = {
        ...cloudClosures,
        [todayDateKey]: {
          date: todayDateKey,
          cuts: {
            ...existingCuts,
            [cutKey]: snapshot
          }
        }
      };
      await saveCloudCollectionClosures(dataOwnerUserId, nextClosures as Record<string, unknown>);
      setCollectionClosuresByDate(nextClosures);
      setCollectionClosuresLoaded(true);
      setSelectedHistoryDate(todayDateKey);
      await clearLiveCollectionStatusAfterClosure();
      setCollectionCutMessage(`${cutLabel} guardada con ${closureItems.length} registro(s).`);
    } catch (error) {
      console.error("No se pudo guardar el corte de cobranza.", error);
      setCollectionCutMessage("No se pudo guardar el corte de cobranza.");
    } finally {
      setIsSavingCollectionCut(null);
    }
  }

  const activeAdvancedFilterCount = [
    filters.unitSearch.trim(),
    filters.clientSearch.trim(),
    filters.cedulaSearch.trim(),
    filters.plan !== DEFAULT_RECEIVABLE_FILTERS.plan ? filters.plan : "",
    filters.group !== DEFAULT_RECEIVABLE_FILTERS.group ? filters.group : "",
    filters.state.length > 0 ? "state" : ""
  ].filter(Boolean).length;
  return (
    <>
      <section className="panel ar-ledger-panel ar-ledger-panel--essential" aria-label="Cuentas por cobrar">
        <CollectorPortfolioHeader scope={portfolioScope} isAdmin={routePermissions?.isAdmin === true} onChange={onPortfolioChange}
          sundayControl={sundayControl}
          config={portfolioConfig} onOrganize={onOrganizePortfolios}
          localContactCopy={isLocalContactCopy()}
          agingReport={<ReceivablesAgingReport rows={baseRows} clients={clients} now={now} scope={portfolioLabel(portfolioScope, portfolioConfig)} rentOnly
            checkStorageKey={`cxc.v21.aging-checks.v1:${dataOwnerUserId ?? "local"}:${portfolioScope}:${todayDateKey}`}
            paymentLookup={{ status: agingPaymentsLoad.key === agingPaymentsKey ? agingPaymentsLoad.status : "loading", onRefresh: () => setAgingPaymentsRetry(value => value + 1) }}
            route={{ clientIds: activeVisibleRouteClientIds, hasConfirmedSnapshot: Boolean(dataOwnerUserId && activeRouteLoadedOwner === dataOwnerUserId), status: !dataOwnerUserId || activeRouteError ? "error" : activeRouteLoading || activeRouteLoadedOwner !== dataOwnerUserId ? "loading" : "ready", onRefresh: loadActiveRouteFromCloud }} />}
          onClearManagement={canClearPortfolioManagement ? () => { setClearManagementConfirmation(""); setClearManagementError(null); setIsClearManagementConfirmOpen(true); } : undefined}
          clearDisabled={isClearingCollectionManagement || !managementReadReady || managementInProgress || managementActivity?.clearBlocked}
          clearReason={clearManagementBlockedReason}
          searchControl={workflowTab === "management" ? <form className="ar-unit-search" role="search" onSubmit={event => {
          event.preventDefault();
          applyEssentialSearch(essentialSearchDraft);
        }}>
          <label htmlFor="cxc-unit-search">Buscar unidad o cliente</label>
          <div className="ar-unit-search-controls">
            <input id="cxc-unit-search" type="search" value={essentialSearchDraft} placeholder="Unidad, nombre o cédula"
              aria-describedby="cxc-unit-search-help"
              onChange={event => setEssentialSearchDraft(event.target.value)} />
            <button type="submit" className="button small">Buscar</button>
            {essentialSearch ? <button type="button" className="button ghost small" aria-label="Limpiar búsqueda" title="Limpiar búsqueda y volver al listado"
              onClick={() => applyEssentialSearch("")}>×</button> : null}
          </div>
          <small id="cxc-unit-search-help">Busca en toda la cartera seleccionada sin completar la gestión actual. Puedes limpiar la búsqueda para volver al listado.</small>
        </form> : null} />
        {isLocalContactCopy() && dataOwnerUserId ? <DailyContactCopyNotice owner={dataOwnerUserId} date={todayDateKey} /> : null}
        {workflowTab === "management" ? <ReceivablesContactCounters summary={contactSummary} shiftAccess={shiftAccess} collectionsReady={collectionsReady && contactsReady} paymentsReady={paymentsToday.ready && managementReadReady} paymentReviewUnits={paymentReviewUnits} paymentError={paymentsToday.error} onRetry={paymentsToday.retry} activeFilter={contactCounterFilter} onFilterChange={changeContactCounterFilter} /> : null}
        {draftFieldConflicts.map((conflict,index)=><section className="ar-contact-counter-error" key={`${conflict.clientId}:${conflict.operation.path.join(":")}`} aria-label={`Cambio pendiente de ${conflict.unitId}`}>
          <strong>{conflict.unitId}: este dato cambió en otro equipo.</strong>
          <p>Guardado actualmente: {typeof conflict.current==="boolean"?conflict.current?"Marcado":"Sin marcar":String(conflict.current ?? "Sin valor")}</p>
          <p>Tu borrador: {conflict.operation.present?typeof conflict.operation.value==="boolean"?conflict.operation.value?"Marcado":"Sin marcar":String(conflict.operation.value ?? "Sin valor"):"Sin valor"}</p>
          <button type="button" onClick={()=>resolveDraftConflict(index,false)}>Conservar lo guardado</button><button type="button" onClick={()=>resolveDraftConflict(index,true)}>Usar el borrador</button>
        </section>)}
        {Object.keys(pendingContactDrafts).length>0 ? <div className="ar-contact-counter-error" role="status">
          <span>Hay registros de contacto pendientes de guardar en la nube.</span>
          {Object.values(pendingContactDrafts).map(contact => {
            const clientLabel = contactClientLabel(contact.clientId);
            const shiftLabel = { morning: "Mañana", afternoon: "Tarde", night: "Noche" }[contact.shift];
            const dateLabel = formatDate(new Date(`${contact.date}T12:00:00`));
            return <div key={`${contact.clientId}:${contact.date}:${contact.shift}`}>
              <span>{clientLabel} · {shiftLabel} · {dateLabel}. </span>
              {contact.conflict ? <>
                <span>El check cambió en otra pestaña. Tu cambio: {contact.result === "contacted" ? "marcado" : "sin marcar"}. </span>
                <button type="button" onClick={() => void resolveContactConflict(contact, false)}>Conservar check guardado</button>
                <button type="button" onClick={() => void resolveContactConflict(contact, true)}>Aplicar mi cambio al check</button>
              </> : <button type="button" aria-label={`Reintentar guardado de ${clientLabel}, ${shiftLabel}, ${dateLabel}`}
                onClick={() => void handleDailyContactAttemptChange(contact.clientId, contact.shift, contact.result, contact.date, contact)}>Reintentar guardado</button>}
            </div>;
          })}
        </div> : null}
        {Object.values(recoveredRouteDrafts).map(draft => <div key={draft.clientId} className="ar-contact-counter-error">
          <span>Borrador de cobro recuperado: {[draft.unitId, draft.clientName].filter(Boolean).join(" · ")}. Revisa los datos antes de enviarlo a Ruta en calle. </span>
          <button type="button" onClick={() => setManagementRouteDraft(draft)}>Revisar borrador de {draft.unitId || draft.clientName || "cliente"}</button>
        </div>)}
        {Object.entries(managementDraft?.sections ?? {}).filter(([key,section])=>key.startsWith("row:") && section.pending && section.rowId!==visibleUnitId).map(([key,section])=><div className="ar-contact-counter-error" key={key}>
          <button type="button" onClick={()=>{setWorkflowTab("management");setEssentialSearch("");setEssentialSearchDraft("");setContactCounterFilter("all");setDraftResumeRowId(section.rowId ?? null);setContactNavigationTarget(current=>({id:section.rowId ?? "",request:(current?.request ?? 0)+1}));}}>Retomar formulario de {section.unitId}</button></div>)}
        {managementReadError ? <p className="ar-contact-counter-error" role="alert">No se pudo comprobar la gestión guardada. <button type="button" onClick={() => void loadStreetManagementFromCloud()}>Reintentar gestión</button></p> : null}
        {visibleUnitId && managementSaveErrors[visibleUnitId] && routePermissions?.isAdmin ? <p className="ar-contact-counter-error" role="alert">No se guardó la gestión de la unidad actual. <button type="button" onClick={flushStreetManagementPersist}>Reintentar guardado</button></p> : null}
        {contactReadState.key === contactReadKey && contactReadState.status === "error" ? <p className="ar-contact-counter-error" role="alert">No se pudieron consultar los contactos registrados hoy. <button type="button" onClick={() => { void loadDailyContactAttemptsFromCloud(true).catch(() => undefined); }}>Volver a consultar contactos</button></p> : null}
        {workflowTab === "management" ? <div className="ar-ledger-toolbar">
          <div className="ar-view-tabs">
            <label className="ar-toolbar-filter ar-toolbar-filter--management">
              <span className="ar-toolbar-filter-label">Gestion</span>
              <select
                className="ar-toolbar-filter-select ar-toolbar-filter-select--management"
                value={collectionStatusFilter}
                title={collectionStatusFilterHelp}
                aria-label={`Filtro de gestion: ${collectionStatusFilterHelp}`}
                onChange={(event) => setCollectionStatusFilter(event.target.value as CollectionStatusFilter)}
              >
                <option value="all" title="Muestra todos los estados de gestion.">Todos</option>
                {collectionStatusFilterOptions.map((option) => (
                  <option key={option.value} value={option.value} title={option.description}>{option.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`ar-route-direct-filter ${routeTagFilter ? "is-active" : ""}`}
              aria-pressed={routeTagFilter}
              onClick={() => {
                const next = !routeTagFilter;
                setRouteTagFilter(next);
                setRouteReadyFilter(false);
                if (next) {
                  setCollectionStatusFilter("all");
                  setWhatsAppContactFilter("all");
                }
              }}
            >
              En ruta <strong>{routeTaggedManagementCount}</strong>
            </button>
            <label className="ar-toolbar-filter">
              <span className="ar-toolbar-filter-label">WhatsApp</span>
              <select
                className="ar-toolbar-filter-select"
                value={whatsAppContactFilter}
                onChange={(event) => setWhatsAppContactFilter(event.target.value as WhatsAppContactFilter)}
              >
                <option value="all">Todos</option>
                <option value="pending">Sugeridos</option>
                <option value="sent">Enviado</option>
                <option value="idle">Sin sugerencia</option>
              </select>
            </label>
          </div>
          <div className="ar-ledger-toolbar-meta">
            <button
              type="button"
              className={`ar-management-alert ${collectionStatusFilter === "covered" ? "ar-management-alert--done" : ""}`}
              onClick={() => setCollectionStatusFilter(collectionStatusFilter === "covered" ? "covered" : "pending")}
            >
              {managementAlertText}
            </button>
            <button
              type="button"
              className={`ar-whatsapp-alert ${whatsAppContactFilter === "sent" ? "ar-whatsapp-alert--done" : ""}`}
              onClick={() => setWhatsAppContactFilter(whatsAppContactFilter === "sent" ? "sent" : "pending")}
            >
              {whatsAppAlertText}
            </button>
            <button
              type="button"
              className={`ar-contact-time-sort ${prioritizeContactTime ? "is-active" : ""}`}
              onClick={() => setPrioritizeContactTime((current) => !current)}
            >
              {prioritizeContactTime ? "Agenda de llamadas" : "Proximo contacto"}
            </button>
            <span className="ar-results-count">Mostrando {rows.length} de {managementWorkflowRowsCount}</span>
          </div>
        </div> : null}

        {workflowTab === "management" ? (
          <>
            <button
              type="button"
              className={`ar-mobile-filter-toggle ${mobileFiltersOpen ? "is-open" : ""}`}
              onClick={() => setMobileFiltersOpen((current) => !current)}
              aria-expanded={mobileFiltersOpen}
              aria-controls="ar-ledger-advanced-filters"
            >
              <span>{mobileFiltersOpen ? "Ocultar filtros" : "Mostrar filtros"}</span>
              {activeAdvancedFilterCount > 0 ? <strong>{activeAdvancedFilterCount}</strong> : null}
            </button>

            <ReceivablesFiltersPanel
              className={mobileFiltersOpen ? "is-mobile-open" : ""}
              filters={filters}
              availableGroups={availableGroups}
              onFilterChange={updateFilter}
              onStateFilterToggle={handleStateFilterToggle}
              onClearFilters={clearFilters}
            />
          </>
        ) : null}

        {collectionCutMessage ? <p className="hint">{collectionCutMessage}</p> : null}
        {routeExportMessage ? <p className="hint" role="status">{routeExportMessage}</p> : null}
        {activeRouteError || Object.keys(autoRouteErrors).length > 0 ? <div role="alert" className="error-text">{activeRouteError || "No se pudo confirmar el envío de " + Object.values(autoRouteErrors).join(", ") + ". Revisa la conexión y reintenta."} <button type="button" className="button ghost small" disabled={autoRouteSending} onClick={() => void retryAutoRoutePublication()}>Reintentar envío</button></div> : null}
        {exportError ? <p className="hint error-text">{exportError}</p> : null}
        {workflowTab === "route" ? (
          <div className="ar-active-route-panel ar-active-route-panel--tab">
            <div className="ar-active-route-head">
              <div>
                <strong>Ruta en calle</strong>
                <span>
                  Seguimiento y gestión
                </span>
              </div>
              <div className="ar-active-route-actions">
                <button
                  type="button"
                  className="button ghost small"
                  onClick={handleSyncActiveRouteToManagement}
                  disabled={readOnly || activeVisibleRouteItems.length === 0 || isCollectionLocked}
                  title={isCollectionLocked ? "La gestion esta cerrada para sincronizar." : undefined}
                >
                  Sincronizar gestion
                </button>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => openAddPublishedRoute()}
                  disabled={readOnly || publishedRouteAddRows.length === 0}
                  title={readOnly ? "No tienes permiso para editar cuentas por cobrar." : publishedRouteAddRows.length === 0 ? "No hay unidades disponibles para agregar." : undefined}
                >
                  Agregar unidad
                </button>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => void loadActiveRouteFromCloud()}
                  disabled={activeRouteLoading}
                >
                  {activeRouteLoading ? "Actualizando..." : "Actualizar"}
                </button>
              </div>
            </div>
            {activeRouteError ? <p className="error-text">{activeRouteError}</p> : null}
            {activeRouteMessage ? <p className="hint">{activeRouteMessage}</p> : null}
            <Suspense fallback={<p role="status">Cargando ruta en calle…</p>}><RouteSearchPage dataOwnerUserId={dataOwnerUserId} clients={clients} payments={payments}
              {...routePermissions} readOnly={routePermissions?.readOnly ?? readOnly}
              renderManagementFields={readOnly ? undefined : (item) => <div className="route-collection-management-fields">
                <label className="route-collection-field">Ruta asignada<input key={item.routeAssignment} defaultValue={item.routeAssignment ?? ""} maxLength={12} onBlur={event => handlePublishedRouteAssignmentChange(item.clientId, event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
                <label className="route-collection-field">Tipo de gestión<select value={item.managementType ?? "solo_cobrar"} onChange={event => handlePublishedRouteTypeChange(item.clientId, event.target.value as FieldManagementType)}>
                  <option value="solo_cobrar">Solo cobrar</option><option value="cobrar_o_quitar">Cobrar o quitar</option><option value="desiste">Desiste</option><option value="quitar">Quitar</option>
                </select></label>
                <label className="route-collection-field">Mínimo original para liberar<input type="number" min="0" step="0.01" value={publishedRouteAmountDraftByClient[item.clientId] ?? item.releaseAmount}
                  onChange={event => handlePublishedRouteReleaseAmountChange(item.clientId, event.target.value)} onBlur={() => commitPublishedRouteReleaseAmount(item.clientId)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
                <label className="route-collection-field">Prioridad<select value={item.urgency ?? "normal"} onChange={event => handlePublishedRouteUrgencyChange(item.clientId, event.target.value as RouteUrgency)}>
                  <option value="normal">Normal</option><option value="urgent">Urgente</option><option value="very_urgent">Muy urgente</option>
                </select></label>
              </div>} /></Suspense>
          </div>
        ) : workflowTab === "priority" ? (
          <ReceivablesPriorityList
            rows={baseRows}
            clients={clients}
            payments={receivablePayments}
            collectionStatusByClient={collectionStatusByClient}
            now={receivablesDate}
            readOnly={isCollectionLocked}
            onSendToRoute={handlePrioritySendToRoute}
            onRemoveFromRoute={(clientId) => handleRouteTagChange(clientId, false)}
            onOpenRoute={() => setWorkflowTab("route")}
            onDebtCapChange={handlePriorityDebtCapChange}
          />
        ) : (
          <ReceivablesLedgerTable
            key={normalizeEssentialFilterValue(essentialSearch)}
            otherChargesRetentionByClient={otherChargesRetentionByClient}
            dataOwnerUserId={dataOwnerUserId}
            historyPayments={receivablePayments}
            isPaymentHistoryLoaded={isPaymentHistoryLoaded}
            tableScrollRef={tableScrollRef}
            viewMode={viewMode}
            selectedHistoryDate={selectedHistoryDate}
            selectedHistoryRows={selectedHistoryRows}
            rows={contactCounterRows}
            navigationGroupKey={receivablesNavigationGroup(dataOwnerUserId, portfolioScope, normalizeEssentialFilterValue(essentialSearch), contactCounterFilter)}
            navigationStorageKey={viewStorageKey}
            navigationReady={fleetUnitsLoaded && contactsReady && collectionsReady && paymentsToday.ready}
            navigationGroupLabel={pendingContactShiftLabel ? `Pendientes de ${pendingContactShiftLabel}` : undefined}
            emptyState={pendingContactShiftLabel && !essentialSearch ? { title: `No hay pendientes de ${pendingContactShiftLabel}`, description: "Las unidades se actualizan según la gestión guardada y los pagos. Puedes volver a revisar toda la cartera.", actionLabel: "Ver toda la cartera" } : undefined}
            navigationTarget={contactNavigationTarget}
            collectionStatusByClient={collectionStatusByClient}
            confirmedManagementByClient={confirmedManagement}
            managementSavingByClient={statusSavingByClient}
            managementSaveErrorsByClient={managementSaveErrors}
            autoAdvanceOnContact
            dailyContactCloudAttemptsByClient={dailyContactCloudAttemptsByClient}
            dailyContactSaveStatesByClient={dailyContactSaveStatesByClient}
            collectionRequirementByClient={collectionRequirementByClient}
            unitAttentionByClient={unitAttentionByClient}
            onVisibleUnitChange={handleVisibleUnitChange}
            pinnedUnitId={!automaticRecovery && currentUnitAttention?.blocked ? currentPhysicalRow?.id : undefined}
            firstPendingUnitId={automaticRecovery ? undefined : requiredUnitRow?.id}
            onRetryManagement={flushStreetManagementPersist}
            onSaveCurrent={isCollectionLocked ? undefined : saveCurrentManagement}
            contactShiftAccess={shiftAccess}
            riskSignalsByClient={riskSignalsByClient}
            clientStatusById={clientStatusById}
            tenureLabelByClient={essentialTenureLabelByClient}
            clientTenureById={clientTenureById}
            paymentTodayByClient={paymentTodayByClient}
            weeklyRentByClient={weeklyRentSummaryByClient}
            paymentsTodayReady={paymentsToday.ready}
            todayDateKey={todayDateKey}
            now={now}
            isTodayCollectionClosed={isCollectionLocked}
            workflowTab="management"
            todayCollectionCuts={todayCollectionCuts}
            visibleCollectionCut={visibleCollectionCut}
            buildWhatsAppReceivableMessage={buildWhatsAppReceivableMessage}
            getWhatsAppGroupRows={getWhatsAppGroupRows}
            getStatementGroupRows={getStatementGroupRows}
            onSelectDetail={setSelectedDetailRow}
            onEditUnitStatus={mayEditUnitStatus ? openUnitStatusEditor : undefined}
            onCollectionCutStatusChange={handleCollectionCutStatusChange}
            onCollectionCutCommentChange={handleCollectionCutCommentChange}
            onRouteTagChange={handleRouteTagChange}
            onRouteManagementTypeChange={handleRouteManagementTypeChange}
            onRouteManagementCommentChange={handleRouteManagementCommentChange}
            onRouteAssignmentChange={handleRouteAssignmentChange}
            onRouteUrgencyChange={handleRouteUrgencyChange}
            onRouteReleaseAmountChange={handleRouteReleaseAmountChange}
            onRemoveFromRoute={handleRemoveFromRoute}
            onWhatsAppMessageSent={handleWhatsAppMessageSent}
            onSupportNoteChange={handleSupportNoteChange}
            onContactTimeChange={handleContactTimeChange}
            onPersistPendingChanges={flushStreetManagementPersist}
            onDailyContactAttemptChange={handleDailyContactAttemptChange}
            onOperationalReviewChange={handleOperationalReviewChange}
            onOpenRoutePreparation={handleOpenManagementRoute}
            onOpenRoute={() => { if (currentUnitAttention?.blocked) { setCollectionCutMessage(currentUnitAttention.reason); return; } setWorkflowTab("route"); }}
            onClearFilters={clearFilters}
          />
        )}
      </section>

      {unitStatusTarget && mayEditUnitStatus && (
        <FleetStatusModal
          unitId={unitStatusTarget.unitId}
          draft={unitStatusDraft}
          statusOptions={FLEET_STATUS_OPTIONS.filter(option => option.value !== "archivado")}
          saving={unitStatusSaving}
          error={unitStatusError}
          willArchiveClient={unitStatusTarget.hasActiveClient && unitStatusDraft === "libre"}
          clientName={unitStatusTarget.name}
          onDraftChange={setUnitStatusDraft}
          onCancel={() => { if (!unitStatusSavingRef.current) setUnitStatusTarget(null); }}
          onConfirm={saveUnitStatus}
        />
      )}

      {selectedDetailRow && (
        <ReceivableDetailModal
          row={selectedDetailRow}
          onClose={() => setSelectedDetailRow(null)}
        />
      )}

      {managementRouteDraft ? (
        <div className="modal-overlay" onClick={() => setManagementRouteDraft(null)}>
          <div
            className="modal ar-priority-route-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ar-management-route-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="ar-priority-modal-kicker">Preparación de cobro</span>
                <h2 id="ar-management-route-title">{managementRouteDraft.unitId} · {managementRouteDraft.clientName}</h2>
              </div>
              <button type="button" className="modal-close" onClick={() => setManagementRouteDraft(null)} aria-label="Cerrar">X</button>
            </div>
            <div className="modal-body">
              <p className="ar-priority-modal-rule">
                <strong>Monto prellenado:</strong> toda la renta vencida hasta ayer. Puedes editarlo; el cambio no modifica el saldo real del cliente.
              </p>
              <div className="ar-priority-route-grid">
                <label>Monto a cobrar
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={managementRouteDraft.amount}
                    onChange={(event) => setManagementRouteDraft((current) => current ? { ...current, amount: event.target.value } : current)}
                    autoFocus
                  />
                </label>
                <label>Ruta
                  {managementRouteDraft.customRoute ? (
                    <input
                      value={managementRouteDraft.routeAssignment}
                      maxLength={12}
                      placeholder="Escribe la ruta"
                      onChange={(event) => setManagementRouteDraft((current) => current
                        ? { ...current, routeAssignment: event.target.value.toUpperCase().slice(0, 12) }
                        : current)}
                    />
                  ) : (
                    <select
                      value={managementRouteDraft.routeAssignment}
                      onChange={(event) => {
                        if (event.target.value === "__custom") {
                          setManagementRouteDraft((current) => current ? { ...current, customRoute: true, routeAssignment: "" } : current);
                          return;
                        }
                        setManagementRouteDraft((current) => current ? { ...current, routeAssignment: event.target.value } : current);
                      }}
                    >
                      <option value="">Seleccionar ruta</option>
                      {ROUTE_ASSIGNMENT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                      <option value="__custom">Otra</option>
                    </select>
                  )}
                </label>
                <label>Tipo de gestión
                  <select
                    value={managementRouteDraft.managementType}
                    onChange={(event) => setManagementRouteDraft((current) => current
                      ? { ...current, managementType: event.target.value as FieldManagementType }
                      : current)}
                  >
                    <option value="solo_cobrar">Solo cobrar</option>
                    <option value="cobrar_o_quitar">Cobrar o quitar</option>
                    <option value="desiste">Desiste</option>
                    <option value="quitar">Quitar</option>
                  </select>
                </label>
                <label>Urgencia
                  <select
                    value={managementRouteDraft.urgency}
                    onChange={(event) => setManagementRouteDraft((current) => current
                      ? { ...current, urgency: event.target.value as RouteUrgency }
                      : current)}
                  >
                    {ROUTE_URGENCY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className="ar-priority-route-comment">Comentario para el cobrador
                  <textarea
                    maxLength={25}
                    rows={2}
                    value={managementRouteDraft.comment}
                    onChange={(event) => setManagementRouteDraft((current) => current ? { ...current, comment: event.target.value } : current)}
                  />
                </label>
              </div>
            </div>
            <div className="ar-priority-modal-actions">
              <span>
                {!(Number(managementRouteDraft.amount) > 0)
                  ? "El monto debe ser mayor que cero."
                  : !normalizeRouteAssignment(managementRouteDraft.routeAssignment)
                    ? "Falta seleccionar la ruta."
                    : "Lista para enviar automáticamente a Ruta en calle."}
              </span>
              <div>
                <button type="button" className="button ghost" onClick={() => setManagementRouteDraft(null)}>Cancelar</button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!(Number(managementRouteDraft.amount) > 0) || !normalizeRouteAssignment(managementRouteDraft.routeAssignment)}
                  onClick={handleSaveManagementRoute}
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {isAddPublishedRouteOpen ? (
        <div className="modal-overlay" onClick={() => setIsAddPublishedRouteOpen(false)}>
          <div className="modal ar-add-route-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h2>Agregar unidad a Ruta en calle</h2>
              <button type="button" className="modal-close" onClick={() => setIsAddPublishedRouteOpen(false)}>X</button>
            </div>
            <div className="modal-body">
              {publishedRouteDraftError ? <p className="error-text">{publishedRouteDraftError}</p> : null}
              <div className="form-grid">
                <label>Unidad
                  <select
                    value={publishedRouteDraft.clientId}
                    onChange={(event) => updatePublishedRouteDraftClient(event.target.value)}
                  >
                    <option value="">Seleccionar unidad</option>
                    {publishedRouteAddRows.map((row) => (
                      <option key={row.id} value={row.id}>{row.unitId} - {row.name}</option>
                    ))}
                  </select>
                </label>
                <label>Tipo
                  <select
                    value={publishedRouteDraft.type}
                    onChange={(event) => setPublishedRouteDraft((current) => ({ ...current, type: event.target.value as FieldManagementType }))}
                  >
                    <option value="solo_cobrar">Solo cobrar</option>
                    <option value="cobrar_o_quitar">Cobrar o quitar</option>
                    <option value="desiste">Desiste</option>
                    <option value="quitar">Quitar</option>
                  </select>
                </label>
                <label>MIN. LIBERAR
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={publishedRouteDraft.amount}
                    onChange={(event) => setPublishedRouteDraft((current) => ({ ...current, amount: event.target.value }))}
                    placeholder={publishedRouteSuggestedReleaseAmount > 0 ? publishedRouteSuggestedReleaseAmount.toFixed(2) : "0.00"}
                  />
                  {publishedRouteSuggestedReleaseAmount > 0 ? (
                    <span className="hint ar-add-route-suggestion">Sugerido: {formatCurrency(publishedRouteSuggestedReleaseAmount)}</span>
                  ) : null}
                </label>
                <label>Ruta
                  {isPublishedRouteDraftCustomRouteOpen ? (
                    <input
                      className="ar-route-list-route-custom"
                      value={publishedRouteDraft.routeAssignment}
                      onChange={(event) => setPublishedRouteDraft((current) => ({ ...current, routeAssignment: event.target.value.toUpperCase().slice(0, 12) }))}
                      onBlur={(event) => {
                        const normalized = normalizeRouteAssignment(event.target.value);
                        if (event.target.value !== (normalized ?? "")) {
                          setPublishedRouteDraft((current) => ({ ...current, routeAssignment: normalized ?? "" }));
                        }
                        if (!normalized) setIsPublishedRouteDraftCustomRouteOpen(false);
                      }}
                      placeholder="Escribe ruta"
                      maxLength={12}
                      autoFocus
                    />
                  ) : (
                    <select
                      className="ar-route-list-route"
                      value={publishedRouteDraft.routeAssignment}
                      onChange={(event) => {
                        const selected = event.target.value;
                        if (selected === "__custom") {
                          setPublishedRouteDraft((current) => ({ ...current, routeAssignment: "" }));
                          setIsPublishedRouteDraftCustomRouteOpen(true);
                          return;
                        }
                        setPublishedRouteDraft((current) => ({ ...current, routeAssignment: selected }));
                      }}
                    >
                      <option value="">Sin ruta</option>
                      {ROUTE_ASSIGNMENT_OPTIONS.map((option) => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                      <option value="__custom">Otra</option>
                    </select>
                  )}
                </label>
                <label>Alarma
                  <select
                    value={publishedRouteDraft.urgency}
                    onChange={(event) => setPublishedRouteDraft((current) => ({ ...current, urgency: event.target.value as RouteUrgency }))}
                  >
                    {ROUTE_URGENCY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <label>Comentario
                  <input
                    value={publishedRouteDraft.comment}
                    onChange={(event) => setPublishedRouteDraft((current) => ({ ...current, comment: event.target.value }))}
                    placeholder="Comentario..."
                    maxLength={25}
                  />
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="button primary" onClick={() => void handleAddPublishedRoute()} disabled={!canSavePublishedRouteDraft}>
                  Agregar
                </button>
                <button type="button" className="button ghost" onClick={() => setIsAddPublishedRouteOpen(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {isClearManagementConfirmOpen ? (
        <div className="modal-overlay" onClick={cancelClearCollectionManagement}>
          <div className="modal confirm-modal" role="dialog" data-cxc-clear-dialog aria-modal="true" aria-label={isLocalContactCopy() ? "Limpiar checks de prueba" : "Limpiar gestión"} onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h2>{isLocalContactCopy() ? "Limpiar checks de prueba" : "Limpiar gestion"}</h2>
              <button type="button" className="modal-close" onClick={cancelClearCollectionManagement} disabled={isClearingCollectionManagement}>X</button>
            </div>
            <div className="confirm-modal-body">
              {isLocalContactCopy() ? <p>Se desmarcarán únicamente los checks de esta copia local de hoy. Los checks originales, los estados, las notas y la Ruta en calle se conservarán.</p> : <p>
                Se limpiarán los estados y checks de hoy de {portfolioScope === "all" ? "todas las carteras" : portfolioLabel(portfolioScope, portfolioConfig)}
                {clearableManagementRecordsCount > 0 ? ` (${clearableManagementRecordsCount} registro${clearableManagementRecordsCount === 1 ? "" : "s"}).` : "."}
                {" Las notas y las rutas se conservarán."}
                {portfolioScope !== "all" ? " Las demás carteras no se modificarán." : ""}
              </p>}
              {clearManagementBlockedReason ? <p role="alert">{clearManagementBlockedReason}</p> : null}
              {clearManagementError ? <div role="alert" className="ar-contact-counter-error">
                <strong>No se confirmó la limpieza.</strong><p>{clearManagementError}</p>
              </div> : null}
              <label className="form-field">
                Escribe {CLEAR_COLLECTION_MANAGEMENT_CONFIRMATION} para confirmar
                <input
                  value={clearManagementConfirmation}
                  onChange={(event) => setClearManagementConfirmation(event.target.value)}
                  disabled={isClearingCollectionManagement}
                  autoFocus
                />
              </label>
              <div className="confirm-modal-actions" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="button danger"
                  onClick={() => void handleClearCollectionManagement()}
                  disabled={isClearingCollectionManagement || !canConfirmClearManagement || managementInProgress || managementActivity?.clearBlocked}
                >
                  {isClearingCollectionManagement ? "Limpiando..." : isLocalContactCopy() ? "Limpiar checks de prueba" : "Limpiar gestion"}
                </button>
                <button type="button" className="button ghost" onClick={cancelClearCollectionManagement} disabled={isClearingCollectionManagement}>
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
