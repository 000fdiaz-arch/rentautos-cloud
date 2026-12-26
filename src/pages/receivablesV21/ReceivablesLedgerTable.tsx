import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { UnitAttention } from "./unitAttention";
import type { ContactShiftAccess } from "./contactShiftAccess";
import type { CollectionRequirement } from "./periodCommitment";
import { formatCurrency, formatDate } from "../../format";
import { STATE_LABEL, type ReceivableRow, type ReceivableState } from "../../receivablesV21";
import type { Client, Payment } from "../../types";
import {
  fieldManagementLabel,
  type CollectionStatusRecord,
  type DailyContactCloudAttempts,
  type DailyContactResult,
  type DailyContactSaveStates,
  type DailyContactShift,
  type OperationalReviewCheck,
  type FieldManagementType
} from "./receivablesTypes";
import { ReceivableTableRow } from "./ReceivableTableRow";
import type { ReceivableRiskSignal } from "./receivableRiskSignals";
import type { ClientTenureProfile } from "./receivablesPriority";
import type { ClientPaymentToday } from "./collectionContactSummary";
import type { WeeklyRentSummary } from "./weeklyRentSummary";
import { reconcileUnitSelection, type UnitSelection } from "./singleUnitNavigation";
import { readReceivablesSelection, receivablesSelectionKey, writeReceivablesViewValue } from "./receivablesViewStorage";
import { normalizeReviewValue, operationalReviewProgress } from "./operationalReview";
import { useSundayUnitReservation } from "./SundayUnitReservations";
import { sundayUnitKey } from "./sundayReservationData";
import { useManagementDraft } from "./ManagementDraftGate";
import type { ReceivablesWorkspaceDraft } from "./receivablesDraftRecovery";
import {
  COLLECTION_CUT_OPTIONS,
  COLLECTION_STATUS_HELP,
  COLLECTION_STATUS_OPTIONS,
  ROUTE_ASSIGNMENT_OPTIONS,
  ROUTE_URGENCY_OPTIONS,
  normalizeRouteAssignment,
  overdueInstallmentsText,
  stateToneClass,
  type CollectionClosureItem,
  type CollectionCutKey,
  type ReceivablesViewMode,
  type ReceivablesWorkflowTab
} from "./receivablesPageRules";

export type ReceivablesHistoryRow = {
  clientId: string;
  unitId: string;
  clientName: string;
  lastPaymentDate: string | null;
  lastPaymentAt?: string | null;
  receivableState: string;
  totalPending: number;
  cuts: Partial<Record<CollectionCutKey, CollectionClosureItem>>;
};

type Props = {
  otherChargesRetentionByClient?: import("../../types").OtherChargesRetentionByClient;
  dataOwnerUserId?: string | null;
  historyPayments?: Payment[];
  isPaymentHistoryLoaded?: boolean;
  tableScrollRef: RefObject<HTMLDivElement>;
  viewMode: ReceivablesViewMode;
  selectedHistoryDate: string;
  selectedHistoryRows: ReceivablesHistoryRow[];
  rows: ReceivableRow[];
  navigationGroupKey?: string;
  navigationStorageKey?: string;
  navigationReady?: boolean;
  navigationGroupLabel?: string;
  navigationTarget?: { id: string; request: number } | null;
  emptyState?: { title: string; description: string; actionLabel: string };
  collectionStatusByClient: Record<string, CollectionStatusRecord>;
  confirmedManagementByClient?: Record<string, CollectionStatusRecord>;
  managementSavingByClient?: Record<string, boolean>;
  managementSaveErrorsByClient?: Record<string, boolean>;
  autoAdvanceOnContact?: boolean;
  dailyContactCloudAttemptsByClient: Record<string, DailyContactCloudAttempts>;
  dailyContactSaveStatesByClient: Record<string, DailyContactSaveStates>;
  contactShiftAccess?: ContactShiftAccess;
  collectionRequirementByClient?: ReadonlyMap<string, CollectionRequirement>;
  unitAttentionByClient?: ReadonlyMap<string, UnitAttention>;
  onVisibleUnitChange?: (clientId: string | null, unitId?: string) => void;
  pinnedUnitId?: string;
  firstPendingUnitId?: string;
  onRetryManagement?: () => void;
  onSaveCurrent?: (clientId: string) => Promise<boolean>;
  riskSignalsByClient: Map<string, ReceivableRiskSignal[]>;
  clientStatusById: Map<string, Client["status"]>;
  tenureLabelByClient: Map<string, string>;
  clientTenureById?: Map<string, ClientTenureProfile>;
  paymentTodayByClient?: Map<string, ClientPaymentToday>;
  weeklyRentByClient?: Map<string, WeeklyRentSummary>;
  paymentsTodayReady?: boolean;
  todayDateKey: string;
  now: Date;
  isTodayCollectionClosed: boolean;
  workflowTab: ReceivablesWorkflowTab;
  todayCollectionCuts: Partial<Record<CollectionCutKey, { items: CollectionClosureItem[] }>>;
  visibleCollectionCut: CollectionCutKey | "all";
  buildWhatsAppReceivableMessage: (row: ReceivableRow) => string;
  getWhatsAppGroupRows: (row: ReceivableRow) => ReceivableRow[] | undefined;
  getStatementGroupRows: (row: ReceivableRow) => ReceivableRow[] | undefined;
  onSelectDetail: (row: ReceivableRow) => void;
  onEditUnitStatus?: (row: ReceivableRow) => void;
  onCollectionCutStatusChange: (cutKey: CollectionCutKey, clientId: string, nextStatus: string) => void;
  onCollectionCutCommentChange: (cutKey: CollectionCutKey, clientId: string, value: string) => void;
  onRouteTagChange: (clientId: string, tagged: boolean) => boolean | Promise<boolean>;
  onRouteManagementTypeChange: (clientId: string, value: FieldManagementType) => void;
  onRouteManagementCommentChange: (clientId: string, value: string) => void;
  onRouteAssignmentChange: (clientId: string, value: string) => void;
  onRouteUrgencyChange: (clientId: string, value: "normal" | "urgent" | "very_urgent") => void;
  onRouteReleaseAmountChange: (clientId: string, value: string) => void;
  onRemoveFromRoute: (clientId: string) => void;
  onWhatsAppMessageSent: (clientId: string, message: string) => void;
  onSupportNoteChange: (clientId: string, value: string) => void;
  onContactTimeChange: (clientId: string, value: string) => void;
  onPersistPendingChanges: () => void;
  onDailyContactAttemptChange: (clientId: string, shift: DailyContactShift, result: DailyContactResult | "pending") => void;
  onOperationalReviewChange: (clientId: string, operationalStatus: string, check: OperationalReviewCheck, checked: boolean) => void;
  onOpenRoutePreparation: (clientId: string) => void;
  onOpenRoute: () => void;
  onClearFilters: () => void;
};

type SundayAdvanceSource = { row: ReceivableRow; group: string; date: string; token: string;
  kind: "contact" | "daily" | "review" | "route"; phase: "waiting" | "moving" | "none" | "error" };

