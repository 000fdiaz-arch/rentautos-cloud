import { flushMirrorStorage, readStorageValue, writeStorageValue } from "./storage/mirrorStorage";
import { registerCloudRouteBankNotice as registerV2RouteBankNotice, loadCloudActiveRouteItem as loadV2ActiveRouteItem } from "./cloud/operationsCloudDataV2";

import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  loadClients,
  loadPayments,
  nextReceiptNumber,
  saveClients,
  savePayments,
  loadBankRules,
  loadLateFeeSettings,
  loadOtherChargesRetentionByClient,
  saveBankRules,
  saveLateFeeSettings,
  saveOtherChargesRetentionByClient,
  savePendingBankItems,
  savePendingCardItems,
  loadPendingBankItemsFromIndexedDb,
  loadPendingBankItems,
  loadManualBankAssignmentAudit,
  loadManualBankAssignmentAuditFromIndexedDb,
  saveManualBankAssignmentAudit,
  saveLateFeeLedger,
} from "./storage";
import {
  deleteCloudPaymentsAtomic,
  loadCloudChargeRunsWithDetails,
  loadCloudClient,
  loadCloudClients,
  loadCloudLeadEvaluations,
  loadCloudManualAssignmentAudit,
  loadCloudOtherChargesRetention,
  loadCloudPayments,
  loadCloudActiveRouteItems,
  loadCloudActiveRouteItem,
  loadCollisionCases,
  loadControlUnits,
  loadInsuranceClaims,
  loadInsuranceBankPayments,
  loadPendingIncidents,
  registerCloudPaymentDeltas,
  registerCloudPaymentGroupsWithReceipts,
  registerCloudPaymentWithReceipt,
  registerCloudRouteBankNotice,
  saveCloudBankRules,
  saveCloudChargeRuns,
  saveControlUnit,
  saveCloudLateFeeSettings,
  saveCloudOtherChargesRetention,
  syncCloudClientsDelta,
  type ActiveRouteItem
} from "./cloudData";
import { flushCloudMirror } from "./cloudMirror";
import { isSupabaseOnlyMode } from "./persistenceMode";
import { analyzeBackupFileContent, type BackupImportReport } from "./backupImport";
import type { BackupExtraData } from "./autobackup";
import { canEditScreen, canViewScreen, type AppPermissions } from "./auth/permissions";
import type { BankRule, Client, CollectionDelta, CollectionTeam, LateFeeSettings, LeadEvaluation, OtherChargesRetentionByClient, Payment } from "./types";
import { buildCloudErrorMessage, parseLocalJson } from "./app/appShellRules";
import AppNavigation, { type AppPage } from "./app/AppNavigation";
import { appPageFromPathname, appPagePath, isCanonicalAppPagePath } from "./app/appRoutes";
import { appPageLoaders } from "./app/pageLoaders";
import { useBackupManager } from "./app/useBackupManager";
import { useCoreCloudSync } from "./app/useCoreCloudSync";
import { usePaymentAuditHydration } from "./app/usePaymentAuditHydration";
import { useControlUnitsRows } from "./pages/controlUnits/useControlUnitsRows";
import { useLeadCloudData } from "./app/useLeadCloudData";
import { usePendingLeadReviewCount } from "./app/usePendingLeadReviewCount";
import { useIncidentAgendaRecords } from "./pages/incidents/useIncidentAgenda";
import { useOtherChargesRetentionCheckpoints } from "./app/useOtherChargesRetentionCheckpoints";
import { getBusinessDateKey, withResolvedInstallmentIssuance } from "./billing";
import { supabase } from "./lib/supabase";
import { getRouteMenuAlertCounts } from "./routeReviewRules";
import { confirmRouteBankReport, loadRoutePaymentReports, type RouteBankConfirmationResult, type RoutePaymentReport } from "./cloud/routeReportCloudData";
import { stableEqual } from "./stableSerialize";
import { routeFilterForOperatorEmail } from "./routeOperatorScope";
import { buildManualPaymentTransaction } from "./pages/payments/manualPaymentWorkflow";
import { getPendingCashChangeError } from "./cashTeamRules";
import { collectionTeamForDelta } from "./cashTeamRules";
import { routeDeltaFromName } from "./routeDeltaTracking";
import type { RoutePaymentInput } from "./pages/OutsideRouteCashDialog";
import { loadNotifiedPayments, saveNotifiedPayments } from "./pages/payments/paymentStorage";
import { cacheLocalClientPortalCloudData, isLocalClientPortalMode } from "./cloud/localClientPortal";
import "./styles.css";

const ClientsPage = lazy(appPageLoaders.clients);
const LeadsPage = lazy(appPageLoaders.leads);
const PaymentsPage = lazy(appPageLoaders.payments);
const ReceivablesV2Page = lazy(appPageLoaders.receivables_v2);
const ReceivablesV21Page = lazy(appPageLoaders.receivables_v21);
const ReceivablesPage = lazy(appPageLoaders.receivables);
const RouteSearchPage = lazy(appPageLoaders.route_search);
const IncidentsControlPage = lazy(appPageLoaders.incidents);
const SettingsPage = lazy(appPageLoaders.settings);
const loadControlUnitsPage = appPageLoaders.control_units;
const ControlUnitsPage = lazy(loadControlUnitsPage);

const FLEET_UNIT_RESTORE_FIELDS = [
  "company",
  "brand_model",
  "engine_serial",
  "chassis_serial",
  "plate",
  "cupo",
  "observation",
  "is_exception",
  "exception_note",
  "operational_status",
  "year",
  "color",
  "transmission",
  "mileage"
] as const;

const PAYMENT_MIRROR_KEYS = [
  "cobrapp.module2.pending_bank.v1",
  "cobrapp.module2.pending_card.v1",
  "cobrapp.module2.manual_assignment_audit.v1",
  "cobrapp.module2.late_fee_ledger.v1",
  "cobrapp.module2.notified.v1",
  "cobrapp.module2.cash_closings.v1",
  "cobrapp.module2.cash_closing_audit.v1",
  "cobrapp.module2.charge_runs.v1",
  "cobrapp.payments.seq.v1",
  "cobrapp.clients.daily_collection.v1",
  "cobrapp.clients.daily_collection_am_seals.v1",
  "cobrapp.clients.daily_collection_pm_seals.v1",
  "cobrapp.clients.daily_collection_close_seals.v1",
  "cobrapp.clients.daily_collection_promises.v1",
  "cobrapp.clients.daily_collection_street_actions.v1"
] as const;

const RECEIVABLES_MIRROR_KEYS = [
  "cobrapp.module3.collection_closures.v1"
] as const;

const SETTINGS_MIRROR_KEYS = [
  "cobrapp.settings.bank_rules.v1",
  "cobrapp.settings.late_fee_settings.v1",
  "cobrapp.settings.other_charges_retention.v1"
] as const;

type AppShellProps = {
  userId?: string;
  isAdmin?: boolean;
  canReportRoutePayments?: boolean;
  canDeclareRoutePayments?: boolean;
  canRemoveRouteItems?: boolean;
  userEmail?: string;
  dataOwnerUserId?: string | null;
  effectiveOwnerUserId?: string;
  permissions: AppPermissions;
  canWriteOperationalData?: boolean;
  canManageSettings?: boolean;
  canManageUsers?: boolean;
  isReadOnlyExperience?: boolean;
  onSignOut?: () => void;
};

function getFirstVisiblePage(visibility: {
  canViewLeads: boolean;
  canViewClients: boolean;
  canViewPayments: boolean;
  canViewReceivables: boolean;
  canViewRouteSearch: boolean;
  canViewIncidents: boolean;
  canViewControlUnits: boolean;
  canViewSettingsPage: boolean;
}): AppPage {
  if (visibility.canViewClients) return "clients";
  if (visibility.canViewPayments) return "payments";
  if (visibility.canViewReceivables) return "receivables";
  if (visibility.canViewRouteSearch) return "route_search";
  if (visibility.canViewIncidents) return "incidents";
  if (visibility.canViewLeads) return "leads";
  if (visibility.canViewControlUnits) return "control_units";
  if (visibility.canViewSettingsPage) return "settings";
  return "control_units";
}