function getCutItemsForClient(
  cuts: Partial<Record<CollectionCutKey, { items: CollectionClosureItem[] }>>,
  clientId: string
): Partial<Record<CollectionCutKey, CollectionClosureItem>> {
  const cutItems: Partial<Record<CollectionCutKey, CollectionClosureItem>> = {};
  for (const option of COLLECTION_CUT_OPTIONS) {
    const item = cuts[option.key]?.items.find((cutItem) => cutItem.clientId === clientId);
    if (item) cutItems[option.key] = item;
  }
  return cutItems;
}

function renderCutStatusCell(item: CollectionClosureItem | undefined) {
  if (!item) return <span className="ar-cut-empty">Sin corte</span>;
  const label = COLLECTION_STATUS_OPTIONS.find((option) => option.value === item.collectionStatus)?.label ?? "Sin estado";
  return (
    <div className="ar-cut-cell-content">
      <span
        className={`ar-cut-status ar-cut-status--${item.collectionStatus}`}
        title={COLLECTION_STATUS_HELP[item.collectionStatus]}
      >
        {label}
      </span>
      {item.comment ? <span className="hint ar-cut-comment">Comentario: {item.comment}</span> : null}
      <div className="ar-cut-actions">
        {item.whatsAppMessageSentAt ? <span>Enviado</span> : item.whatsAppMessageCopiedAt ? <span>Por enviar</span> : null}
        {item.managementAmount ? (
          <span>
            {fieldManagementLabel(item.managementType)} en ruta {formatCurrency(item.managementAmount)}
          </span>
        ) : null}
        {item.contactTime ? <span>Contactar {item.contactTime}</span> : null}
        {item.managementComment ? <span>{item.managementComment}</span> : null}
      </div>
    </div>
  );
}

function renderHistoryCutStack(item: CollectionClosureItem | undefined, cutKey: CollectionCutKey) {
  const cutOption = COLLECTION_CUT_OPTIONS.find((option) => option.key === cutKey);
  return (
    <div className={`ar-cut-stack-row ar-cut-stack-row--${cutKey}`}>
      <span className="ar-cut-stack-label">
        {cutOption?.shortLabel ?? "Gestion"}
      </span>
      {renderCutStatusCell(item)}
    </div>
  );
}

function firstName(value: string): string {
  return value.trim().split(/\s+/)[0] || value;
}

function useStableEvent<T extends (...args: any[]) => any>(handler: T): T {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  return useCallback(((...args: Parameters<T>) => handlerRef.current(...args)) as T, []);
}