export default function AppShell({
  userId,
  isAdmin = false,
  canReportRoutePayments = false,
  canDeclareRoutePayments = false,
  canRemoveRouteItems = false,
  userEmail,
  dataOwnerUserId,
  effectiveOwnerUserId,
  permissions,
  canWriteOperationalData = false,
  canManageSettings = false,
  canManageUsers = false,
  isReadOnlyExperience = true,
  onSignOut
}: AppShellProps) {
  const canViewLeads = canViewScreen(permissions, "leads");
  const canEditLeads = canEditScreen(permissions, "leads");
  const canViewClients = canViewScreen(permissions, "clients");
  const canEditClients = canEditScreen(permissions, "clients");
  const canViewPayments = canViewScreen(permissions, "payments");
  const canEditPayments = canEditScreen(permissions, "payments");
  const canViewReceivables = canViewScreen(permissions, "receivables");
  const canEditReceivables = canEditScreen(permissions, "receivables");
  const canViewRouteSearch = canViewScreen(permissions, "route_search");
  const canEditRouteSearch = canEditScreen(permissions, "route_search");
  const canViewIncidents = canViewScreen(permissions, "incidents");
  const canEditIncidents = canEditScreen(permissions, "incidents");
  const canViewControlUnits = canViewScreen(permissions, "control_units");
  const canEditControlUnits = canEditScreen(permissions, "control_units");
  const canViewSettings = canViewScreen(permissions, "settings");
  const canEditSettings = canEditScreen(permissions, "settings") && canManageSettings;
  const canViewSettingsPage = canViewSettings || canManageUsers;
  const isReadOnlyReceivables = isReadOnlyExperience || !canEditReceivables;
  const shouldSyncCoreData = canViewClients || canViewPayments || canViewReceivables || canViewRouteSearch || canViewIncidents || canViewSettingsPage;
  const pageVisibility = {
    leads: canViewLeads,
    clients: canViewClients,
    payments: canViewPayments,
    receivables: canViewReceivables,
    receivables_v2: canViewReceivables,
    receivables_v21: canViewReceivables,
    route_search: canViewRouteSearch,
    incidents: canViewIncidents,
    control_units: canViewControlUnits,
    settings: canViewSettingsPage
  } satisfies Record<AppPage, boolean>;
  const receivablesModalClosePage: AppPage = canViewClients
    ? "clients"
    : canViewPayments
      ? "payments"
      : canViewRouteSearch
        ? "route_search"
        : canViewLeads
          ? "leads"
          : canViewControlUnits
            ? "control_units"
            : canViewIncidents
              ? "incidents"
              : canViewSettingsPage
                ? "settings"
                : "receivables";
  const cloudMirrorHydrationKeys = useMemo(() => {
    const keys = new Set<string>();
    if (canViewPayments) {
      PAYMENT_MIRROR_KEYS.forEach((key) => keys.add(key));
      SETTINGS_MIRROR_KEYS.forEach((key) => keys.add(key));
    }
    if (canViewRouteSearch) keys.add("cobrapp.module2.notified.v1");
    if (canViewReceivables) RECEIVABLES_MIRROR_KEYS.forEach((key) => keys.add(key));
    if (canViewClients || canViewControlUnits) keys.add("cobrapp.settings.bank_rules.v1");
    if (canViewSettingsPage) SETTINGS_MIRROR_KEYS.forEach((key) => keys.add(key));
    return [...keys];
  }, [canViewClients, canViewControlUnits, canViewPayments, canViewReceivables, canViewRouteSearch, canViewSettingsPage]);
  // Shared dataset mode: when a data owner is configured, all roles work on that same owner dataset.
  const cloudDataUserId = effectiveOwnerUserId ?? dataOwnerUserId ?? userId;
  const operatorRouteFilter = routeFilterForOperatorEmail(userEmail);
  const [page, setPage] = useState<AppPage>(() => {
    const requestedPage = appPageFromPathname(window.location.pathname);
    if (requestedPage && pageVisibility[requestedPage]) return requestedPage;
    return getFirstVisiblePage({
      canViewLeads,
      canViewClients,
      canViewPayments,
      canViewReceivables,
      canViewRouteSearch,
      canViewIncidents,
      canViewControlUnits,
      canViewSettingsPage
    });
  });
  // Load the visible fleet alongside core hydration. The hook owns its realtime
  // subscription immediately; rendering still waits for the core data gate.
  const fleetData = useControlUnitsRows(cloudDataUserId, canViewControlUnits && page === "control_units");
  useEffect(() => {
    if (canViewControlUnits && page === "control_units") void loadControlUnitsPage().catch(() => {});
  }, [canViewControlUnits, page]);
  const [clients, setClients] = useState<Client[]>(() => (isSupabaseOnlyMode ? [] : loadClients()));
  const applyVerifiedReceivableClient = useCallback((fresh: Client) => {
    setClients(current => {
      const existing = current.find(client => client.id === fresh.id);
      if (existing && JSON.stringify(existing) === JSON.stringify(fresh)) return current;
      return existing ? current.map(client => client.id === fresh.id ? fresh : client) : current;
    });
  }, []);

  const [payments, setPayments] = useState<Payment[]>(() => (isSupabaseOnlyMode ? [] : loadPayments()));
  const [bankRules, setBankRules] = useState<BankRule[]>(() => loadBankRules());
  const [lateFeeSettings, setLateFeeSettings] = useState<LateFeeSettings>(() => loadLateFeeSettings());
  const [otherChargesRetentionByClient, setOtherChargesRetentionByClient] = useState<OtherChargesRetentionByClient>(() => loadOtherChargesRetentionByClient());
  const {
    checkpoints: otherChargesRetentionCheckpointsByClient,
    ready: otherChargesRetentionCheckpointsReady,
    error: otherChargesRetentionCheckpointsError
  } = useOtherChargesRetentionCheckpoints(cloudDataUserId);
  const leads = useLeadCloudData(cloudDataUserId, canViewLeads, page === "leads");
  const leadEvaluations = leads.evaluations;
  const [fullPaymentHistoryLoaded, setFullPaymentHistoryLoaded] = useState<boolean>(false);
  const [cashPaymentPrefill, setCashPaymentPrefill] = useState<{
    dateApplied: string;
    clientId: string;
    reference: string;
    amountReceived: string;
    token: number;
  } | null>(null);
  const [signOutSyncError, setSignOutSyncError] = useState("");
  const [incidentAlertCount, setIncidentAlertCount] = useState(0);
  const [routeManagementItems, setRouteManagementItems] = useState<ActiveRouteItem[]>([]);
  const [routeReviewReports, setRouteReviewReports] = useState<RoutePaymentReport[]>([]);
  const routeMenuAlertCount = useMemo(
    () => getRouteMenuAlertCounts(routeManagementItems, payments, getBusinessDateKey(), routeReviewReports).total,
    [payments, routeManagementItems, routeReviewReports]
  );

  const {
    cloudReady,
    cloudBootTimedOut,
    syncStatus,
    syncErrorMessage,
    lastSyncAt,
    setSyncStatus,
    setSyncErrorMessage,
    setLastSyncAt,
    flushPendingCoreSync,
    syncCoreDeltaOrQueue,
    refreshPaymentsFromSource
  } = useCoreCloudSync({
    enabled: shouldSyncCoreData,
    userId,
    ownerUserId: cloudDataUserId,
    isReadOnly: isReadOnlyReceivables,
    cloudMirrorHydrationKeys,
    clients,
    payments,
    setClients,
    setPayments,
    fullPaymentHistoryLoaded,
    setFullPaymentHistoryLoaded,
    onSettingsReload: reloadSettingsFromLocalCache
  });
  const paymentAudit = usePaymentAuditHydration(cloudDataUserId, canViewPayments && cloudReady);
  const pendingLeadReviewCount = usePendingLeadReviewCount(cloudDataUserId, canViewLeads && cloudReady);
  const incidentAgendaNotices = useIncidentAgendaRecords(cloudDataUserId, canViewIncidents && cloudReady);


  useEffect(() => {
    if (!cloudReady || !cloudDataUserId || !canViewIncidents) {
      setIncidentAlertCount(0);
      return;
    }
    let cancelled = false;
    const refreshIncidentAlerts = () => {
      if (cancelled) return;
      Promise.all([
        loadCollisionCases(cloudDataUserId),
        loadInsuranceClaims(cloudDataUserId),
        loadPendingIncidents(cloudDataUserId),
        loadInsuranceBankPayments(cloudDataUserId),
        import("./pages/UnifiedIncidentsFollowUp")
      ]).then(([collisions, claims, pendingDestinations, insurancePayments, incidentRules]) => {
        if (!cancelled) {
          const pendingInsurancePayments = insurancePayments.filter((payment) => payment.status === "pending").length;
          setIncidentAlertCount(incidentRules.countIncidentAlerts(collisions, claims, true, pendingDestinations) + pendingInsurancePayments);
        }
      }).catch((error) => {
        console.error("No se pudo cargar el contador de alertas de siniestros.", error);
      });
    };
    refreshIncidentAlerts();
    window.addEventListener("cobrapp:insurance-bank-updated", refreshIncidentAlerts);
    return () => {
      cancelled = true;
      window.removeEventListener("cobrapp:insurance-bank-updated", refreshIncidentAlerts);
    };
  }, [canViewIncidents, cloudDataUserId, cloudReady]);

  useEffect(() => {
    if (!isLocalClientPortalMode() || clients.length === 0) return;
    const timeoutId = window.setTimeout(() => {
      void cacheLocalClientPortalCloudData(clients, payments).catch((error) => {
        console.warn("No se pudo actualizar la copia local del portal de clientes.", error);
      });
    }, 250);
    return () => window.clearTimeout(timeoutId);
  }, [clients, payments]);

  const {
    backupSupported,
    backupConfigured,
    backupStatus,
    backupRunning,
    hasPendingChanges,
    lastBackupAt,
    setBackupStatus,
    setHasPendingChanges,
    runBackup,
    configureFolder: handleConfigureBackupFolder,
    disconnectFolder: handleDisconnectBackupFolder
  } = useBackupManager({ clients, payments, buildExtraData: buildBackupExtraData, buildBackupData });

  const navigateToPage = useCallback((nextPage: AppPage, replace = false): void => {
    if (!pageVisibility[nextPage]) return;
    setPage(nextPage);
    const nextPath = appPagePath(nextPage);
    if (window.location.pathname === nextPath) return;
    window.history[replace ? "replaceState" : "pushState"]({ page: nextPage }, "", nextPath);
  }, [canViewClients, canViewControlUnits, canViewIncidents, canViewLeads, canViewPayments, canViewReceivables, canViewRouteSearch, canViewSettingsPage]);

  useEffect(() => {
    if (!pageVisibility[page]) {
      navigateToPage(getFirstVisiblePage({
        canViewLeads,
        canViewClients,
        canViewPayments,
        canViewReceivables,
        canViewRouteSearch,
        canViewIncidents,
        canViewControlUnits,
        canViewSettingsPage
      }), true);
      return;
    }
    if (!isCanonicalAppPagePath(window.location.pathname, page)) {
      window.history.replaceState({ page }, "", appPagePath(page));
    }
  }, [canViewClients, canViewControlUnits, canViewIncidents, canViewLeads, canViewPayments, canViewReceivables, canViewRouteSearch, canViewSettingsPage, navigateToPage, page]);

  useEffect(() => {
    function handleHistoryNavigation(): void {
      const requestedPage = appPageFromPathname(window.location.pathname);
      if (requestedPage && pageVisibility[requestedPage]) {
        setPage(requestedPage);
        if (!isCanonicalAppPagePath(window.location.pathname, requestedPage)) {
          window.history.replaceState({ page: requestedPage }, "", appPagePath(requestedPage));
        }
        return;
      }
      const fallbackPage = getFirstVisiblePage({
        canViewLeads,
        canViewClients,
        canViewPayments,
        canViewReceivables,
        canViewRouteSearch,
        canViewIncidents,
        canViewControlUnits,
        canViewSettingsPage
      });
      setPage(fallbackPage);
      window.history.replaceState({ page: fallbackPage }, "", appPagePath(fallbackPage));
    }

    window.addEventListener("popstate", handleHistoryNavigation);
    return () => window.removeEventListener("popstate", handleHistoryNavigation);
  }, [canViewClients, canViewControlUnits, canViewIncidents, canViewLeads, canViewPayments, canViewReceivables, canViewRouteSearch, canViewSettingsPage]);

  useEffect(() => {
    let cancelled = false;
    if (!cloudReady || !canViewRouteSearch || !cloudDataUserId) {
      setRouteManagementItems([]);
      setRouteReviewReports([]);
      return () => {
        cancelled = true;
      };
    }

    const reloadRouteReviewItems = async (): Promise<void> => {
      try {
        const [items, reviewReports] = await Promise.all([
          loadCloudActiveRouteItems(cloudDataUserId),
          loadRoutePaymentReports(cloudDataUserId, { reviewRelevantOnly: true })
        ]);
        if (!cancelled) { setRouteManagementItems(items); setRouteReviewReports(reviewReports); }
      } catch (error) {
        console.warn("No se pudo actualizar la notificacion de Ruta en calle.", error);
      }
    };

    void reloadRouteReviewItems();
    if (!supabase) return () => {
      cancelled = true;
    };

    const client = supabase;
    const channel = client
      .channel(`route-review-nav-${cloudDataUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "route_payment_reports", filter: `user_id=eq.${cloudDataUserId}` }, () => {
        void reloadRouteReviewItems();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "active_route_items_cloud", filter: `user_id=eq.${cloudDataUserId}` }, () => {
        void reloadRouteReviewItems();
      })
      .subscribe();

    return () => {
      cancelled = true;
      void client.removeChannel(channel);
    };
  }, [canViewRouteSearch, cloudDataUserId, cloudReady]);

  // Core bootstrap already hydrates the complete settings snapshot and calls
  // reloadSettingsFromLocalCache before cloudReady. Reading/saving it again here
  // would duplicate requests and echo server values back through the mirror.

  function handleStartCashClientPayment(payload: {
    dateApplied: string;
    clientId: string;
    reference: string;
    amountReceived: string;
  }): void {
    setCashPaymentPrefill({ ...payload, token: Date.now() });
    navigateToPage("payments");
  }

  async function buildBackupExtraData(): Promise<BackupExtraData> {
    let fleetUnits: unknown[] = [];
    let cloudChargeRuns: unknown[] | null = null;
    const indexedPendingBankItems = await loadPendingBankItemsFromIndexedDb();
    const indexedManualAssignmentAudit = cloudDataUserId && isSupabaseOnlyMode
      ? await loadCloudManualAssignmentAudit(cloudDataUserId)
      : await loadManualBankAssignmentAuditFromIndexedDb();
    if (cloudDataUserId) {
      try {
        fleetUnits = await loadControlUnits(cloudDataUserId);
      } catch (error) {
        console.error("No se pudieron incluir autos en el respaldo.", error);
      }
      if (isSupabaseOnlyMode) {
        try {
          cloudChargeRuns = await loadCloudChargeRunsWithDetails(cloudDataUserId);
        } catch (error) {
          console.error("No se pudieron incluir corridas de cierre en el respaldo.", error);
        }
      }
    }
    return {
      seq: Number(readStorageValue("cobrapp.payments.seq.v1") ?? "0") || 0,
      pendingBankItems: indexedPendingBankItems.length > 0 ? indexedPendingBankItems : loadPendingBankItems(),
      pendingCardItems: parseLocalJson("cobrapp.module2.pending_card.v1", []) as unknown[],
      bankRules: parseLocalJson("cobrapp.settings.bank_rules.v1", []) as unknown[],
      manualAssignmentAudit: cloudDataUserId && isSupabaseOnlyMode
        ? indexedManualAssignmentAudit
        : indexedManualAssignmentAudit.length > 0 ? indexedManualAssignmentAudit : loadManualBankAssignmentAudit(),
      lateFeeSettings: parseLocalJson("cobrapp.settings.late_fee_settings.v1", {}) as Record<string, unknown>,
      lateFeeLedger: parseLocalJson("cobrapp.module2.late_fee_ledger.v1", []) as unknown[],
      otherChargesRetentionByClient: parseLocalJson("cobrapp.settings.other_charges_retention.v1", {}) as Record<string, unknown>,
      notifiedPayments: parseLocalJson("cobrapp.module2.notified.v1", []) as unknown[],
      cashClosings: parseLocalJson("cobrapp.module2.cash_closings.v1", []) as unknown[],
      cashClosingAudit: parseLocalJson("cobrapp.module2.cash_closing_audit.v1", []) as unknown[],
      chargeRuns: cloudChargeRuns ?? parseLocalJson("cobrapp.module2.charge_runs.v1", []) as unknown[],
      streetManagement: parseLocalJson("cobrapp.module3.street_management.v1", {}) as Record<string, unknown>,
      leadEvaluations: cloudDataUserId
        ? await loadCloudLeadEvaluations(cloudDataUserId).catch((error) => {
            console.error("No se pudieron incluir Leads completos en el respaldo.", error);
            return leadEvaluations;
          })
        : leadEvaluations,
      fleetUnits,
      statusFilter: String(readStorageValue("cobrapp.clients.status_filter.v1") ?? "active")
    };
  }

  async function buildBackupData(): Promise<{ clients: Client[]; payments: Payment[]; extraData: BackupExtraData }> {
    if (!cloudDataUserId || !isSupabaseOnlyMode) {
      return { clients, payments, extraData: await buildBackupExtraData() };
    }
    const [backupClients, backupPayments, extraData] = await Promise.all([
      loadCloudClients(cloudDataUserId),
      loadCloudPayments(cloudDataUserId),
      buildBackupExtraData()
    ]);
    return { clients: backupClients, payments: backupPayments, extraData };
  }

  async function persistClients(next: Client[]): Promise<void> {
    if (!canEditClients && !canEditPayments && !canEditSettings && !canEditReceivables && !canEditIncidents) return;
    if (userId && !cloudReady) return;
    const previousClients = clients;
    const previousPayments = payments;
    const normalizedNextClients = next.map(withResolvedInstallmentIssuance);
    setClients(normalizedNextClients);
    try {
      if (cloudDataUserId) {
        await syncCoreDeltaOrQueue(previousClients, normalizedNextClients, previousPayments, previousPayments);
      }
      if (!isSupabaseOnlyMode) saveClients(normalizedNextClients);
      setHasPendingChanges(true);
    } catch (error) {
      setClients(previousClients);
      throw error;
    }
  }

  async function refreshClientsFromCloud(): Promise<void> {
    if (!cloudDataUserId) return;
    const cloudClients = await loadCloudClients(cloudDataUserId);
    setClients(cloudClients);
  }

  async function persistPayments(next: Payment[]): Promise<void> {
    if (!canEditPayments) return;
    if (userId && !cloudReady) return;
    const teamError = getPendingCashChangeError(payments, next);
    if (teamError) { setSyncStatus("error"); setSyncErrorMessage(teamError); return; }
    const previousClients = clients;
    const previousPayments = payments;
    setPayments(next);
    try {
      if (cloudDataUserId) {
        await syncCoreDeltaOrQueue(previousClients, previousClients, previousPayments, next);
      }
      if (!isSupabaseOnlyMode) savePayments(next);
      setHasPendingChanges(true);
    } catch (error) {
      setPayments(previousPayments);
      throw error;
    }
  }


  async function persistClientsAndPayments(
    nextClients: Client[],
    nextPayments: Payment[],
    source: "payments" | "route" = "payments"
  ): Promise<boolean> {
    if (source === "route" ? !canReportRoutePayments : !canEditPayments) return false;
    const teamError = getPendingCashChangeError(payments, nextPayments);
    if (teamError) throw new Error(teamError);
    const previousClients = clients;
    const previousPayments = payments;
    const normalizedNextClients = nextClients.map(withResolvedInstallmentIssuance);
    const previousPaymentIds = new Set(previousPayments.map((payment) => payment.id));
    const newPayments = nextPayments.filter((payment) => !previousPaymentIds.has(payment.id));
    const hasNewPayments = newPayments.length > 0;
    const nextPaymentsById = new Map(nextPayments.map((payment) => [payment.id, payment]));
    const isAppendOnlyPaymentChange =
      hasNewPayments &&
      previousPayments.every((previousPayment) => {
        const nextPayment = nextPaymentsById.get(previousPayment.id);
        return Boolean(nextPayment) && stableEqual(previousPayment, nextPayment);
      });

    if (cloudDataUserId) {
      setSyncStatus("syncing");
      let persistedClients = normalizedNextClients;
      let persistedPayments = nextPayments;
      try {
        const singlePaymentNeedingReceipt = newPayments.length === 1 && !newPayments[0].receiptNumber.trim()
          ? newPayments[0]
          : null;
        const paymentBatchNeedingReceipts = newPayments.length > 1 &&
          newPayments.every((payment) => !payment.receiptNumber.trim());
        if (isAppendOnlyPaymentChange && singlePaymentNeedingReceipt) {
          const nextClient = normalizedNextClients.find((client) => client.id === singlePaymentNeedingReceipt.clientId);
          if (!nextClient) throw new Error("No se encontro el cliente del pago pendiente.");
          const saved = await registerCloudPaymentWithReceipt(cloudDataUserId, nextClient, singlePaymentNeedingReceipt);
          Object.assign(singlePaymentNeedingReceipt, saved.payment);
          persistedClients = normalizedNextClients.map((client) => client.id === saved.client.id ? saved.client : client);
          persistedPayments = nextPayments.map((payment) => payment.id === saved.payment.id ? saved.payment : payment);
        } else if (isAppendOnlyPaymentChange && paymentBatchNeedingReceipts) {
          const saved = await registerCloudPaymentGroupsWithReceipts(
            cloudDataUserId,
            previousClients,
            normalizedNextClients,
            previousPayments,
            nextPayments
          );
          const savedClientsById = new Map(saved.clients.map((client) => [client.id, client]));
          const savedPaymentsById = new Map(saved.payments.map((payment) => [payment.id, payment]));
          for (const payment of newPayments) {
            const savedPayment = savedPaymentsById.get(payment.id);
            if (savedPayment) Object.assign(payment, savedPayment);
          }
          persistedClients = normalizedNextClients.map((client) => savedClientsById.get(client.id) ?? client);
          persistedPayments = nextPayments.map((payment) => savedPaymentsById.get(payment.id) ?? payment);
        } else if (isAppendOnlyPaymentChange) {
          await registerCloudPaymentDeltas(cloudDataUserId, previousClients, normalizedNextClients, previousPayments, nextPayments);
        } else {
          await syncCoreDeltaOrQueue(previousClients, normalizedNextClients, previousPayments, nextPayments);
        }
      } catch (error) {
        console.error("No se pudo guardar clientes/pagos en Supabase.", error);
        setClients(previousClients);
        setPayments(previousPayments);
        throw error;
      }
      setClients(persistedClients);
      setPayments(persistedPayments);
      if (!isSupabaseOnlyMode) {
        saveClients(persistedClients);
        savePayments(persistedPayments);
      }
      setHasPendingChanges(true);
      return true;
    }

    setClients(normalizedNextClients);
    setPayments(nextPayments);
    if (cloudDataUserId) {
      const syncTask = isAppendOnlyPaymentChange
        ? registerCloudPaymentDeltas(cloudDataUserId, previousClients, normalizedNextClients, previousPayments, nextPayments)
        : syncCoreDeltaOrQueue(previousClients, normalizedNextClients, previousPayments, nextPayments);
      void syncTask.catch((error) => {
        console.error("No se pudo guardar clientes/pagos en Supabase.", error);
      });
    }
    if (!isSupabaseOnlyMode) {
      saveClients(normalizedNextClients);
      savePayments(nextPayments);
    }
    setHasPendingChanges(true);
    return true;
  }

  async function registerRoutePayment(input: RoutePaymentInput, managementVersion: "legacy" | "v2" = "legacy"): Promise<{ kind: "cash" | "bank"; receiptNumber?: string; payment?: Payment }> {
    if (!canReportRoutePayments) {
      throw new Error("No tienes permiso para registrar pagos desde Ruta en calle.");
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount > 9999999999.99
      || Math.abs(input.amount * 100 - Math.round(input.amount * 100)) >= 0.00001) {
      throw new Error("Indica un monto mayor a cero, con hasta dos decimales.");
    }
    if (input.outsideRoute) {
      if (!canDeclareRoutePayments) throw new Error("Las declaraciones de dinero son exclusivas de los buscadores.");
      const actorDelta = routeDeltaFromName(userEmail);
      if (input.method !== "cash" || input.reportId || !input.delta
        || (actorDelta && actorDelta !== input.delta) || collectionTeamForDelta(input.delta) !== input.team) {
        throw new Error("Comprueba el Delta y el equipo que recibió el efectivo.");
      }
      if (cloudDataUserId) {
        const active = await (managementVersion === "v2" ? loadV2ActiveRouteItem : loadCloudActiveRouteItem)(cloudDataUserId, input.clientId);
        if (active && !active.removedAt) throw new Error("La unidad ya está en ruta. Abre su tarjeta para registrar el cobro.");
      }
    }
    if (!otherChargesRetentionCheckpointsReady) {
      throw new Error(otherChargesRetentionCheckpointsError || "Espera mientras se comprueba el ultimo descuento de Otros cargos.");
    }
    const localClient = clients.find((candidate) => candidate.id === input.clientId);
    const [client, routeRetentionByClient] = cloudDataUserId
      ? await Promise.all([
          loadCloudClient(cloudDataUserId, input.clientId),
          input.method === "cash"
            ? loadCloudOtherChargesRetention(cloudDataUserId).then((settings) => settings ?? {})
            : Promise.resolve(otherChargesRetentionByClient)
        ])
      : [localClient, otherChargesRetentionByClient];
    if (!client) throw new Error("No se encontro el cliente de esta ruta.");
    if (input.outsideRoute && (client.status !== "activo" || client.archivedAt)) {
      throw new Error("El cliente ya no está activo. Actualiza antes de cobrar.");
    }
    const paymentClients = localClient
      ? clients.map((candidate) => candidate.id === client.id ? client : candidate)
      : [...clients, client];

    if (input.method === "bank") {
      const currentNotices = loadNotifiedPayments();
      const notice = {
        id: crypto.randomUUID(),
        clientId: client.id,
        amount: input.amount,
        createdAt: new Date().toISOString(),
        paymentMethod: "bank",
        collectionTeam: input.team,
        source: "route"
      } as const;
      if (cloudDataUserId) {
        await (managementVersion === "v2" ? registerV2RouteBankNotice : registerCloudRouteBankNotice)(cloudDataUserId, notice);
      } else {
        if (managementVersion === "v2") throw new Error("Conecta la cuenta para registrar pagos de Cuentas por cobrar 2.0.");
        saveNotifiedPayments([...currentNotices, notice]);
      }
      setHasPendingChanges(true);
      return { kind: "bank" };
    }

    if (!input.delta) {
      throw new Error("No se pudo identificar qué Delta recibió el efectivo.");
    }

    const operationalDateKey = getBusinessDateKey();
    const receiptNumber = cloudDataUserId ? "" : nextReceiptNumber();
    const transaction = buildManualPaymentTransaction({
      clients: paymentClients,
      payments,
      selectedClient: client,
      form: {
        clientId: client.id,
        dateApplied: operationalDateKey,
        paymentMethod: "Efectivo",
        cashDeliveryStatus: "pending",
        collectionTeam: input.team,
        collectionDelta: input.delta,
        reference: "",
        amountReceived: String(input.amount)
      },
      manualOtherChargesInput: {},
      retentionByClient: routeRetentionByClient,
      retentionCheckpoint: otherChargesRetentionCheckpointsByClient[client.id],
      lateFeeSettings,
      operationalDateKey,
      overrideForcedOtherCharges: false,
      receiptNumber,
      currentActor: userEmail || userId || "Usuario"
    });
    transaction.payment.collectionTeam = input.team;
    if (input.reportId) {
      if (managementVersion === "v2") transaction.payment.cxcV2RouteReportId = input.reportId;
      else transaction.payment.routeReportId = input.reportId;
    }
    if (input.fundsReceivedDate) transaction.payment.fundsReceivedDate = input.fundsReceivedDate;
    transaction.payment.source = "route";
    if (input.outsideRoute) {
      transaction.payment.outsideRouteCollection = { version: managementVersion, delta: input.delta,
        team: input.team, collectedBy: userId || userEmail || "Usuario", collectedAt: transaction.payment.createdAt };
    }
    transaction.payment.incomeComment = `${input.outsideRoute ? "Cobro fuera de ruta" : "Cobro en Ruta"} · Equipo ${input.team}`;
    const saved = await persistClientsAndPayments(transaction.updatedClients, [...payments, transaction.payment], "route");
    if (!saved) throw new Error("No se pudo guardar el pago.");
    const savedReceiptNumber = transaction.payment.receiptNumber.trim();
    if (!savedReceiptNumber) throw new Error("El pago se guardó sin número de recibo.");
    return { kind: "cash", receiptNumber: savedReceiptNumber, payment: transaction.payment };
  }

  async function confirmRouteBankPayment(input: {
    reportId: string;
  }): Promise<RouteBankConfirmationResult> {
    if (!isAdmin || !canEditPayments || !canReportRoutePayments) {
      throw new Error("Solo el administrador con acceso a Pagos y Ruta puede confirmar pagos vistos en banca.");
    }
    return confirmRouteBankReport(input.reportId);
  }

  async function persistDeletedPayments(nextClients: Client[], nextPayments: Payment[], deletedPaymentIds: string[], historyPayments: Payment[] = []): Promise<boolean> {
    if (!canEditPayments) return false;
    if (userId && !cloudReady) return false;
    const previousClients = clients;
    const previousPayments = [...new Map([...historyPayments, ...payments].map(payment => [payment.id, payment])).values()];
    const normalizedNextClients = nextClients.map(withResolvedInstallmentIssuance);
    let committedNextClients = normalizedNextClients;

    if (cloudDataUserId) {
      setSyncStatus("syncing");
      try {
        const deletion = await deleteCloudPaymentsAtomic(
          cloudDataUserId,
          previousClients,
          normalizedNextClients,
          previousPayments,
          deletedPaymentIds
        );
        const savedClientsById = new Map(deletion.clients.map((client) => [client.id, client]));
        const deletedIds = new Set(deletedPaymentIds);
        committedNextClients = normalizedNextClients.map((client) => savedClientsById.get(client.id) ?? client);
        setClients((current) => current.map((client) => savedClientsById.get(client.id) ?? client));
        setPayments((current) => current.filter((payment) => !deletedIds.has(payment.id)));
      } catch (error) {
        console.error("No se pudo eliminar el pago en Supabase.", error);
        setSyncStatus("error");
        setSyncErrorMessage(buildCloudErrorMessage("No se pudo eliminar el pago en nube.", error, { includeRawFallback: true }));
        return false;
      }
    }

    if (!cloudDataUserId) {
      setClients(normalizedNextClients);
      setPayments(nextPayments);
    }
    if (!isSupabaseOnlyMode) {
      saveClients(committedNextClients);
      savePayments(nextPayments);
    }
    setSyncStatus("ok");
    setSyncErrorMessage("");
    setLastSyncAt(new Date().toLocaleTimeString());
    setHasPendingChanges(true);
    return true;
  }

  async function persistDeletedPayment(nextClients: Client[], nextPayments: Payment[], deletedPaymentId: string, historyPayments: Payment[] = []): Promise<boolean> {
    return persistDeletedPayments(nextClients, nextPayments, [deletedPaymentId], historyPayments);
  }

  function reloadSettingsFromLocalCache(): void {
    setBankRules(loadBankRules());
    setLateFeeSettings(loadLateFeeSettings());
    setOtherChargesRetentionByClient(loadOtherChargesRetentionByClient());
  }

  function handleSettingsCloudError(error: unknown): void {
    console.error("No se pudo guardar configuracion en Supabase.", error);
    setSyncStatus("error");
    setSyncErrorMessage(`No se pudo guardar configuracion en nube. ${describeCloudError(error)}`);
  }

  function persistBankRules(next: BankRule[]): void {
    if (!canEditSettings) return;
    setBankRules(next);
    saveBankRules(next);
    if (cloudDataUserId) {
      void saveCloudBankRules(cloudDataUserId, next).catch(handleSettingsCloudError);
    }
    setHasPendingChanges(true);
  }

  function persistLateFeeSettings(next: LateFeeSettings): void {
    if (!canEditSettings) return;
    saveLateFeeSettings(next);
    const normalized = loadLateFeeSettings();
    setLateFeeSettings(normalized);
    if (cloudDataUserId) {
      void saveCloudLateFeeSettings(cloudDataUserId, normalized).catch(handleSettingsCloudError);
    }
    setHasPendingChanges(true);
  }

  function persistOtherChargesRetentionByClient(next: OtherChargesRetentionByClient): void {
    if (!canEditSettings) return;
    saveOtherChargesRetentionByClient(next);
    const normalized = loadOtherChargesRetentionByClient();
    setOtherChargesRetentionByClient(normalized);
    if (cloudDataUserId) {
      void saveCloudOtherChargesRetention(cloudDataUserId, normalized).catch(handleSettingsCloudError);
    }
    setHasPendingChanges(true);
  }

  async function persistLeadEvaluations(next: LeadEvaluation[]): Promise<void> {
    if (!canEditLeads) throw new Error("No tienes permiso para guardar Leads.");
    await leads.persist(next);
    setHasPendingChanges(true);
  }

  function handleFleetClientStatusSync(payload: {
    unitId: string;
    status: Client["status"] | "libre" | "provisional_rental";
    archivedClientIds: string[];
    updatedClientIds: string[];
    statusComment?: string;
    archivedAt?: string;
  }): void {
    if (payload.status === "provisional_rental") return;
    const clientStatus: Client["status"] | "libre" = payload.status;
    const archivedIds = new Set(payload.archivedClientIds);
    const updatedIds = new Set(payload.updatedClientIds);
    if (archivedIds.size === 0 && updatedIds.size === 0) return;

    setClients((current) => current.map((client) => {
      if (archivedIds.has(client.id)) {
        return {
          ...client,
          status: "archivado",
          statusComment: payload.statusComment,
          archivedAt: payload.archivedAt ?? new Date().toISOString()
        };
      }
      if (updatedIds.has(client.id) && clientStatus !== "libre") {
        if (clientStatus === "activo") {
          return {
            ...client,
            status: "activo",
            statusComment: undefined,
            archivedAt: undefined,
            lastChargeDate: getBusinessDateKey()
          };
        }
        return {
          ...client,
          status: clientStatus,
          statusComment: payload.statusComment
        };
      }
      return client;
    }));
  }

  function describeCloudError(error: unknown): string {
    const record = typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
    const code = typeof record?.code === "string" ? record.code : "";
    const message = error instanceof Error
      ? error.message
      : typeof record?.message === "string"
      ? record.message
      : "";
    const details = typeof record?.details === "string" ? record.details : "";
    const hint = typeof record?.hint === "string" ? record.hint : "";
    const raw = [code, message, details, hint].filter(Boolean).join(" | ");
    return raw ? `Motivo: ${raw.slice(0, 260)}` : "Revisa la conexion e intenta de nuevo.";
  }


  async function validateBackupFile(file: File): Promise<BackupImportReport> {
    const content = await file.text();
    return analyzeBackupFileContent(file.name, content);
  }

  async function applyBackupImport(report: BackupImportReport): Promise<{ ok: boolean; message: string }> {
    if (!canEditSettings) {
      return { ok: false, message: "Solo admin puede importar respaldos." };
    }
    if (!report.compatible) {
      return { ok: false, message: "El respaldo no es compatible. Corrige los errores e intenta otra vez." };
    }

    try {
      const clientsRaw = report.normalizedData["cobrapp.module1.clients.v1"];
      const paymentsRaw = report.normalizedData["cobrapp.module2.payments.v1"];
      const clientsNext = Array.isArray(clientsRaw) ? (clientsRaw as Client[]) : [];
      const paymentsNext = Array.isArray(paymentsRaw) ? (paymentsRaw as Payment[]) : [];

      await persistClients(clientsNext);
      await persistPayments(paymentsNext);

      const bankRulesRaw = report.normalizedData["cobrapp.settings.bank_rules.v1"];
      persistBankRules(Array.isArray(bankRulesRaw) ? (bankRulesRaw as BankRule[]) : []);

      const lateFeeRaw = report.normalizedData["cobrapp.settings.late_fee_settings.v1"];
      persistLateFeeSettings((lateFeeRaw && typeof lateFeeRaw === "object" ? lateFeeRaw : {}) as LateFeeSettings);

      const otherChargesRaw = report.normalizedData["cobrapp.settings.other_charges_retention.v1"];
      persistOtherChargesRetentionByClient(
        (otherChargesRaw && typeof otherChargesRaw === "object" ? otherChargesRaw : {}) as OtherChargesRetentionByClient
      );

      savePendingBankItems(Array.isArray(report.normalizedData["cobrapp.module2.pending_bank.v1"]) ? report.normalizedData["cobrapp.module2.pending_bank.v1"] as never[] : []);
      savePendingCardItems(Array.isArray(report.normalizedData["cobrapp.module2.pending_card.v1"]) ? report.normalizedData["cobrapp.module2.pending_card.v1"] as never[] : []);
      saveManualBankAssignmentAudit(Array.isArray(report.normalizedData["cobrapp.module2.manual_assignment_audit.v1"]) ? report.normalizedData["cobrapp.module2.manual_assignment_audit.v1"] as never[] : []);
      saveLateFeeLedger(Array.isArray(report.normalizedData["cobrapp.module2.late_fee_ledger.v1"]) ? report.normalizedData["cobrapp.module2.late_fee_ledger.v1"] as never[] : []);

      await writeStorageValue("cobrapp.module2.notified.v1", JSON.stringify(report.normalizedData["cobrapp.module2.notified.v1"] ?? []));
      await writeStorageValue("cobrapp.module2.cash_closings.v1", JSON.stringify(report.normalizedData["cobrapp.module2.cash_closings.v1"] ?? []));
      await writeStorageValue("cobrapp.module2.cash_closing_audit.v1", JSON.stringify(report.normalizedData["cobrapp.module2.cash_closing_audit.v1"] ?? []));
      const importedChargeRuns = Array.isArray(report.normalizedData["cobrapp.module2.charge_runs.v1"])
        ? report.normalizedData["cobrapp.module2.charge_runs.v1"] as never[]
        : [];
      if (cloudDataUserId && isSupabaseOnlyMode) {
        await saveCloudChargeRuns(cloudDataUserId, importedChargeRuns);
      } else {
        await writeStorageValue("cobrapp.module2.charge_runs.v1", JSON.stringify(importedChargeRuns));
      }
      await writeStorageValue("cobrapp.module3.street_management.v1", JSON.stringify(report.normalizedData["cobrapp.module3.street_management.v1"] ?? {}));
      await persistLeadEvaluations(Array.isArray(report.normalizedData["cobrapp.module4.leads.v1"]) ? report.normalizedData["cobrapp.module4.leads.v1"] as LeadEvaluation[] : []);
      if (cloudDataUserId) {
        const fleetUnitsRaw = report.normalizedData["cobrapp.module5.fleet_units.v1"];
        const fleetUnits = Array.isArray(fleetUnitsRaw) ? fleetUnitsRaw : [];
        await Promise.all(
          fleetUnits
            .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row))
            .map((row) => {
              const unitId = typeof row.unit_id === "string" ? row.unit_id.trim().toUpperCase() : "";
              if (!unitId) return Promise.resolve();
              const payload: Record<string, unknown> = {
                user_id: cloudDataUserId,
                unit_id: unitId
              };
              for (const field of FLEET_UNIT_RESTORE_FIELDS) {
                if (field in row) payload[field] = row[field];
              }
              return saveControlUnit({
                ...payload,
                user_id: cloudDataUserId,
                unit_id: unitId
              });
            })
        );
      }
      await writeStorageValue("cobrapp.payments.seq.v1", String(Number(report.normalizedData["cobrapp.payments.seq.v1"] ?? 0) || 0));
      await writeStorageValue("cobrapp.clients.status_filter.v1", String(report.normalizedData["cobrapp.clients.status_filter.v1"] ?? ""));
      await flushMirrorStorage();
      setHasPendingChanges(true);

      return { ok: true, message: "Respaldo importado correctamente. Ya puedes continuar con la migracion cloud." };
    } catch (error) {
      console.error("Fallo importando respaldo.", error);
      return { ok: false, message: "No se pudo importar el respaldo completo. Revisa consola y vuelve a intentar." };
    }
  }

  async function handleSignOutWithBackup(): Promise<void> {
    if (cloudDataUserId && !isReadOnlyReceivables) {
      try {
        setSyncStatus("syncing");
        await flushPendingCoreSync();
        await flushCloudMirror();
        setSyncStatus("ok");
        setLastSyncAt(new Date().toLocaleTimeString());
      } catch (error) {
        console.error("No se pudo completar la sincronizacion final antes de cerrar sesion.", error);
        setSyncStatus("error");
        setSyncErrorMessage("No se cerro sesion porque fallo la sincronizacion final.");
        setBackupStatus("No se cerro sesion: fallo la sincronizacion final con nube. Intenta nuevamente.");
        setSignOutSyncError("Fallo la sincronizacion final con nube. Revisa tu conexion e intenta nuevamente.");
        return;
      }
    }
    await runBackup("signout", false);
    setSignOutSyncError("");
    await onSignOut?.();
  }

  if (userId && !cloudReady && !cloudBootTimedOut && page !== "leads") {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <h1>Rentautos</h1>
          <p>Cargando data de nube...</p>
        </section>
      </main>
    );
  }

  return (
    <>
      <AppNavigation
        page={page}
        canViewLeads={canViewLeads}
        canViewClients={canViewClients}
        canViewPayments={canViewPayments}
        canViewReceivables={canViewReceivables}
        canViewRouteSearch={canViewRouteSearch}
        canViewIncidents={canViewIncidents}
        canViewControlUnits={canViewControlUnits}
        canViewSettings={canViewSettingsPage}
        incidentAlertCount={incidentAlertCount + incidentAgendaNotices.noticeCount}
        pendingLeadReviewCount={pendingLeadReviewCount}
        routeAlertCount={routeMenuAlertCount}
        showCoreSyncStatus={shouldSyncCoreData}
        syncStatus={syncStatus}
        syncErrorMessage={syncErrorMessage}
        lastSyncAt={lastSyncAt}
        userEmail={userEmail}
        canSignOut={Boolean(onSignOut)}
        onPageChange={navigateToPage}
        onSignOut={() => void handleSignOutWithBackup()}
      />
      <main className="page">
        {signOutSyncError && (
          <div className="error-banner app-shell-error" role="alert">
            <strong>No se pudo cerrar sesion.</strong> {signOutSyncError}
            <button
              type="button"
              className="button ghost small"
              onClick={() => {
                setSignOutSyncError("");
                void handleSignOutWithBackup();
              }}
            >
              Reintentar
            </button>
          </div>
        )}
        <Suspense fallback={<section className="panel"><p className="hint">Cargando modulo...</p></section>}>
        {page === "clients" && canViewClients && (
          <ClientsPage
            clients={clients}
            payments={payments}
            bankRules={bankRules}
            onClientsChange={persistClients}
            onClientsRefresh={refreshClientsFromCloud}
            dataOwnerUserId={cloudDataUserId}
            readOnly={!canEditClients}
          />
        )}
        {page === "leads" && canViewLeads && (
          <LeadsPage
            evaluations={leadEvaluations}
            onEvaluationsChange={persistLeadEvaluations}
            onEvaluationSave={async item => { if (!canEditLeads) throw new Error("No autorizado"); await leads.save(item); setHasPendingChanges(true); }}
            onEvaluationDelete={async id => { if (!canEditLeads) throw new Error("No autorizado"); await leads.remove(id); setHasPendingChanges(true); }}
            onEvaluationLoad={leads.loadDocument}
            onEvaluationFind={cloudDataUserId ? leads.find : undefined}
            onLoadMore={leads.loadMore}
            onRefresh={leads.refresh}
            hasMore={leads.hasMore}
            loading={leads.loading}
            cloudError={leads.error}
            readOnly={!canEditLeads}
            ownerUserId={cloudDataUserId}
          />
        )}
        {page === "payments" && canViewPayments && !paymentAudit.ready && (
          <section className="panel" role={paymentAudit.error ? "alert" : "status"}>
            <p className="hint">{paymentAudit.error || "Cargando auditoria de pagos..."}</p>
            {paymentAudit.error && <button type="button" className="button ghost" onClick={paymentAudit.retry}>Volver a intentar</button>}
          </section>
        )}
        {page === "payments" && canViewPayments && paymentAudit.ready && !otherChargesRetentionCheckpointsReady && (
          <section className="panel">
            <p className="hint">{otherChargesRetentionCheckpointsError || "Comprobando el ultimo descuento de Otros cargos..."}</p>
          </section>
        )}
        {page === "payments" && canViewPayments && paymentAudit.ready && otherChargesRetentionCheckpointsReady && (
          <PaymentsPage
            clients={clients}
            bankRules={bankRules}
            lateFeeSettings={lateFeeSettings}
            otherChargesRetentionByClient={otherChargesRetentionByClient}
            otherChargesRetentionCheckpointsByClient={otherChargesRetentionCheckpointsByClient}
            otherChargesRetentionCheckpointsReady={otherChargesRetentionCheckpointsReady}
            otherChargesRetentionCheckpointsError={otherChargesRetentionCheckpointsError}
            onClientsChange={persistClients}
            payments={payments}
            onPaymentsChange={persistPayments}
            onPersistClientPayment={persistClientsAndPayments}
            onDeletePayment={persistDeletedPayment}
            onDeletePayments={persistDeletedPayments}
            dataOwnerUserId={cloudDataUserId}
            isPaymentHistoryLoaded={fullPaymentHistoryLoaded}
            onRefreshPayments={refreshPaymentsFromSource}
            onCashClose={() => void runBackup("cash_closing", true)}
            quickCashPrefill={cashPaymentPrefill}
            onQuickCashPrefillConsumed={() => setCashPaymentPrefill(null)}
            currentActor={userEmail || userId || "Usuario"}
            readOnly={!canEditPayments}
          />
        )}
        {page === "receivables" && canViewReceivables && (
          <div className="cxc-production"><ReceivablesPage
            clients={clients}
            payments={payments}
            lateFeeSettings={lateFeeSettings}
            onClientsChange={persistClients}
            dataOwnerUserId={cloudDataUserId}
            readOnly={isReadOnlyReceivables}
            isPaymentHistoryLoaded={fullPaymentHistoryLoaded}
            onRefreshPayments={refreshPaymentsFromSource}
            streetManagementData={parseLocalJson("cobrapp.module3.street_management.v1", {}) as Record<string, unknown>}
            routePermissions={{ isAdmin, canDeclarePayment: canDeclareRoutePayments, paymentsLoading: !cloudReady, currentUserId: userId, currentUserEmail: userEmail, canReportPayment: canReportRoutePayments,
              canConfirmBankPayment: isAdmin && canEditPayments && canReportRoutePayments, onConfirmBankPayment: confirmRouteBankPayment,
              canConfirmCaptures: isAdmin && canEditRouteSearch,
              initialRouteFilter: operatorRouteFilter,
              readOnly: !canEditRouteSearch, canRemoveFromRoute: canEditRouteSearch, onRegisterPayment: registerRoutePayment }}
            onStreetManagementPersist={async (value) => {
              writeStorageValue("cobrapp.module3.street_management.v1", JSON.stringify(value));
              setHasPendingChanges(true);
              return true;
            }}
          /></div>
        )}
        {page === "receivables_v21" && canViewReceivables && (
          <div className="cxc-v21-production"><ReceivablesV21Page
            otherChargesRetentionByClient={otherChargesRetentionByClient}
            clients={clients}
            payments={payments}
            lateFeeSettings={lateFeeSettings}
            onClientsChange={persistClients}
            canEditUnitStatus={canEditControlUnits}
            onFleetClientStatusSync={handleFleetClientStatusSync}
            dataOwnerUserId={cloudDataUserId}
            readOnly={isReadOnlyReceivables}
            isPaymentHistoryLoaded={fullPaymentHistoryLoaded}
            onRefreshPayments={refreshPaymentsFromSource}
            streetManagementData={parseLocalJson("cobrapp.module3.street_management.v1", {}) as Record<string, unknown>}
            routePermissions={{ isAdmin, canDeclarePayment: canDeclareRoutePayments, paymentsLoading: !cloudReady, currentUserId: userId, currentUserEmail: userEmail, canReportPayment: canReportRoutePayments,
              canConfirmBankPayment: isAdmin && canEditPayments && canReportRoutePayments, onConfirmBankPayment: confirmRouteBankPayment,
              canConfirmCaptures: isAdmin && canEditRouteSearch,
              initialRouteFilter: operatorRouteFilter,
              readOnly: !canEditRouteSearch, canRemoveFromRoute: canEditRouteSearch, onRegisterPayment: registerRoutePayment }}
            onStreetManagementPersist={async (value) => {
              writeStorageValue("cobrapp.module3.street_management.v1", JSON.stringify(value));
              setHasPendingChanges(true);
              return true;
            }}
          /></div>
        )}
        {page === "receivables_v2" && canViewReceivables && (
          <div className="modal-overlay ar-receivables-module-overlay">
            <section
              className="modal ar-receivables-module-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ar-receivables-module-title"
            >
              <div className="modal-header ar-receivables-module-header">
                <div>
                  <span className="ar-receivables-module-kicker">Gestión individual</span>
                  <h2 id="ar-receivables-module-title">Cuentas por cobrar 2.0</h2>
                </div>
                {receivablesModalClosePage !== "receivables" ? (
                  <button
                    type="button"
                    className="modal-close"
                    onClick={() => navigateToPage(receivablesModalClosePage)}
                    aria-label="Cerrar cuentas por cobrar"
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <div className="ar-receivables-module-body">
                <ReceivablesV2Page
                  onClientSnapshot={applyVerifiedReceivableClient}
                  otherChargesRetentionByClient={otherChargesRetentionByClient}
                  otherChargesRetentionCheckpointsByClient={otherChargesRetentionCheckpointsByClient}
                  onFleetClientStatusSync={handleFleetClientStatusSync}
                  clients={clients}
                  payments={payments}
                  lateFeeSettings={lateFeeSettings}
                  onClientsChange={persistClients}
                  dataOwnerUserId={cloudDataUserId}
                  readOnly={isReadOnlyReceivables}
                  isPaymentHistoryLoaded={fullPaymentHistoryLoaded}
                  onRefreshPayments={refreshPaymentsFromSource}
                  streetManagementData={parseLocalJson("cobrapp.cxc-v2.street_management.v1", {}) as Record<string, unknown>}
                  routePermissions={{ isAdmin, canDeclarePayment: canDeclareRoutePayments, paymentsLoading: !cloudReady, currentUserId: userId, currentUserEmail: userEmail, canReportPayment: canReportRoutePayments,
                    canConfirmBankPayment: isAdmin && canEditPayments && canReportRoutePayments, onConfirmBankPayment: confirmRouteBankPayment,
                    canConfirmCaptures: isAdmin && canEditRouteSearch,
                    initialRouteFilter: operatorRouteFilter,
                    readOnly: !canEditRouteSearch, canRemoveFromRoute: canRemoveRouteItems, onRegisterPayment: (input) => registerRoutePayment(input) }}
                  onStreetManagementPersist={async (value) => {
                    writeStorageValue("cobrapp.cxc-v2.street_management.v1", JSON.stringify(value));
                    return true;
                  }}
                />
              </div>
            </section>
          </div>
        )}
        {page === "route_search" && canViewRouteSearch && (
          <RouteSearchPage
            isAdmin={isAdmin}
            canDeclarePayment={canDeclareRoutePayments}
            paymentsLoading={!cloudReady}
            currentUserId={userId}
            currentUserEmail={userEmail}
            canConfirmBankPayment={isAdmin && canEditPayments && canReportRoutePayments}
            canConfirmCaptures={isAdmin && canEditRouteSearch}
            initialRouteFilter={operatorRouteFilter}
            canReportPayment={canReportRoutePayments}
            dataOwnerUserId={cloudDataUserId}
            clients={clients}
            payments={payments}
            readOnly={!canEditRouteSearch}
            canRemoveFromRoute={canRemoveRouteItems}
            onRegisterPayment={registerRoutePayment}
            onConfirmBankPayment={confirmRouteBankPayment}
          />
        )}
        {page === "incidents" && canViewIncidents && (
          <IncidentsControlPage
            clients={clients}
            payments={payments}
            dataOwnerUserId={cloudDataUserId}
            canViewIncidents={canViewIncidents}
            canEditIncidents={canEditIncidents}
            onClientsChange={persistClients}
            onAlertCountChange={setIncidentAlertCount}
          />
        )}
        {page === "control_units" && canViewControlUnits && (
          <ControlUnitsPage
            fleetData={fleetData}
            dataOwnerUserId={cloudDataUserId}
            readOnly={!canEditControlUnits}
            clients={clients}
            bankRules={bankRules}
            onFleetClientStatusSync={handleFleetClientStatusSync}
          />
        )}
        {page === "settings" && canViewSettingsPage && (
          <SettingsPage
            currentUserId={userId}
            dataOwnerUserId={cloudDataUserId}
            canViewSettings={canViewSettings}
            canEditSettings={canEditSettings}
            canManageUsers={canManageUsers}
            bankRules={bankRules}
            clients={clients}
            lateFeeSettings={lateFeeSettings}
            otherChargesRetentionByClient={otherChargesRetentionByClient}
            onBankRulesChange={persistBankRules}
            onClientsChange={persistClients}
            onLateFeeSettingsChange={persistLateFeeSettings}
            onOtherChargesRetentionByClientChange={persistOtherChargesRetentionByClient}
            onValidateBackupFile={validateBackupFile}
            onApplyBackupImport={applyBackupImport}
            onManualBackup={() => runBackup("manual", true)}
            onConfigureBackupFolder={handleConfigureBackupFolder}
            onDisconnectBackupFolder={handleDisconnectBackupFolder}
            backupSupported={backupSupported}
            backupConfigured={backupConfigured}
            backupRunning={backupRunning}
            backupStatus={backupStatus}
            hasPendingChanges={hasPendingChanges}
            lastBackupAt={lastBackupAt}
          />
        )}
        </Suspense>
      </main>
    </>
  );
}