export const ReceivablesLedgerTable = memo(function ReceivablesLedgerTable({
  otherChargesRetentionByClient,
  dataOwnerUserId,
  historyPayments,
  isPaymentHistoryLoaded,
  tableScrollRef,
  viewMode,
  selectedHistoryDate,
  selectedHistoryRows,
  rows: sourceRows,
  navigationGroupKey = "all",
  navigationStorageKey,
  navigationReady = true,
  navigationGroupLabel,
  navigationTarget,
  emptyState,
  collectionStatusByClient,
  confirmedManagementByClient,
  managementSavingByClient,
  managementSaveErrorsByClient,
  autoAdvanceOnContact = false,
  dailyContactCloudAttemptsByClient,
  dailyContactSaveStatesByClient,
  contactShiftAccess,
  collectionRequirementByClient,
  unitAttentionByClient,
  onVisibleUnitChange,
  pinnedUnitId,
  firstPendingUnitId,
  onRetryManagement,
  onSaveCurrent,
  riskSignalsByClient,
  clientStatusById,
  tenureLabelByClient,
  clientTenureById,
  paymentTodayByClient,
  weeklyRentByClient,
  paymentsTodayReady = true,
  todayDateKey,
  now,
  isTodayCollectionClosed,
  workflowTab,
  todayCollectionCuts,
  visibleCollectionCut,
  buildWhatsAppReceivableMessage,
  getWhatsAppGroupRows,
  getStatementGroupRows,
  onSelectDetail,
  onEditUnitStatus,
  onCollectionCutStatusChange,
  onCollectionCutCommentChange,
  onRouteTagChange,
  onRouteManagementTypeChange,
  onRouteManagementCommentChange,
  onRouteAssignmentChange,
  onRouteUrgencyChange,
  onRouteReleaseAmountChange,
  onRemoveFromRoute,
  onWhatsAppMessageSent,
  onSupportNoteChange,
  onContactTimeChange,
  onPersistPendingChanges,
  onDailyContactAttemptChange,
  onOperationalReviewChange,
  onOpenRoutePreparation,
  onOpenRoute,
  onClearFilters
}: Props) {
  const sundayReservation = useSundayUnitReservation();
  const managementDraft = useManagementDraft(), recoveredDraft = managementDraft?.recovery;
  const workspaceRecovered = managementDraft?.hasRecovered("workspace") === true;
  const recoveredAdvance = useRef<string | null>(null);
  const [sundayAdvance, setSundayAdvance] = useState<SundayAdvanceSource | null>(null);
  const [saveNext, setSaveNext] = useState<{ client: string; group: string; date: string; phase: "saving" | "confirmed" } | null>(null);
  const saveNextRunning = useRef(false);
  const [saveNextMessage, setSaveNextMessage] = useState("");
  const rows = useMemo(() => {
    if (!sundayReservation?.enabled || !sundayAdvance || sundayAdvance.group !== navigationGroupKey || sundayAdvance.date !== todayDateKey
      || sourceRows.some(row => row.id === sundayAdvance.row.id)
      || sourceRows.some(row => sundayUnitKey(row.unitId) === sundayUnitKey(sundayAdvance.row.unitId))) return sourceRows;
    return [...sourceRows, sundayAdvance.row].sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }));
  }, [sourceRows, sundayAdvance, sundayReservation?.enabled, navigationGroupKey, todayDateKey]);
  const sundayMove = useRef(false), sundayRequest = useRef(0), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++sundayRequest.current; }; }, []);
  const [customRouteEditorByClient, setCustomRouteEditorByClient] = useState<Record<string, boolean>>({});
  const [routeAmountDraftByClient, setRouteAmountDraftByClient] = useState<Record<string, string>>({});
  const [contactAdvance, setContactAdvance] = useState<{ clientId: string; group: string } | null>(null);
  const [dailyContactAdvance, setDailyContactAdvance] = useState<{ clientId: string; group: string; date: string; shift: DailyContactShift } | null>(null);
  const [reviewAdvance, setReviewAdvance] = useState<{ clientId: string; unitId: string; status: string; group: string } | null>(null);
  const rowIds = useMemo(() => rows.map(row => row.id), [rows]);
  const [selection, setSelection] = useState<UnitSelection>(() => navigationTarget
    ? { group: navigationGroupKey, rowId: rowIds.includes(navigationTarget.id) ? navigationTarget.id : rowIds[0] ?? null, rowIds }
    : readReceivablesSelection(navigationStorageKey, navigationGroupKey)
      ?? { group: navigationGroupKey, rowId: rowIds[0] ?? null, rowIds });
  const [appliedNavigationTarget, setAppliedNavigationTarget] = useState(navigationTarget);
  const requestedRowId = navigationTarget !== appliedNavigationTarget && navigationTarget && rowIds.includes(navigationTarget.id)
    ? navigationTarget.id : null;
  if (navigationTarget !== appliedNavigationTarget) {
    setAppliedNavigationTarget(navigationTarget);
    setContactAdvance(null);
    setDailyContactAdvance(null);
    setReviewAdvance(null);
    if (sundayAdvance) setSundayAdvance(null);
  }
  const keepCurrent = selection.rowId && unitAttentionByClient?.get(selection.rowId)?.blocked && rowIds.includes(selection.rowId);
  const proposedSelection = !navigationReady && selection.group === navigationGroupKey ? selection
    : pinnedUnitId && selection.rowId !== pinnedUnitId && rowIds.includes(pinnedUnitId)
    ? { group: navigationGroupKey, rowId: pinnedUnitId, rowIds }
    : requestedRowId && !pinnedUnitId
    ? { group: navigationGroupKey, rowId: requestedRowId, rowIds }
    : keepCurrent && selection.group !== navigationGroupKey
      ? { ...selection, group: navigationGroupKey, rowIds } : reconcileUnitSelection(selection, navigationGroupKey, rowIds);
  const firstPendingIndex = firstPendingUnitId ? rowIds.indexOf(firstPendingUnitId) : -1;
  // Completed earlier units remain available for review. A saved position,
  // search or remote navigation may never jump past the first unfinished unit.
  const currentSelection = navigationReady && firstPendingIndex >= 0 && rowIds.indexOf(proposedSelection.rowId ?? "") > firstPendingIndex
    ? { group: navigationGroupKey, rowId: firstPendingUnitId!, rowIds } : proposedSelection;
  if (currentSelection !== selection) setSelection(currentSelection);
  const currentRowIndex = Math.max(0, rows.findIndex(row => row.id === currentSelection.rowId));
  const visibleRows = rows.slice(currentRowIndex, currentRowIndex + 1);
  const attention = visibleRows[0] ? unitAttentionByClient?.get(visibleRows[0].id) : undefined;
  const liveNavigation = useRef({ group: navigationGroupKey, date: todayDateKey, client: currentSelection.rowId, rows });
  liveNavigation.current = { group: navigationGroupKey, date: todayDateKey, client: currentSelection.rowId, rows };
  const armSundayAdvance = useStableEvent((clientId: string, kind: SundayAdvanceSource["kind"]) => {
    const row = rows.find(item => item.id === clientId);
    if (!autoAdvanceOnContact || !row || !sundayReservation?.enabled || !sundayReservation.owns(row.unitId)) return false;
    let token: string | undefined;
    try { token = sundayReservation.authorize().reservationId; } catch { return false; }
    if (!token) return false;
    setSundayAdvance({ row, group: navigationGroupKey, date: todayDateKey, token, kind, phase: "waiting" });
    return true;
  });
  const advanceConfirmedSunday = useStableEvent(() => {
    if (!sundayAdvance || !sundayReservation?.enabled || sundayMove.current || sundayReservation.working || sundayReservation.target?.busy
      || sundayAdvance.group !== navigationGroupKey || sundayAdvance.date !== todayDateKey || currentSelection.rowId !== sundayAdvance.row.id) return;
    const source = sundayAdvance, request = ++sundayRequest.current;
    const candidates = rows.slice(rows.findIndex(row => row.id === source.row.id) + 1).map(row => row.id);
    const current = (clientId?: string, unit?: string) => mounted.current && sundayRequest.current === request
      && liveNavigation.current.group === source.group && liveNavigation.current.date === source.date && liveNavigation.current.client === source.row.id
      && (!clientId || liveNavigation.current.rows.some(row => row.id === clientId && (!unit || sundayUnitKey(row.unitId) === unit)));
    sundayMove.current = true;
    setSundayAdvance({ ...source, phase: "moving" });
    setContactAdvance(null); setDailyContactAdvance(null); setReviewAdvance(null);
    void sundayReservation.advance(source.row.id, source.token, candidates, current).then(result => {
      if (!current()) return;
      if (result.status === "moved" && result.clientId) {
        setSelection({ group: source.group, rowId: result.clientId, rowIds: liveNavigation.current.rows.map(row => row.id) });
        setSundayAdvance(null);
      } else setSundayAdvance({ ...source, phase: result.status === "none" ? "none" : "error" });
    }).finally(() => { sundayMove.current = false; });
  });
  useEffect(() => {
    if (sundayAdvance && (!sundayReservation?.enabled || sundayAdvance.group !== navigationGroupKey || sundayAdvance.date !== todayDateKey
      || currentSelection.rowId !== sundayAdvance.row.id)) setSundayAdvance(null);
  }, [sundayAdvance, sundayReservation?.enabled, navigationGroupKey, todayDateKey, currentSelection.rowId]);
  useEffect(() => {
    if (!autoAdvanceOnContact || !navigationReady || viewMode !== "cartera" || workflowTab !== "management" || !recoveredDraft || !workspaceRecovered) return;
    const saved = recoveredDraft.data.sections.workspace?.value as ReceivablesWorkspaceDraft | undefined;
    const row = rows.find(item => item.id === saved?.navigation?.rowId);
    if (!saved || !row || currentSelection.rowId !== row.id || sundayAdvance
      || saved.navigation.unitId && sundayUnitKey(saved.navigation.unitId) !== sundayUnitKey(row.unitId)) return;
    const key = JSON.stringify([recoveredDraft.id, row.id, todayDateKey]);
    const pending = managementDraft?.sections.workspace?.value as ReceivablesWorkspaceDraft | undefined;
    const rowForm = recoveredDraft.data.sections[`row:${row.id}`]?.value as { isRouteModalOpen?: boolean; isRouteRemovalOpen?: boolean; routePreparationDraft?: unknown } | undefined;
    if (recoveredAdvance.current === key || pending?.conflicts?.some(conflict => conflict.clientId === row.id)
      || saved.forms?.managementRouteDraft || Object.keys(saved.forms?.recoveredRoutes ?? {}).length
      || saved.forms?.fieldManagementModalClientId || saved.forms?.unitStatusRowId || saved.forms?.isAddPublishedRouteOpen
      || rowForm?.isRouteModalOpen || rowForm?.isRouteRemovalOpen || rowForm?.routePreparationDraft) return;
    const contact = saved.contacts?.find(item => item.clientId === row.id && item.date === todayDateKey && item.result === "contacted");
    const operations = saved.changes?.[row.id] ?? [];
    const status = normalizeReviewValue(row.operationalStatus ?? "activo");
    const review = operations.some(operation => operation.path?.[0] === "operationalReviewChecks")
      && operationalReviewProgress(collectionStatusByClient[row.id], row.unitId, status, todayDateKey).complete;
    const contacted = operations.some(operation => operation.path?.join(".") === "status" && operation.value === "contacted")
      && collectionStatusByClient[row.id]?.status === "contacted";
    const kind = contact ? "daily" : review ? "review" : contacted ? "contact" : null;
    if (!kind || sundayReservation?.enabled && !armSundayAdvance(row.id, kind)) return;
    recoveredAdvance.current = key;
    if (contact) setDailyContactAdvance({ clientId: row.id, group: navigationGroupKey, date: todayDateKey, shift: contact.shift });
    else if (review) setReviewAdvance({ clientId: row.id, unitId: row.unitId, status, group: navigationGroupKey });
    else setContactAdvance({ clientId: row.id, group: navigationGroupKey });
  }, [autoAdvanceOnContact, navigationReady, viewMode, workflowTab, recoveredDraft, workspaceRecovered, rows, currentSelection.rowId,
    sundayAdvance, navigationGroupKey, todayDateKey, collectionStatusByClient, sundayReservation, armSundayAdvance, managementDraft, managementDraft?.sections]);
  useEffect(() => {
    if (navigationReady) onVisibleUnitChange?.(visibleRows[0]?.id ?? null, visibleRows[0]?.unitId);
  }, [navigationReady, visibleRows[0]?.id, visibleRows[0]?.unitId, onVisibleUnitChange]);
  useEffect(() => {
    if (navigationReady && navigationStorageKey && rowIds.length && currentSelection.rowId) {
      writeReceivablesViewValue(receivablesSelectionKey(navigationStorageKey, navigationGroupKey), currentSelection);
    }
  }, [navigationReady, navigationStorageKey, navigationGroupKey, rowIds.length, currentSelection]);
  const stableOnSelectDetail = useStableEvent(onSelectDetail);
  const stableOnEditUnitStatus = useStableEvent((row: ReceivableRow) => onEditUnitStatus?.(row));
  const stableOnCollectionCutStatusChange = useStableEvent((cutKey: CollectionCutKey, clientId: string, nextStatus: string) => {
    if (nextStatus === "contacted" && collectionStatusByClient[clientId]?.status !== "contacted") armSundayAdvance(clientId, "contact");
    else if (nextStatus !== "contacted" && sundayAdvance?.row.id === clientId && sundayAdvance.kind === "contact") setSundayAdvance(null);
    setContactAdvance(autoAdvanceOnContact && nextStatus === "contacted" && collectionStatusByClient[clientId]?.status !== "contacted"
      ? { clientId, group: navigationGroupKey } : null);
    onCollectionCutStatusChange(cutKey, clientId, nextStatus);
  });
  useEffect(() => {
    if (!contactAdvance || saveNext) return;
    const { clientId, group } = contactAdvance;
    const record = collectionStatusByClient[clientId];
    if (!autoAdvanceOnContact || group !== navigationGroupKey || currentSelection.rowId !== clientId || record?.status !== "contacted") {
      setContactAdvance(null); return;
    }
    const confirmed = confirmedManagementByClient?.[clientId];
    if (managementSavingByClient?.[clientId] || managementSaveErrorsByClient?.[clientId] || attention?.blocked
      || confirmed?.status !== "contacted" || JSON.stringify(record) !== JSON.stringify(confirmed)) return;
    if (sundayReservation?.enabled) { if (sundayAdvance) advanceConfirmedSunday(); return; }
    const nextRow = rows[rows.findIndex(row => row.id === clientId) + 1];
    if (nextRow) setSelection({ group: navigationGroupKey, rowId: nextRow.id, rowIds });
    setContactAdvance(null);
  }, [contactAdvance, autoAdvanceOnContact, navigationGroupKey, currentSelection.rowId, collectionStatusByClient,
    confirmedManagementByClient, managementSavingByClient, managementSaveErrorsByClient, attention?.blocked, rows, rowIds, sundayReservation, sundayAdvance, advanceConfirmedSunday, saveNext]);
  const stableOnCollectionCutCommentChange = useStableEvent(onCollectionCutCommentChange);
  const stableOnRouteTagChange = useStableEvent((clientId: string, tagged: boolean) => {
    if (tagged) armSundayAdvance(clientId, "route");
    return onRouteTagChange(clientId, tagged);
  });
  const stableOnRouteManagementTypeChange = useStableEvent(onRouteManagementTypeChange);
  const stableOnRouteManagementCommentChange = useStableEvent(onRouteManagementCommentChange);
  const stableOnRouteAssignmentChange = useStableEvent(onRouteAssignmentChange);
  const stableOnRouteUrgencyChange = useStableEvent(onRouteUrgencyChange);
  const stableOnRouteReleaseAmountChange = useStableEvent(onRouteReleaseAmountChange);
  const stableOnWhatsAppMessageSent = useStableEvent(onWhatsAppMessageSent);
  const stableOnSupportNoteChange = useStableEvent(onSupportNoteChange);
  const stableOnContactTimeChange = useStableEvent(onContactTimeChange);
  const stableOnPersistPendingChanges = useStableEvent(onPersistPendingChanges);
  const stableOnDailyContactAttemptChange = useStableEvent((clientId: string, shift: DailyContactShift, result: DailyContactResult | "pending") => {
    if (result === "contacted") armSundayAdvance(clientId, "daily");
    else if (sundayAdvance?.row.id === clientId && sundayAdvance.kind === "daily") setSundayAdvance(null);
    setDailyContactAdvance(autoAdvanceOnContact && result === "contacted"
      ? { clientId, group: navigationGroupKey, date: todayDateKey, shift } : null);
    onDailyContactAttemptChange(clientId, shift, result);
  });
  useEffect(() => {
    if (!dailyContactAdvance || saveNext) return;
    const { clientId, group, date, shift } = dailyContactAdvance;
    const saveState = dailyContactSaveStatesByClient[clientId]?.[shift];
    if (!autoAdvanceOnContact || group !== navigationGroupKey || date !== todayDateKey
      || currentSelection.rowId !== clientId) {
      setDailyContactAdvance(null); return;
    }
    if (saveState === "saving" || saveState === "error" || managementSavingByClient?.[clientId] || managementSaveErrorsByClient?.[clientId]
      || JSON.stringify(collectionStatusByClient[clientId]) !== JSON.stringify(confirmedManagementByClient?.[clientId])
      || dailyContactCloudAttemptsByClient[clientId]?.[shift]?.result !== "contacted"
      || attention?.blocked) return;
    if (sundayReservation?.enabled) { if (sundayAdvance) advanceConfirmedSunday(); return; }
    const nextRow = rows[rows.findIndex(row => row.id === clientId) + 1];
    if (nextRow) setSelection({ group: navigationGroupKey, rowId: nextRow.id, rowIds });
    setDailyContactAdvance(null);
  }, [dailyContactAdvance, autoAdvanceOnContact, navigationGroupKey, todayDateKey, currentSelection.rowId,
    dailyContactSaveStatesByClient, dailyContactCloudAttemptsByClient, attention?.blocked, rows, rowIds, sundayReservation, sundayAdvance, advanceConfirmedSunday,
    managementSavingByClient, managementSaveErrorsByClient, collectionStatusByClient, confirmedManagementByClient, saveNext]);
  const stableOnOperationalReviewChange = useStableEvent((clientId: string, operationalStatus: string, check: OperationalReviewCheck, checked: boolean) => {
    const row = rows.find(item => item.id === clientId);
    const review = row ? operationalReviewProgress(collectionStatusByClient[clientId], row.unitId, operationalStatus, todayDateKey) : undefined;
    const complete = checked && row && review && operationalReviewProgress({ operationalReviewChecks: {
      unitId: row.unitId, status: normalizeReviewValue(operationalStatus), gpsReviewed: review.gpsReviewed,
      billingGroupAbsent: review.billingGroupAbsent, whatsAppBalancesReviewed: review.whatsAppBalancesReviewed,
      workshopConfirmed: review.workshopConfirmed, [check]: checked, updatedAt: new Date().toISOString()
    } }, row.unitId, operationalStatus, todayDateKey).complete;
    if (complete) armSundayAdvance(clientId, "review");
    setReviewAdvance(complete && row
      ? { clientId, unitId: row.unitId, status: normalizeReviewValue(operationalStatus), group: navigationGroupKey } : null);
    onOperationalReviewChange(clientId, operationalStatus, check, checked);
  });
  useEffect(() => {
    if (!reviewAdvance || saveNext) return;
    const { clientId, unitId, status, group } = reviewAdvance;
    const row = rows.find(item => item.id === clientId);
    const record = collectionStatusByClient[clientId];
    if (group !== navigationGroupKey || currentSelection.rowId !== clientId || !row || row.unitId !== unitId
      || normalizeReviewValue(row.operationalStatus ?? "activo") !== status
      || !operationalReviewProgress(record, unitId, status, todayDateKey).complete) {
      setReviewAdvance(null); return;
    }
    const confirmed = confirmedManagementByClient?.[clientId];
    if (managementSavingByClient?.[clientId] || managementSaveErrorsByClient?.[clientId] || attention?.blocked
      || !operationalReviewProgress(confirmed, unitId, status, todayDateKey).complete || JSON.stringify(record) !== JSON.stringify(confirmed)) return;
    if (sundayReservation?.enabled) { if (sundayAdvance) advanceConfirmedSunday(); return; }
    const nextRow = rows[rows.findIndex(item => item.id === clientId) + 1];
    if (nextRow) setSelection({ group: navigationGroupKey, rowId: nextRow.id, rowIds });
    setReviewAdvance(null);
  }, [reviewAdvance, navigationGroupKey, currentSelection.rowId, rows, rowIds, collectionStatusByClient,
    confirmedManagementByClient, managementSavingByClient, managementSaveErrorsByClient, attention?.blocked, sundayReservation, sundayAdvance, advanceConfirmedSunday, todayDateKey, saveNext]);
  useEffect(() => {
    if (sundayAdvance?.kind !== "route" || sundayAdvance.phase !== "waiting" || currentSelection.rowId !== sundayAdvance.row.id) return;
    const record = collectionStatusByClient[sundayAdvance.row.id], confirmed = confirmedManagementByClient?.[sundayAdvance.row.id];
    if (record?.isRouteTagged && !attention?.blocked && !managementSavingByClient?.[sundayAdvance.row.id]
      && !managementSaveErrorsByClient?.[sundayAdvance.row.id] && JSON.stringify(record) === JSON.stringify(confirmed)) advanceConfirmedSunday();
  }, [sundayAdvance, currentSelection.rowId, collectionStatusByClient, confirmedManagementByClient, attention?.blocked,
    managementSavingByClient, managementSaveErrorsByClient, advanceConfirmedSunday, sundayReservation]);
  const stableOnOpenRoutePreparation = useStableEvent(onOpenRoutePreparation);
  const stableOnOpenRoute = useStableEvent(onOpenRoute);
  const stableOnNextUnit = useStableEvent(() => changeUnit(currentRowIndex + 1));
  const stableOnPreviousUnit = useStableEvent(() => changeUnit(currentRowIndex - 1));
  const stableRetryManagement = useStableEvent(() => onRetryManagement?.());
  const stableSaveAndNext = useStableEvent(async () => {
    const client = currentSelection.rowId;
    if (!onSaveCurrent || !client || saveNextRunning.current) return;
    const request = { client, group: navigationGroupKey, date: todayDateKey, phase: "saving" as const };
    saveNextRunning.current = true;
    setSaveNextMessage(""); setSaveNext(request);
    setContactAdvance(null); setDailyContactAdvance(null); setReviewAdvance(null);
    try {
      const saved = await onSaveCurrent(client);
      if (!mounted.current || liveNavigation.current.group !== request.group || liveNavigation.current.date !== request.date
        || liveNavigation.current.client !== client) { if (mounted.current) setSaveNext(null); return; }
      if (saved) setSaveNext({ ...request, phase: "confirmed" });
      else {
        setSaveNext(null);
        setSaveNextMessage("No se pudo confirmar todo el guardado. Tus cambios pendientes se conservan; revisa el aviso y vuelve a intentarlo.");
      }
    } catch {
      if (mounted.current) {
        setSaveNext(null);
        setSaveNextMessage("No se confirmó el guardado. Tus cambios pendientes se conservan; vuelve a intentarlo.");
      }
    } finally { saveNextRunning.current = false; }
  });
  useEffect(() => {
    if (!saveNext || saveNext.phase !== "confirmed") return;
    if (currentSelection.rowId !== saveNext.client || navigationGroupKey !== saveNext.group || todayDateKey !== saveNext.date) {
      setSaveNext(null); return;
    }
    if (managementSavingByClient?.[saveNext.client] || Object.values(dailyContactSaveStatesByClient[saveNext.client] ?? {}).includes("saving")) return;
    if (attention?.blocked) { setSaveNextMessage(""); setSaveNext(null); return; }
    const nextRow = rows[rows.findIndex(row => row.id === saveNext.client) + 1];
    if (nextRow) {
      setSelection({ group: navigationGroupKey, rowId: nextRow.id, rowIds });
      setSaveNextMessage("");
    } else setSaveNextMessage("Guardado. Llegaste a la última unidad de esta lista.");
    setSaveNext(null);
  }, [saveNext, currentSelection.rowId, navigationGroupKey, todayDateKey, managementSavingByClient,
    dailyContactSaveStatesByClient, attention, rows, rowIds]);
  const unitNavigation = renderRowsNavigation();

  const collectionCutItemsByClient = useMemo(() => {
    const byClient = new Map<string, Partial<Record<CollectionCutKey, CollectionClosureItem>>>();
    for (const row of rows) byClient.set(row.id, getCutItemsForClient(todayCollectionCuts, row.id));
    return byClient;
  }, [rows, todayCollectionCuts]);

  function updateRouteAmountDraft(clientId: string, value: string): void {
    setRouteAmountDraftByClient((current) => ({
      ...current,
      [clientId]: value
    }));
  }

  function changeUnit(nextIndex: number): void {
    if (attention?.blocked || sundayReservation?.advancing || saveNext) return;
    const nextRow = rows[Math.max(0, Math.min(rows.length - 1, nextIndex))];
    if (!nextRow) return;
    setDailyContactAdvance(null);
    setContactAdvance(null); setSaveNextMessage("");
    setReviewAdvance(null);
    setSundayAdvance(null); ++sundayRequest.current;
    onPersistPendingChanges();
    setSelection({ group: navigationGroupKey, rowId: nextRow.id, rowIds });
    window.requestAnimationFrame(() => {
      if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
      tableScrollRef.current?.scrollIntoView({ block: "start" });
    });
  }

  function renderRowsNavigation() {
    if (rows.length === 0) return null;
    return (
      <nav className="ar-ledger-pagination ar-ledger-unit-navigation" aria-label="Navegación de unidades">
        <button
          type="button"
          className="button ghost ar-ledger-pagination-button"
          onClick={stableOnPreviousUnit}
          disabled={currentRowIndex === 0 || attention?.blocked || sundayReservation?.advancing || Boolean(saveNext)}
          title={attention?.reason}
        >
          Anterior
        </button>
        <span className="ar-ledger-pagination-status" aria-live="polite" aria-atomic="true">
          {navigationGroupLabel ? <span className="ar-contact-navigation-group">{navigationGroupLabel}</span> : null}
          <strong>Unidad {currentRowIndex + 1} de {rows.length}</strong>
          {saveNext ? <small role="status">Guardando notas y checks…</small> : saveNextMessage ? <small role="status">{saveNextMessage}</small> : null}
          {sundayAdvance?.phase === "moving" ? <small role="status">Buscando y reservando el siguiente auto disponible…</small> : null}
          {sundayAdvance && ["none", "error"].includes(sundayAdvance.phase) ? <small role="status">
            <span>{sundayAdvance.phase === "error" ? "No se pudo confirmar el avance. Tu gestión guardada se conserva." : currentRowIndex < rows.length - 1 ? "No hay otro auto disponible: los siguientes están reservados." : "Llegaste al último auto de esta lista."}</span>
            {currentRowIndex < rows.length - 1 || sundayAdvance.phase === "error" ? <button type="button" onClick={advanceConfirmedSunday} disabled={sundayReservation?.working || sundayReservation?.target?.busy}>Buscar siguiente disponible</button> : null}
          </small> : null}
          {attention?.blocked ? <small className="ar-unit-attention" role="status">{attention.reason}{attention.retry ? <button type="button" onClick={stableRetryManagement}>Reintentar guardado</button> : null}</small> : null}
        </span>
        <div className="ar-ledger-next-actions"><button
          type="button"
          className="button ghost ar-ledger-pagination-button"
          onClick={stableOnNextUnit}
          disabled={currentRowIndex >= rows.length - 1 || attention?.blocked || sundayReservation?.advancing || Boolean(saveNext)}
          title={attention?.reason}
        >
          Siguiente
        </button>
        {onSaveCurrent ? <button type="button" className="button ar-ledger-save-next" onClick={() => void stableSaveAndNext()}
          disabled={Boolean(saveNext)} aria-busy={Boolean(saveNext)}>{saveNext ? "Guardando…" : "Guardar y siguiente"}</button> : null}</div>
      </nav>
    );
  }

  function commitRouteAmountDraft(clientId: string): void {
    const draft = routeAmountDraftByClient[clientId];
    if (draft === undefined) return;
    setRouteAmountDraftByClient((current) => {
      const next = { ...current };
      delete next[clientId];
      return next;
    });
    onRouteReleaseAmountChange(clientId, draft);
  }

  if (viewMode === "cartera" && rows.length === 0) {
    return (
      <div className="table-scroll ar-ledger-scroll" ref={tableScrollRef}>
        <div className="ar-empty-results" role="status">
          <strong>{emptyState?.title ?? "No hay clientes para esos filtros"}</strong>
          <span>{emptyState?.description ?? "Prueba con otro estado o limpia los filtros para volver a ver la cartera."}</span>
          <button type="button" className="button ghost small" onClick={onClearFilters}>
            {emptyState?.actionLabel ?? "Limpiar filtros"}
          </button>
        </div>
      </div>
    );
  }

  if (viewMode === "cartera" && workflowTab === "route") {
    return (
      <div className="table-scroll ar-ledger-scroll" ref={tableScrollRef}>
        {renderRowsNavigation()}
        <table className="ar-table ar-route-list-table">
          <thead>
            <tr>
              <th>Unidad</th>
              <th>Cliente</th>
              <th>Atraso</th>
              <th>Ult. pago</th>
              <th>Renta vencida</th>
              <th>Tipo</th>
              <th>Min. liberar</th>
              <th>Comentario</th>
              <th>Ruta</th>
              <th>Alarma</th>
              <th>Accion</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const statusRecord = collectionStatusByClient[row.id];
              const routeReleaseAmount = statusRecord?.routeReleaseAmount ?? statusRecord?.managementAmount;
              const routeAssignment = statusRecord?.routeAssignment ?? "";
              const routeUrgency = statusRecord?.routeUrgency ?? "normal";
              const isCustomRouteAssignment = !!routeAssignment && !ROUTE_ASSIGNMENT_OPTIONS.includes(routeAssignment);
              const isCustomRouteEditorOpen = isCustomRouteAssignment || !!customRouteEditorByClient[row.id];
              return (
                <tr key={row.id} className={routeUrgency !== "normal" ? `ar-route-urgency-row ar-route-urgency-row--${routeUrgency}` : undefined}>
                  <td><strong className="ar-unit-id">{row.unitId}</strong></td>
                  <td>
                    <span className="client-name ar-route-client-name" title={row.name}>{firstName(row.name)}</span>
                  </td>
                  <td>{row.daysLate > 0 ? `${row.daysLate} dias` : "Sin atraso"}</td>
                  <td>
                    <div className="ar-account-status-stack">
                      <span className="ar-last-payment-date">
                        {row.lastPaymentDate ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) : "Sin pagos"}
                      </span>
                    </div>
                  </td>
                  <td className="amount-debt">
                    <strong className="ar-overdue-chip-amount">{formatCurrency(row.overdueBalance)}</strong>
                    <small className="ar-overdue-chip-installments">{overdueInstallmentsText(row.overdueBalance, row.rentAmount)}</small>
                  </td>
                  <td>
                    <select
                      className="ar-route-list-type"
                      value={statusRecord?.managementType ?? "solo_cobrar"}
                      onChange={(event) => onRouteManagementTypeChange(row.id, event.target.value as FieldManagementType)}
                      disabled={isTodayCollectionClosed}
                    >
                      <option value="solo_cobrar">Solo cobrar</option>
                      <option value="cobrar_o_quitar">Cobrar o quitar</option>
                      <option value="desiste">Desiste</option>
                      <option value="quitar">Quitar</option>
                    </select>
                  </td>
                  <td>
                    <input
                      className="ar-route-list-amount"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={routeAmountDraftByClient[row.id] ?? (routeReleaseAmount ?? "")}
                      onChange={(event) => updateRouteAmountDraft(row.id, event.target.value)}
                      onBlur={() => commitRouteAmountDraft(row.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      placeholder={row.overdueBalance > 0 ? row.overdueBalance.toFixed(2) : "0.00"}
                      disabled={isTodayCollectionClosed}
                    />
                  </td>
                  <td>
                    <input
                      className="ar-route-list-comment"
                      type="text"
                      value={statusRecord?.managementComment ?? ""}
                      onChange={(event) => onRouteManagementCommentChange(row.id, event.target.value)}
                      placeholder="Comentario..."
                      maxLength={25}
                      disabled={isTodayCollectionClosed}
                    />
                  </td>
                  <td>
                    <div className="ar-route-assignment-cell">
                      {isCustomRouteEditorOpen ? (
                        <input
                          className="ar-route-list-route-custom"
                          type="text"
                          value={routeAssignment}
                          onChange={(event) => onRouteAssignmentChange(row.id, event.target.value)}
                          onBlur={(event) => {
                            const normalized = normalizeRouteAssignment(event.target.value);
                            if (event.target.value !== (normalized ?? "")) onRouteAssignmentChange(row.id, normalized ?? "");
                            if (!normalized) setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: false }));
                          }}
                          autoFocus
                          placeholder="Escribe ruta"
                          maxLength={12}
                          disabled={isTodayCollectionClosed}
                          aria-label={`Ruta manual de ${row.unitId}`}
                        />
                      ) : (
                        <select
                          className="ar-route-list-route"
                          value={routeAssignment}
                          onChange={(event) => {
                            const selected = event.target.value;
                            if (selected === "__custom") {
                              setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: true }));
                              onRouteAssignmentChange(row.id, "");
                              return;
                            }
                            setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: false }));
                            onRouteAssignmentChange(row.id, selected);
                          }}
                          disabled={isTodayCollectionClosed}
                          aria-label={`Ruta de ${row.unitId}`}
                        >
                          <option value="">Sin ruta</option>
                          {ROUTE_ASSIGNMENT_OPTIONS.map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                          <option value="__custom">Otra</option>
                        </select>
                      )}
                    </div>
                  </td>
                  <td>
                    <select
                      className={`ar-route-urgency-select ar-route-urgency-select--${routeUrgency}`}
                      value={routeUrgency}
                      onChange={(event) => onRouteUrgencyChange(row.id, event.target.value as "normal" | "urgent" | "very_urgent")}
                      disabled={isTodayCollectionClosed}
                    >
                      {ROUTE_URGENCY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button ghost small ar-route-list-remove"
                      onClick={() => onRemoveFromRoute(row.id)}
                      disabled={isTodayCollectionClosed}
                    >
                      Sacar
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="ar-route-mobile-list" aria-label="Cobro en ruta">
          {visibleRows.map((row) => {
            const statusRecord = collectionStatusByClient[row.id];
            const routeReleaseAmount = statusRecord?.routeReleaseAmount ?? statusRecord?.managementAmount;
            const routeAssignment = statusRecord?.routeAssignment ?? "";
            const routeUrgency = statusRecord?.routeUrgency ?? "normal";
            const isCustomRouteAssignment = !!routeAssignment && !ROUTE_ASSIGNMENT_OPTIONS.includes(routeAssignment);
            const isCustomRouteEditorOpen = isCustomRouteAssignment || !!customRouteEditorByClient[row.id];
            return (
              <article className={`ar-route-mobile-card ${routeUrgency !== "normal" ? `ar-route-mobile-card--${routeUrgency}` : ""}`} key={`mobile-route-${row.id}`}>
                <div className="ar-route-mobile-head">
                  <div className="ar-route-mobile-unit">
                    <strong className="ar-unit-id">{row.unitId}</strong>
                    <span title={row.name}>{firstName(row.name)}</span>
                  </div>
                  <div className="ar-route-mobile-amount">
                    <small>Renta vencida</small>
                    <strong className="ar-overdue-chip-amount">{formatCurrency(row.overdueBalance)}</strong>
                    <small className="ar-overdue-chip-installments">{overdueInstallmentsText(row.overdueBalance, row.rentAmount)}</small>
                  </div>
                </div>
                {routeUrgency !== "normal" ? (
                  <div className={`ar-route-alarm ar-route-alarm--${routeUrgency}`}>
                    {routeUrgency === "very_urgent" ? "Muy urgente" : "Urgente"}
                  </div>
                ) : null}

                <div className="ar-route-mobile-meta">
                  <span>{row.daysLate > 0 ? `${row.daysLate} dias de atraso` : "Sin atraso"}</span>
                  <span>{row.lastPaymentDate ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) : "Sin pagos"}</span>
                </div>

                <div className="ar-route-mobile-controls">
                  <label>
                    <span>Estado</span>
                    <span className="ar-cut-select ar-cut-select--pending ar-route-status-fixed">Pendiente · En ruta</span>
                  </label>
                  <label>
                    <span>Tipo</span>
                    <select
                      className="ar-route-list-type"
                      value={statusRecord?.managementType ?? "solo_cobrar"}
                      onChange={(event) => onRouteManagementTypeChange(row.id, event.target.value as FieldManagementType)}
                      disabled={isTodayCollectionClosed}
                    >
                      <option value="solo_cobrar">Solo cobrar</option>
                      <option value="cobrar_o_quitar">Cobrar o quitar</option>
                      <option value="desiste">Desiste</option>
                      <option value="quitar">Quitar</option>
                    </select>
                  </label>
                  <label>
                    <span>Min. liberar</span>
                    <input
                      className="ar-route-list-amount"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={routeAmountDraftByClient[row.id] ?? (routeReleaseAmount ?? "")}
                      onChange={(event) => updateRouteAmountDraft(row.id, event.target.value)}
                      onBlur={() => commitRouteAmountDraft(row.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      placeholder={row.overdueBalance > 0 ? row.overdueBalance.toFixed(2) : "0.00"}
                      disabled={isTodayCollectionClosed}
                    />
                  </label>
                  <label>
                    <span>Ruta</span>
                    {isCustomRouteEditorOpen ? (
                      <input
                        className="ar-route-list-route-custom"
                        type="text"
                        value={routeAssignment}
                        onChange={(event) => onRouteAssignmentChange(row.id, event.target.value)}
                        onBlur={(event) => {
                          const normalized = normalizeRouteAssignment(event.target.value);
                          if (event.target.value !== (normalized ?? "")) onRouteAssignmentChange(row.id, normalized ?? "");
                          if (!normalized) setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: false }));
                        }}
                        placeholder="Escribe ruta"
                        maxLength={12}
                        disabled={isTodayCollectionClosed}
                        aria-label={`Ruta manual de ${row.unitId}`}
                      />
                    ) : (
                      <select
                        className="ar-route-list-route"
                        value={routeAssignment}
                        onChange={(event) => {
                          const selected = event.target.value;
                          if (selected === "__custom") {
                            setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: true }));
                            onRouteAssignmentChange(row.id, "");
                            return;
                          }
                          setCustomRouteEditorByClient((current) => ({ ...current, [row.id]: false }));
                          onRouteAssignmentChange(row.id, selected);
                        }}
                        disabled={isTodayCollectionClosed}
                        aria-label={`Ruta de ${row.unitId}`}
                      >
                        <option value="">Sin ruta</option>
                        {ROUTE_ASSIGNMENT_OPTIONS.map((option) => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                        <option value="__custom">Otra</option>
                      </select>
                    )}
                  </label>
                  <label>
                    <span>Alarma</span>
                    <select
                      className={`ar-route-urgency-select ar-route-urgency-select--${routeUrgency}`}
                      value={routeUrgency}
                      onChange={(event) => onRouteUrgencyChange(row.id, event.target.value as "normal" | "urgent" | "very_urgent")}
                      disabled={isTodayCollectionClosed}
                    >
                      {ROUTE_URGENCY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="ar-route-mobile-comment">
                    <span>Comentario</span>
                    <input
                      className="ar-route-list-comment"
                      type="text"
                      value={statusRecord?.managementComment ?? ""}
                      onChange={(event) => onRouteManagementCommentChange(row.id, event.target.value)}
                      placeholder="Comentario..."
                      maxLength={25}
                      disabled={isTodayCollectionClosed}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  className="button ghost small ar-route-list-remove ar-route-mobile-remove"
                  onClick={() => onRemoveFromRoute(row.id)}
                  disabled={isTodayCollectionClosed}
                >
                  Sacar de ruta
                </button>
              </article>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="table-scroll ar-ledger-scroll" ref={tableScrollRef}>
      {viewMode === "cartera" && workflowTab !== "management" ? renderRowsNavigation() : null}
      <table className="ar-table ar-table--compact">
        <tbody>
          {viewMode === "historial" ? (
            selectedHistoryRows.length === 0 ? (
              <tr>
                <td colSpan={4} className="empty" style={{ textAlign: "center" }}>
                  No hay datos en esta gestion.
                </td>
              </tr>
            ) : selectedHistoryRows.map((item) => (
              <tr key={`${selectedHistoryDate}-${item.clientId}`}>
                <td><strong className="ar-unit-id">{item.unitId}</strong></td>
                <td className="ar-pending-cell">
                  <div className="ar-client-money-layout">
                    <div className="ar-client-money-main">
                      <span className="client-name">{formatCurrency(item.totalPending)}</span>
                      <span className="debt-meta ar-truncate-line" title={item.clientName}>{item.clientName}</span>
                    </div>
                    <div className="ar-account-status-stack">
                      <span className="ar-last-payment-date">
                        {item.lastPaymentDate ? formatDate(new Date(`${item.lastPaymentDate}T12:00:00`)) : "Sin pagos"}
                      </span>
                      <span className={stateToneClass(item.receivableState as ReceivableState)}>
                        {STATE_LABEL[item.receivableState as ReceivableState] ?? item.receivableState}
                      </span>
                    </div>
                  </div>
                </td>
                <td className="ar-support-note-cell"><span className="hint">-</span></td>
                <td className="ar-cut-cell ar-cut-cell--stacked">
                  <div className="ar-cut-stack">
                    {COLLECTION_CUT_OPTIONS.map((option) => (
                      <div key={option.key}>
                        {renderHistoryCutStack(item.cuts[option.key], option.key)}
                      </div>
                    ))}
                  </div>
                </td>
              </tr>
            ))
          ) : visibleRows.map((row) => (
            <ReceivableTableRow
              key={row.id}
              row={row}
              otherChargesRetention={otherChargesRetentionByClient?.[row.id]}
              dataOwnerUserId={dataOwnerUserId}
              historyPayments={historyPayments}
              isPaymentHistoryLoaded={isPaymentHistoryLoaded}
              statusRecord={collectionStatusByClient[row.id]}
              dailyContactCloudAttempts={dailyContactCloudAttemptsByClient[row.id]}
              dailyContactSaveStates={dailyContactSaveStatesByClient[row.id]}
              contactShiftAccess={contactShiftAccess}
              collectionRequirement={collectionRequirementByClient?.get(row.id)}
              riskSignals={riskSignalsByClient.get(row.id) ?? []}
              operationalStatus={row.operationalStatus ?? clientStatusById.get(row.id) ?? "activo"}
              tenureLabel={tenureLabelByClient.get(row.id) ?? "Sin antigüedad"}
              clientTenureProfile={clientTenureById?.get(row.id)}
              paymentToday={paymentTodayByClient?.get(row.id)}
              weeklyRentSummary={weeklyRentByClient?.get(row.id)}
              paymentsTodayReady={paymentsTodayReady}
              todayDateKey={todayDateKey}
              now={now}
              isTodayCollectionClosed={isTodayCollectionClosed}
              workflowTab={workflowTab}
              collectionCutItems={collectionCutItemsByClient.get(row.id) ?? {}}
              visibleCutKey={visibleCollectionCut}
              whatsAppMessage={buildWhatsAppReceivableMessage(row)}
              whatsAppGroupRows={getWhatsAppGroupRows(row)}
              statementGroupRows={getStatementGroupRows(row)}
              onSelectDetail={stableOnSelectDetail}
              onEditUnitStatus={onEditUnitStatus ? stableOnEditUnitStatus : undefined}
              onCollectionCutStatusChange={stableOnCollectionCutStatusChange}
              onCollectionCutCommentChange={stableOnCollectionCutCommentChange}
              onRouteTagChange={stableOnRouteTagChange}
              onRouteManagementTypeChange={stableOnRouteManagementTypeChange}
              onRouteManagementCommentChange={stableOnRouteManagementCommentChange}
              onRouteAssignmentChange={stableOnRouteAssignmentChange}
              onRouteUrgencyChange={stableOnRouteUrgencyChange}
              onRouteReleaseAmountChange={stableOnRouteReleaseAmountChange}
              onWhatsAppMessageSent={stableOnWhatsAppMessageSent}
              onSupportNoteChange={stableOnSupportNoteChange}
              onContactTimeChange={stableOnContactTimeChange}
              onPersistPendingChanges={stableOnPersistPendingChanges}
              onDailyContactAttemptChange={stableOnDailyContactAttemptChange}
              onOperationalReviewChange={stableOnOperationalReviewChange}
              onOpenRoutePreparation={stableOnOpenRoutePreparation}
              onOpenRoute={stableOnOpenRoute}
              onNextUnit={!attention?.blocked && currentRowIndex < rows.length - 1 ? stableOnNextUnit : undefined}
              unitNavigation={unitNavigation}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
});
