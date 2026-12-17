import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatCurrency, formatDate } from "../format";
import {
  loadPendingBankItemsFromIndexedDb,
  loadPendingBankItems,
  savePendingBankItems
} from "../storage";
import type {
  BankRule,
  Client,
  CollectionDelta,
  LateFeeSettings,
  OtherChargesRetentionByClient,
  OtherChargesRetentionCheckpointsByClient,
  Payment,
  PendingBankItem
} from "../types";
import { findNextChargeDay, getBusinessDateKey, parseDateKey, startOfDay } from "../billing";
import PaymentsTabs from "./payments/PaymentsTabs";
import NotifiedPaymentsPanel from "./payments/NotifiedPaymentsPanel";
import PendingCardsPanel from "./payments/PendingCardsPanel";
import PaymentHistoryPanel, { type HistoryFocusRequest } from "./payments/PaymentHistoryPanel";
import CashClosingPanel from "./payments/CashClosingPanel";
import PendingBankPanel from "./payments/PendingBankPanel";
import RegisterPaymentPanel from "./payments/RegisterPaymentPanel";
import DailyIncomePanel from "./payments/DailyIncomePanel";
import usePaymentPersistence from "./payments/usePaymentPersistence";
import useCashClosing from "./payments/useCashClosing";
import useNotifiedPayments from "./payments/useNotifiedPayments";
import useRouteReviewNotifications from "./payments/useRouteReviewNotifications";
import usePendingCards from "./payments/usePendingCards";
import PendingBankReview from "./payments/PendingBankReview";
import usePendingBankWorkflow from "./payments/usePendingBankWorkflow";
import usePaymentsNavigation from "./payments/usePaymentsNavigation";
import { usePaymentAuditHydration } from "../app/usePaymentAuditHydration";
import { getPaymentSaveErrorMessage } from "./payments/paymentPersistenceErrors";
import { buildManualPaymentTransaction } from "./payments/manualPaymentWorkflow";
import { CASH_TEAM_REQUIRED_MESSAGE, hasCollectionDelta } from "../cashTeamRules";
import { getLastClosableDateKey } from "../cashClosingRules";
import {
  buildPendingBankPreview,
  buildTakenFolioSet,
  getPendingSimilaritySignals
} from "./payments/pendingBankRules";
import {
  extractFoliosFromReference,
  extractGroupCodeFromUnit,
  normalizeFolioToken
} from "./payments/bankPaymentRules";
import {
  DeletePaymentDialog,
  DeletePaymentsDialog,
  PaymentPreviewDialog,
  ReopenCashDialog
} from "./payments/PaymentDialogs";
import {
  BANK_PAYMENT_METHODS,
  PAYMENT_METHODS
} from "./payments/paymentConstants";
import type { PaymentForm } from "./payments/paymentTypes";
import {
  DEFAULT_OTHER_CHARGES_RETENTION,
  computeManualPaymentAllocation,
  computeRequiredWholeAmountToReachDate,
  getAdvanceLetterLabel,
  getConfiguredOtherChargesRetentionConfig,
  getInstallmentsTotalInPayment,
  getMonthEndDate,
  restoreFinesAfterDelete,
  restoreOtherChargesAfterDelete,
  restoreTicketsAfterDelete,
  roundMoney,
  shouldForceRetentionToOtherCharges,
  toInputMoney,
  splitWholeAndCents
} from "./payments/paymentRules";
import { applyPaymentToProvisionalRental, getCollectibleProvisionalRental, nextProvisionalRentalChargeDate, restoreProvisionalRentalPayment } from "../provisionalRentals";
import { deleteCloudNotifiedPayment, loadCloudActiveRouteItem } from "../cloud/operationsCloudData";
import { loadCloudPendingBankItems } from "../cloud/insuranceBankPaymentCloudData";
import { cancelRoutePaymentReport, loadRoutePaymentReportForItem, loadRoutePaymentReports, reportRoutePayment } from "../cloud/routeReportCloudData";
import { routeDeltaFromName } from "../routeDeltaTracking";
import type { NotifiedPayment } from "./payments/paymentTypes";
type Props = {
  clients: Client[];
  bankRules: BankRule[];
  lateFeeSettings: LateFeeSettings;
  otherChargesRetentionByClient: OtherChargesRetentionByClient;
  otherChargesRetentionCheckpointsByClient?: OtherChargesRetentionCheckpointsByClient;
  otherChargesRetentionCheckpointsReady?: boolean;
  otherChargesRetentionCheckpointsError?: string;
  onClientsChange: (next: Client[]) => void;
  payments: Payment[];
  onPaymentsChange: (next: Payment[]) => void | Promise<void>;
  onPersistClientPayment?: (nextClients: Client[], nextPayments: Payment[]) => Promise<boolean>;
  onDeletePayment?: (nextClients: Client[], nextPayments: Payment[], deletedPaymentId: string, historyPayments?: Payment[]) => Promise<boolean>;
  onDeletePayments?: (nextClients: Client[], nextPayments: Payment[], deletedPaymentIds: string[], historyPayments?: Payment[]) => Promise<boolean>;
  dataOwnerUserId?: string | null;
  isPaymentHistoryLoaded?: boolean;
  onRefreshPayments?: () => Promise<void>;
  onCashClose?: () => void;
  quickCashPrefill?: {
    dateApplied: string;
    clientId: string;
    reference: string;
    amountReceived: string;
    token: number;
  } | null;
  onQuickCashPrefillConsumed?: () => void;
  readOnly?: boolean;
  currentActor?: string;
};

export default function PaymentsPage({
  clients,
  bankRules,
  lateFeeSettings,
  otherChargesRetentionByClient,
  otherChargesRetentionCheckpointsByClient = {},
  otherChargesRetentionCheckpointsReady = true,
  otherChargesRetentionCheckpointsError = "",
  onClientsChange,
  payments,
  onPaymentsChange,
  onPersistClientPayment,
  onDeletePayment,
  onDeletePayments,
  dataOwnerUserId,
  isPaymentHistoryLoaded = true,
  onRefreshPayments,
  onCashClose,
  quickCashPrefill,
  onQuickCashPrefillConsumed,
  currentActor = "Usuario",
  readOnly = false
}: Props) {
  const navigation = usePaymentsNavigation();
  const [form, setForm] = useState<PaymentForm>({
    clientId: "",
    dateApplied: getBusinessDateKey(),
    paymentMethod: "Efectivo",
    cashDeliveryStatus: "",
    reference: "",
    amountReceived: ""
  });
  const [clientSearch, setClientSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [historyFocusRequest, setHistoryFocusRequest] = useState<HistoryFocusRequest | null>(null);
  const [historyPreview, setHistoryPreview] = useState<{ payment: Payment; accountClient?: Client } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Payment | null>(null);
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<Payment[]>([]);
  const deleteInFlightRef = useRef(false);
  const [isDeletingPayments, setIsDeletingPayments] = useState(false);
  const {
    cashClosings,
    cashClosingDate,
    setCashClosingDate,
    cashClosingActor,
    setCashClosingActor,
    cashClosingInfo,
    cashClosingError,
    cashClosingAudit,
    chargeRuns,
    lastCloseReport,
    isClosingCash,
    reopenTargetDate,
    setReopenTargetDate,
    reopenReason,
    setReopenReason,
    operationalDateKey,
    cashClosingCloudStatus,
    cashHistoryReady,
    isDateClosed,
    verifyDateClosedInCloud,
    handleCloseCashForDate,
    openReopenDialog,
    handleConfirmReopen
  } = useCashClosing({
    historyEnabled: navigation.isCashClosingOpen,
    clients,
    payments,
    lateFeeSettings,
    onClientsChange,
    onCashClose,
    dataOwnerUserId
  });

  const [pendingBankItems, setPendingBankItems] = useState<PendingBankItem[]>(() => loadPendingBankItems());
  const [pendingImportError, setPendingImportError] = useState("");
  const [manualOverrideForcedOtherCharges, setManualOverrideForcedOtherCharges] = useState(false);
  const [autoAmountInfo, setAutoAmountInfo] = useState("");
  const [isConfirmingPayment, setIsConfirmingPayment] = useState(false);
  const [isVerifyingCsvClosing, setIsVerifyingCsvClosing] = useState(false);
  const [registerTravelFundInput, setRegisterTravelFundInput] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const [pendingQuickCashSubmitToken, setPendingQuickCashSubmitToken] = useState<number | null>(null);

  const {
    isRegisterOpen,
    setIsRegisterOpen,
    isNotifiedOpen,
    setIsNotifiedOpen,
    isCashClosingOpen,
    setIsCashClosingOpen,
    isHistoryOpen,
    setIsHistoryOpen,
    isPendingOpen,
    setIsPendingOpen,
    isCardPendingOpen,
    setIsCardPendingOpen,
    isIncomeOpen,
    incomeSectionRef,
    cashSectionRef,
    registerSectionRef,
    notifiedSectionRef,
    pendingSectionRef,
    pendingCardSectionRef,
    historySectionRef,
    activePaymentTab,
    selectPaymentTab
  } = navigation;
  const paymentAudit = usePaymentAuditHydration(dataOwnerUserId ?? undefined, isPendingOpen && !readOnly);

  function replacePendingBankItems(items: PendingBankItem[]): void {
    if (readOnly) return;
    setPendingBankItems(items);
    savePendingBankItems(items);
  }

  useEffect(() => {
    let cancelled = false;
    void (dataOwnerUserId ? loadCloudPendingBankItems(dataOwnerUserId) : loadPendingBankItemsFromIndexedDb())
      .then((items) => {
        if (!cancelled) {
          setPendingBankItems(items);
          if (dataOwnerUserId) savePendingBankItems(items);
        }
      })
      .catch((error) => console.error("No se pudieron cargar pendientes bancarios.", error));
    return () => {
      cancelled = true;
    };
  }, [dataOwnerUserId]);

  const {
    pendingCardItems,
    replacePendingCardItems,
    editingPendingCardId,
    editingPendingCardForm,
    setEditingPendingCardForm,
    bulkPendingCardFolio,
    setBulkPendingCardFolio,
    cardPendingMessage,
    handleRemovePendingCard,
    handleStartEditPendingCard,
    handleCancelEditPendingCard,
    handleSaveEditPendingCard,
    handleApplyFolioToAllPendingCards,
    handleGeneratePendingCardReceipt
  } = usePendingCards({
    clients,
    payments,
    pendingBankItems,
    operationalDateKey,
    currentActor,
    retentionByClient: otherChargesRetentionByClient,
    retentionCheckpointsByClient: otherChargesRetentionCheckpointsByClient,
    lateFeeSettings,
    onPaymentsChange,
    replacePendingBankItems,
    setPendingImportError,
    showReceipt: (payment) => setHistoryPreview({
      payment,
      accountClient: clients.find((client) => client.id === payment.clientId)
    })
  });



  useEffect(() => {
    if (readOnly && activePaymentTab !== "history" && activePaymentTab !== "income") {
      selectPaymentTab("history");
    }
  }, [activePaymentTab, readOnly, selectPaymentTab]);

  useEffect(() => {
    if (!quickCashPrefill) return;
    if (readOnly) {
      onQuickCashPrefillConsumed?.();
      return;
    }
    selectPaymentTab("register");
    setForm((prev) => ({
      ...prev,
      dateApplied: quickCashPrefill.dateApplied || getBusinessDateKey(),
      paymentMethod: "Efectivo",
      cashDeliveryStatus: "",
      clientId: quickCashPrefill.clientId || "",
      reference: quickCashPrefill.reference || "",
      amountReceived: quickCashPrefill.amountReceived || ""
    }));
    setClientSearch("");
    setErrors([]);
    setPendingQuickCashSubmitToken(quickCashPrefill.token);
    onQuickCashPrefillConsumed?.();
  }, [quickCashPrefill, onQuickCashPrefillConsumed]);

  function openHistoryAfterPayment(payment: Payment): void {
    setHistoryFocusRequest({ clientId: payment.clientId, token: Date.now() });
    selectPaymentTab("history");
  }

  function finalizeSuccessfulPayment(payment: Payment, options?: { openHistory?: boolean }): void {
    if (options?.openHistory) {
      openHistoryAfterPayment(payment);
    }
  }

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archivedAt && c.status !== "archivado"),
    [clients]
  );

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return activeClients;
    return activeClients.filter((c) =>
      `${c.unitId} ${c.activeProvisionalRental?.unitId ?? ""} ${c.name} ${c.cedula ?? ""}`.toLowerCase().includes(q)
    );
  }, [activeClients, clientSearch]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === form.clientId) ?? null,
    [clients, form.clientId]
  );

  const clientById = useMemo(() => new Map(clients.map((client) => [client.id, client])), [clients]);

  const [manualOtherChargesInput, setManualOtherChargesInput] = useState<Record<string, string>>({});

  const preview = useMemo(() => {
    if (!selectedClient) return null;
    const amount = parseFloat(form.amountReceived);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const effectiveDateKey = form.dateApplied || getBusinessDateKey();

    const collectibleRental = getCollectibleProvisionalRental(selectedClient);
    if (collectibleRental) {
      const { wholePart, centsPart } = splitWholeAndCents(amount);
      const allocation = applyPaymentToProvisionalRental(collectibleRental, wholePart, effectiveDateKey);
      return {
        projectedClient: selectedClient,
        balanceBefore: allocation.balanceBefore,
        appliedToRent: allocation.amountApplied,
        centavosAhorro: centsPart,
        advanceBefore: collectibleRental.creditBalance,
        advanceApplied: Math.max(0, wholePart - allocation.amountApplied),
        advanceAfter: allocation.creditAfter,
        balanceAfter: allocation.balanceAfter,
        installmentsDeducted: 0,
        installmentsCoveredByAdvance: 0,
        installmentsTotalInPayment: 0,
        pendingBefore: collectibleRental.rentAmount > 0 ? Math.ceil(allocation.balanceBefore / collectibleRental.rentAmount) : 0,
        pendingAfter: collectibleRental.rentAmount > 0 ? Math.ceil(allocation.balanceAfter / collectibleRental.rentAmount) : 0,
        totalLateFees: 0,
        totalOtherCharges: 0,
        otherChargesApplied: [],
        totalFines: 0,
        finesApplied: [],
        totalTickets: 0,
        ticketsApplied: [],
        forcedOtherChargesRuleApplied: false
      };
    }

    return computeManualPaymentAllocation(
      selectedClient,
      amount,
      manualOtherChargesInput,
      otherChargesRetentionByClient,
      payments,
      effectiveDateKey,
      manualOverrideForcedOtherCharges,
      lateFeeSettings,
      otherChargesRetentionCheckpointsByClient[selectedClient.id]
    );
  }, [form.amountReceived, form.dateApplied, lateFeeSettings, manualOtherChargesInput, otherChargesRetentionByClient, otherChargesRetentionCheckpointsByClient, payments, selectedClient, manualOverrideForcedOtherCharges]);

  const {
    paymentInfo,
    setPaymentInfo,
    persistClientPaymentState,
    reserveReceiptNumber
  } = usePaymentPersistence({
    payments,
    onClientsChange,
    onPaymentsChange,
    onPersistClientPayment,
    dataOwnerUserId
  });

  useEffect(() => {
    if (!pendingQuickCashSubmitToken) return;
    if (!selectedClient) return;
    const amount = parseFloat(form.amountReceived);
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (form.paymentMethod === "Efectivo" && !form.cashDeliveryStatus) return;
    if (form.paymentMethod === "Efectivo" && form.cashDeliveryStatus === "pending" && !hasCollectionDelta(form.collectionDelta)) return;
    void handleConfirmPaymentClick();
    setPendingQuickCashSubmitToken(null);
  }, [pendingQuickCashSubmitToken, selectedClient, form.amountReceived, form.paymentMethod, form.cashDeliveryStatus, form.collectionDelta]);


  async function handleConfirmPaymentClick(): Promise<void> {
    if (isConfirmingPayment) return;
    setIsConfirmingPayment(true);
    setPaymentInfo("Guardando pago y reservando recibo...");
    try {
      const saved = await handleConfirmPayment();
      if (!saved) setPaymentInfo("");
    } catch (error) {
      console.error("No se pudo confirmar el pago.", error);
      setErrors([getPaymentSaveErrorMessage(error)]);
      setPaymentInfo("");
    } finally {
      setIsConfirmingPayment(false);
    }
  }

  const isForcedOtherChargesRuleClient = useMemo(
    () => (
      selectedClient
        ? shouldForceRetentionToOtherCharges(selectedClient, otherChargesRetentionByClient, payments, form.dateApplied || getBusinessDateKey(), otherChargesRetentionCheckpointsByClient[selectedClient.id])
        : false
    ),
    [form.dateApplied, otherChargesRetentionByClient, otherChargesRetentionCheckpointsByClient, payments, selectedClient]
  );
  const isForcedOtherChargesRuleActive = isForcedOtherChargesRuleClient && !manualOverrideForcedOtherCharges;
  const selectedClientRetentionConfig = useMemo(
    () => (
      selectedClient
        ? getConfiguredOtherChargesRetentionConfig(selectedClient, otherChargesRetentionByClient)
        : { amount: DEFAULT_OTHER_CHARGES_RETENTION, cycle: "daily" as const }
    ),
    [otherChargesRetentionByClient, selectedClient]
  );

  const isZeroBalance = selectedClient !== null && !getCollectibleProvisionalRental(selectedClient) && selectedClient.balance === 0;
  const isBankPayment = BANK_PAYMENT_METHODS.has(form.paymentMethod);
  const isCardPayment = form.paymentMethod === "Tarjeta";

  const { routeReviewReports, routeReviewError, routeReviewReady, upsertRouteReviewReport, removeRouteReviewReport } = useRouteReviewNotifications(dataOwnerUserId);
  const [routeDeltaByReportId, setRouteDeltaByReportId] = useState<Record<string, CollectionDelta>>({});

  useEffect(() => {
    if (!isIncomeOpen || !dataOwnerUserId) return;
    let cancelled = false;
    void loadRoutePaymentReports(dataOwnerUserId)
      .then((reports) => {
        if (cancelled) return;
        const next: Record<string, CollectionDelta> = {};
        reports.forEach((report) => {
          const snapshotDelta = report.snapshot.assignedDelta;
          const delta = snapshotDelta === "delta1" || snapshotDelta === "delta2" || snapshotDelta === "delta3"
            ? snapshotDelta
            : routeDeltaFromName(report.reporter_name);
          if (delta) next[report.id] = delta;
        });
        setRouteDeltaByReportId(next);
      })
      .catch((error) => console.error("No se pudieron identificar los Delta de los ingresos de ruta.", error));
    return () => { cancelled = true; };
  }, [dataOwnerUserId, isIncomeOpen]);

  const createRouteReview = useCallback(async (clientId: string, amount: number) => {
    if (!dataOwnerUserId) return null;
    const item = await loadCloudActiveRouteItem(dataOwnerUserId, clientId);
    if (!item || item.removedAt) return null;
    await reportRoutePayment(dataOwnerUserId, item, 0, amount, "collected");
    const report = await loadRoutePaymentReportForItem(dataOwnerUserId, item.clientId, item.publishedAt);
    if (!report || report.status !== "review") throw new Error("El pago se notificó, pero no se pudo vincular con Ruta en calle.");
    upsertRouteReviewReport(report);
    return { routeReportId: report.id, routeAssignment: item.routeAssignment };
  }, [dataOwnerUserId, upsertRouteReviewReport]);

  const cancelLinkedRouteReview = useCallback(async (reportId: string) => {
    await cancelRoutePaymentReport(reportId);
    removeRouteReviewReport(reportId);
  }, [removeRouteReviewReport]);

  const deleteNotifiedPaymentFromCloud = useCallback(async (noticeId: string) => {
    if (!dataOwnerUserId) return;
    await deleteCloudNotifiedPayment(dataOwnerUserId, noticeId);
  }, [dataOwnerUserId]);

  const pendingRoutePayments = useMemo(() => routeReviewReports
    .filter((report) => report.bank_amount > report.confirmed_bank_amount
      || (Boolean(report.bank_confirmed_visually_at) && !report.bank_settled_payment_id))
    .map((report) => ({
      clientId: report.client_id,
      amount: roundMoney(report.bank_confirmed_visually_at && !report.bank_settled_payment_id
        ? report.bank_amount : report.bank_amount - report.confirmed_bank_amount),
      confirmedInBank: Boolean(report.bank_confirmed_visually_at) && !report.bank_settled_payment_id,
      routeAssignment: report.snapshot.routeAssignment
    })), [routeReviewReports]);

  const {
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
  } = useNotifiedPayments(clients, activeClients, {
    dataOwnerUserId,
    createRouteReview,
    cancelRouteReview: cancelLinkedRouteReview,
    deleteCloudNotice: deleteNotifiedPaymentFromCloud,
    pendingRoutePayments
  });

  useEffect(() => {
    if (!dataOwnerUserId || !routeReviewReady) return;
    const pendingReportIds = new Set(routeReviewReports
      .filter((report) => report.status === "review" && !report.bank_confirmed_visually_at)
      .map((report) => report.id));
    const reconciled = notifiedPayments.filter((notice) => !notice.routeReportId || pendingReportIds.has(notice.routeReportId));
    if (reconciled.length !== notifiedPayments.length) replaceNotifiedPayments(reconciled);
  }, [dataOwnerUserId, notifiedPayments, replaceNotifiedPayments, routeReviewReady, routeReviewReports]);

  const routeReviewRows = useMemo<NotifiedPayment[]>(() => routeReviewReports
    .filter((report) => report.bank_amount > report.confirmed_bank_amount
      || (Boolean(report.bank_confirmed_visually_at) && !report.bank_settled_payment_id))
    .map((report) => ({
      id: `route-review:${report.id}`,
      clientId: report.client_id,
      amount: roundMoney(report.bank_confirmed_visually_at
        ? report.confirmed_bank_amount
        : report.bank_amount - report.confirmed_bank_amount),
      createdAt: report.reported_at,
      paymentMethod: "bank",
      collectionTeam: report.snapshot.routeAssignment === "PTY" || report.snapshot.routeAssignment === "WC"
        ? report.snapshot.routeAssignment
        : undefined,
      source: "route-review",
      routeReportId: report.id,
      routePaymentMethod: "bank",
      routeAssignment: report.snapshot.routeAssignment,
      routeBankConfirmedAt: report.bank_confirmed_visually_at ?? undefined,
      routeDeclaredBy: routeDeltaFromName(report.reporter_name) ?? undefined
    })), [routeReviewReports]);

  const {
    pendingClassifyTarget,
    pendingClassifyClientId,
    pendingClassifyError,
    isPendingClassifySaving,
    pendingApplyingFolio,
    pendingOtherChargesInput,
    setPendingOtherChargesInput,
    pendingManualOverrideForcedOtherCharges,
    setPendingManualOverrideForcedOtherCharges,
    pendingTravelFundInputByFolio,
    setPendingTravelFundInputByFolio,
    isPendingImporting,
    bulkPendingApplyingCount,
    insuranceForwardingCount,
    handleImportBankCSV,
    handleOpenClassify,
    handleDismissPending,
    handleDismissAllPending,
    handlePendingUnitChange,
    handleConfirmClassify,
    handleQuickApply,
    handleApplyAllAssigned,
    handleSendPendingToInsurance,
    handleSavePendingClientTravelFund
  } = usePendingBankWorkflow({
    manualAssignmentAuditReady: paymentAudit.ready,
    clients,
    activeClients,
    bankRules,
    payments,
    pendingBankItems,
    pendingCardItems,
    notifiedPayments,
    retentionByClient: otherChargesRetentionByClient,
    retentionCheckpointsByClient: otherChargesRetentionCheckpointsByClient,
    lateFeeSettings,
    operationalDateKey,
    currentActor,
    dataOwnerUserId,
    replacePendingBankItems,
    replaceNotifiedPayments,
    persistClientPaymentState,
    reserveReceiptNumber,
    finalizePayment: finalizeSuccessfulPayment,
    setErrors,
    pendingImportError,
    setPendingImportError,
    openPendingPanel: () => setIsPendingOpen(true),
    onClientsChange
  });


  const operationalDate = useMemo(() => {
    const parsed = parseDateKey(operationalDateKey);
    return parsed ? startOfDay(parsed) : startOfDay(new Date());
  }, [operationalDateKey]);

  const monthEndDate = useMemo(() => getMonthEndDate(operationalDate), [operationalDate]);

  const projectedNextChargeDate = useMemo(() => {
    if (!selectedClient || !preview || preview.balanceAfter > 0) return null;
    const rental = getCollectibleProvisionalRental(selectedClient);
    if (rental) {
      const nextDateKey = nextProvisionalRentalChargeDate(rental);
      return nextDateKey ? parseDateKey(nextDateKey) : null;
    }
    const projectedClient: Client = {
      ...selectedClient,
      balance: preview.balanceAfter,
      advanceBalance: roundMoney((selectedClient.advanceBalance ?? 0) + preview.advanceApplied),
      savings: roundMoney(selectedClient.savings + preview.centavosAhorro)
    };
    return findNextChargeDay(projectedClient, operationalDate);
  }, [operationalDate, preview, selectedClient]);

  const previewAdvanceLetterLabel = useMemo(() => {
    if (!selectedClient || !preview || preview.advanceApplied <= 0) return null;
    if (getCollectibleProvisionalRental(selectedClient)) return null;
    return getAdvanceLetterLabel(selectedClient, preview.advanceApplied);
  }, [preview, selectedClient]);

  const monthEndSuggestion = useMemo(() => {
    if (!selectedClient) return null;
    if (getCollectibleProvisionalRental(selectedClient)) return null;
    if (selectedClient.balance > 0) return null;
    if ((selectedClient.otherCharges ?? []).length > 0) return null;
    const result = computeRequiredWholeAmountToReachDate(selectedClient, operationalDate, monthEndDate);
    return {
      requiredWholeAmount: result.requiredWholeAmount,
      targetDate: monthEndDate,
      resultingNextDate: result.resultingNextDate
    };
  }, [monthEndDate, operationalDate, selectedClient]);


  function normalizeToOperationalDate(dateKey: string): string {
    if (!dateKey) return operationalDateKey;
    return dateKey > operationalDateKey ? operationalDateKey : dateKey;
  }

  useEffect(() => {
    setForm((prev) => (prev.dateApplied === operationalDateKey ? prev : { ...prev, dateApplied: operationalDateKey }));
  }, [operationalDateKey]);






  function renderPendingInlineReview(item: PendingBankItem) {
    return (
      <PendingBankReview
        item={item}
        client={clients.find((candidate) => candidate.id === pendingClassifyClientId) ?? null}
        payments={payments}
        retentionByClient={otherChargesRetentionByClient}
        retentionCheckpoint={clients.find((candidate) => candidate.id === pendingClassifyClientId) ? otherChargesRetentionCheckpointsByClient[pendingClassifyClientId] : undefined}
        lateFeeSettings={lateFeeSettings}
        otherChargesInput={pendingOtherChargesInput}
        manualOverride={pendingManualOverrideForcedOtherCharges}
        error={pendingClassifyError}
        isSaving={isPendingClassifySaving}
        onClose={() => handleOpenClassify(item)}
        onConfirm={() => void handleConfirmClassify()}
        onToggleManualOverride={() => setPendingManualOverrideForcedOtherCharges((current) => !current)}
        onOtherChargeChange={(key, value) =>
          setPendingOtherChargesInput((current) => ({ ...current, [key]: value }))
        }
      />
    );
  }
  function handleSelectClient(client: Client): void {
    setForm((f) => ({ ...f, clientId: client.id }));
    setClientSearch("");
    setDropdownOpen(false);
    setManualOtherChargesInput({});
    setManualOverrideForcedOtherCharges(false);
    setAutoAmountInfo("");
    setPaymentInfo("");
    setRegisterTravelFundInput(toInputMoney(roundMoney(Math.max(0, client.travelFundBalance ?? 0))));
  }


  function handleClearClient(): void {
    setForm((f) => ({ ...f, clientId: "" }));
    setClientSearch("");
    setDropdownOpen(false);
    setManualOverrideForcedOtherCharges(false);
    setAutoAmountInfo("");
    setPaymentInfo("");
    setRegisterTravelFundInput("");
  }

  function handleSaveSelectedClientTravelFund(): void {
    if (readOnly) return;
    if (!selectedClient) return;
    const amount = parseFloat(registerTravelFundInput);
    if (!Number.isFinite(amount) || amount < 0) {
      setErrors(["El fondo de viaje debe ser un numero valido mayor o igual a 0."]);
      return;
    }
    const nextFund = roundMoney(Math.max(0, amount));
    const updatedClients = clients.map((client) =>
      client.id === selectedClient.id ? { ...client, travelFundBalance: nextFund } : client
    );
    onClientsChange(updatedClients);
    setRegisterTravelFundInput(toInputMoney(nextFund));
    setPaymentInfo(`Fondo de viaje actualizado para ${selectedClient.unitId}: ${formatCurrency(nextFund)}.`);
    setErrors([]);
  }


  function handleAutoFillToMonthEnd(): void {
    if (!selectedClient || !monthEndSuggestion) return;
    const amount = monthEndSuggestion.requiredWholeAmount;
    setForm((f) => ({ ...f, amountReceived: toInputMoney(amount) }));
    const resultingLabel = monthEndSuggestion.resultingNextDate ? formatDate(monthEndSuggestion.resultingNextDate) : "sin fecha";
    if (amount <= 0) {
      setAutoAmountInfo(`Ya esta cubierto hasta ${resultingLabel}.`);
      return;
    }
    setAutoAmountInfo(`Monto cargado: ${formatCurrency(amount)}. Quedara al dia hasta ${resultingLabel}.`);
  }

  function validate(): string[] {
    const errs: string[] = [];
    const takenFolios = buildTakenFolioSet(payments, pendingBankItems, pendingCardItems);
    if (!form.clientId) errs.push("Debes seleccionar un cliente.");
    const amount = parseFloat(form.amountReceived);
    if (!Number.isFinite(amount) || amount <= 0) errs.push("El monto recibido debe ser mayor a 0.");
    if (form.paymentMethod === "Efectivo" && !form.cashDeliveryStatus) {
      errs.push("Debes indicar si el dinero en efectivo ya fue entregado o está pendiente de entrega.");
    }
    if (form.paymentMethod === "Efectivo" && form.cashDeliveryStatus === "pending" && !hasCollectionDelta(form.collectionDelta)) errs.push(CASH_TEAM_REQUIRED_MESSAGE);
    if (form.paymentMethod === "Tarjeta") {
      const enteredFolios = extractFoliosFromReference(form.reference);
      if (enteredFolios.length > 0) {
        const duplicate = enteredFolios.find((folio) => takenFolios.has(folio));
        if (duplicate) errs.push(`El folio ${duplicate} ya fue utilizado.`);
      }
    }
    if (isBankPayment) {
      const enteredFolios = extractFoliosFromReference(form.reference);
      if (enteredFolios.length === 0) {
        errs.push("Debes indicar el folio/referencia para pagos bancarios.");
      } else {
        const duplicate = enteredFolios.find((folio) => takenFolios.has(folio));
        if (duplicate) errs.push(`El folio ${duplicate} ya fue utilizado.`);
      }
    }
    if (isDateClosed(operationalDateKey)) errs.push(`La caja de ${operationalDateKey} ya esta cerrada.`);
    if (!otherChargesRetentionCheckpointsReady) {
      errs.push(otherChargesRetentionCheckpointsError || "Espera mientras se comprueba el ultimo descuento de Otros cargos.");
    }
    return errs;
  }


  async function handleConfirmPayment(): Promise<boolean> {
    if (readOnly) return false;
    const validationErrors = validate();
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return false;
    }
    if (!selectedClient || !preview) return false;

    setErrors([]);
    setPaymentInfo("");
    const receiptNumber = await reserveReceiptNumber();
    const transaction = buildManualPaymentTransaction({
      clients,
      payments,
      selectedClient,
      form,
      manualOtherChargesInput,
      retentionByClient: otherChargesRetentionByClient,
      retentionCheckpoint: otherChargesRetentionCheckpointsByClient[selectedClient.id],
      operationalDateKey,
      overrideForcedOtherCharges: manualOverrideForcedOtherCharges,
      lateFeeSettings,
      receiptNumber,
      currentActor
    });
    const saved = await persistClientPaymentState(transaction.updatedClients, [...payments, transaction.payment]);
    if (!saved) {
      setErrors(["No se pudo guardar el pago en nube. No se aplicaron cambios."]);
      return false;
    }

    if (transaction.pendingCard) {
      replacePendingCardItems([...pendingCardItems, transaction.pendingCard]);
      setPaymentInfo(
        transaction.cardFolioWasEntered
          ? `Pago en tarjeta aplicado. Pendiente de conciliacion bancaria con folio ${transaction.cardFolio} para ${transaction.pendingCard.expectedSettlementDate}.`
          : `Pago en tarjeta aplicado con folio temporal ${transaction.cardFolio}. Debes corregirlo manana para conciliar con el CSV.`
      );
    }
    setForm({ clientId: "", dateApplied: operationalDateKey, paymentMethod: "Efectivo", cashDeliveryStatus: "", reference: "", amountReceived: "" });
    setManualOtherChargesInput({});
    setManualOverrideForcedOtherCharges(false);
    openHistoryAfterPayment(transaction.payment);
    return true;
  }

  function buildStateAfterDeletedPayments(deletedPayments: Payment[]): { updatedClients: Client[]; updatedPayments: Payment[] } {
    const deletedByClientId = new Map<string, Payment[]>();
    for (const payment of deletedPayments) {
      deletedByClientId.set(payment.clientId, [...(deletedByClientId.get(payment.clientId) ?? []), payment]);
    }
    const updatedClients = clients.map((c) => {
      const clientPayments = deletedByClientId.get(c.id);
      if (!clientPayments) return c;
      return clientPayments.reduce((current, payment) => payment.paymentContext === "provisional_rental"
        ? restoreProvisionalRentalPayment(current, payment)
        : ({
          ...current,
          balance: roundMoney(current.balance + payment.appliedToRent),
          advanceBalance: roundMoney(Math.max(0, (current.advanceBalance ?? 0) - (payment.advanceApplied ?? 0))),
          savings: roundMoney(Math.max(0, current.savings - payment.centavosAhorro)),
          installmentsRemaining: current.installmentsRemaining + getInstallmentsTotalInPayment(payment),
          installmentsPaid: Math.max(0, current.installmentsPaid - getInstallmentsTotalInPayment(payment)),
          fines: restoreFinesAfterDelete(current.fines, payment.finesApplied),
          tickets: restoreTicketsAfterDelete(current.tickets, payment.ticketsApplied),
          otherCharges: restoreOtherChargesAfterDelete(current.otherCharges, payment.otherChargesApplied)
        }), c);
    });
    const deletedIds = new Set(deletedPayments.map((payment) => payment.id));
    const updatedPayments = payments.filter((p) => !deletedIds.has(p.id));
    return { updatedClients, updatedPayments };
  }

  async function handleDeletePayment(payment: Payment): Promise<void> {
    if (readOnly || deleteInFlightRef.current) return;
    if (isDateClosed(payment.dateApplied)) {
      setErrors([`No se puede eliminar el recibo ${payment.receiptNumber}: la caja de ${payment.dateApplied} esta cerrada.`]);
      setDeleteTarget(null);
      return;
    }
    deleteInFlightRef.current = true;
    setIsDeletingPayments(true);
    try {
      const { updatedClients, updatedPayments } = buildStateAfterDeletedPayments([payment]);
      if (onDeletePayment) {
        const saved = await onDeletePayment(updatedClients, updatedPayments, payment.id, [payment]);
        if (!saved) {
          setErrors([`No se pudo eliminar el recibo ${payment.receiptNumber} en nube. Actualiza el historial y vuelve a intentar.`]);
          return;
        }
      } else {
        onClientsChange(updatedClients);
        onPaymentsChange(updatedPayments);
      }
      setDeleteTarget(null);
    } finally {
      deleteInFlightRef.current = false;
      setIsDeletingPayments(false);
    }
  }

  async function handleDeletePayments(selectedPayments: Payment[]): Promise<void> {
    if (readOnly || selectedPayments.length === 0 || deleteInFlightRef.current) return;
    const closedPayment = selectedPayments.find((payment) => isDateClosed(payment.dateApplied));
    if (closedPayment) {
      setErrors([`No se puede eliminar el recibo ${closedPayment.receiptNumber}: la caja de ${closedPayment.dateApplied} esta cerrada.`]);
      setBulkDeleteTargets([]);
      return;
    }
    deleteInFlightRef.current = true;
    setIsDeletingPayments(true);
    try {
      const { updatedClients, updatedPayments } = buildStateAfterDeletedPayments(selectedPayments);
      const deletedPaymentIds = selectedPayments.map((payment) => payment.id);
      if (onDeletePayments) {
        const saved = await onDeletePayments(updatedClients, updatedPayments, deletedPaymentIds, selectedPayments);
        if (!saved) {
          setErrors(["No se pudieron eliminar los recibos seleccionados en nube. Actualiza el historial y vuelve a intentar."]);
          return;
        }
      } else if (onDeletePayment && selectedPayments.length === 1) {
        const saved = await onDeletePayment(updatedClients, updatedPayments, selectedPayments[0].id, selectedPayments);
        if (!saved) {
          setErrors([`No se pudo eliminar el recibo ${selectedPayments[0].receiptNumber} en nube. Actualiza el historial y vuelve a intentar.`]);
          return;
        }
      } else {
        onClientsChange(updatedClients);
        onPaymentsChange(updatedPayments);
      }
      setBulkDeleteTargets([]);
    } finally {
      deleteInFlightRef.current = false;
      setIsDeletingPayments(false);
    }
  }




  const requiredCsvClosingDate = getLastClosableDateKey();
  const requiredCsvClosingDateValue = parseDateKey(requiredCsvClosingDate);
  const requiredCsvClosingLabel = requiredCsvClosingDateValue
    ? formatDate(requiredCsvClosingDateValue)
    : requiredCsvClosingDate;
  const isCsvImportBlocked = cashClosingCloudStatus !== "ready" || !isDateClosed(requiredCsvClosingDate);
  const csvImportBlockMessage = cashClosingCloudStatus === "loading"
    ? "Verificando el cierre de caja anterior..."
    : cashClosingCloudStatus === "error"
      ? "No se pudo verificar el cierre de caja anterior. Actualiza la app e intenta de nuevo."
      : !isDateClosed(requiredCsvClosingDate)
        ? `Debes hacer el cierre de caja del ${requiredCsvClosingLabel} antes de importar el CSV.`
        : "";

  async function handleQuickImportCSV(): Promise<void> {
    if (readOnly || isVerifyingCsvClosing || isPendingImporting) return;
    if (isCsvImportBlocked) {
      window.alert(csvImportBlockMessage);
      return;
    }
    setIsVerifyingCsvClosing(true);
    try {
      const isStillClosed = await verifyDateClosedInCloud(requiredCsvClosingDate);
      if (!isStillClosed) {
        const message = `Debes hacer el cierre de caja del ${requiredCsvClosingLabel} antes de importar el CSV.`;
        window.alert(message);
        selectPaymentTab("cash");
        return;
      }
      selectPaymentTab("pending");
      await handleImportBankCSV();
    } catch (error) {
      console.error("No se pudo verificar el cierre anterior antes de importar el CSV.", error);
      window.alert("No se pudo verificar el cierre de caja anterior. Actualiza la app e intenta de nuevo.");
    } finally {
      setIsVerifyingCsvClosing(false);
    }
  }

  const getPendingSimilarity = useCallback(
    (item: PendingBankItem) => getPendingSimilaritySignals(item, notifiedPayments, activeClients),
    [activeClients, notifiedPayments]
  );

  const getPendingPreview = useCallback(
    (item: PendingBankItem, client: Client | null) => buildPendingBankPreview(item, client, {
      payments,
      retentionByClient: otherChargesRetentionByClient,
      retentionCheckpointsByClient: otherChargesRetentionCheckpointsByClient,
      operationalDate,
      lateFeeSettings
    }),
    [lateFeeSettings, operationalDate, otherChargesRetentionByClient, otherChargesRetentionCheckpointsByClient, payments]
  );


  return (
    <div className="page-inner payments-page">
      <PaymentsTabs
        activeTab={activePaymentTab}
        onSelect={selectPaymentTab}
        onImportCsv={() => { void handleQuickImportCSV(); }}
        isImportingCsv={isPendingImporting || isVerifyingCsvClosing}
        isCsvImportBlocked={isCsvImportBlocked}
        csvImportBlockMessage={csvImportBlockMessage}
        readOnly={readOnly}
      />

      {!readOnly && (
      <>
        {/* -- Payment form -- */}
        <CashClosingPanel
        cashSectionRef={cashSectionRef}
        isCashClosingOpen={isCashClosingOpen}
        cashClosingActor={cashClosingActor}
        setCashClosingActor={setCashClosingActor}
        cashClosingDate={cashClosingDate}
        setCashClosingDate={setCashClosingDate}
        operationalDateKey={operationalDateKey}
        handleCloseCashForDate={handleCloseCashForDate}
        isClosingCash={isClosingCash}
        cashClosingInfo={cashClosingInfo}
        cashClosingError={cashClosingError}
        isHistoryLoading={!cashHistoryReady}
        lastCloseReport={lastCloseReport}
        cashClosings={cashClosings}
        cashClosingAudit={cashClosingAudit}
        chargeRuns={chargeRuns}
        openReopenDialog={openReopenDialog}
        />

        <RegisterPaymentPanel
        registerSectionRef={registerSectionRef}
        isRegisterOpen={isRegisterOpen}
        selectedClient={selectedClient}
        handleClearClient={handleClearClient}
        searchRef={searchRef}
        clientSearch={clientSearch}
        setClientSearch={setClientSearch}
        dropdownOpen={dropdownOpen}
        setDropdownOpen={setDropdownOpen}
        filteredClients={filteredClients}
        handleSelectClient={handleSelectClient}
        registerTravelFundInput={registerTravelFundInput}
        setRegisterTravelFundInput={setRegisterTravelFundInput}
        handleSaveSelectedClientTravelFund={handleSaveSelectedClientTravelFund}
        operationalDateKey={operationalDateKey}
        form={form}
        setForm={setForm}
        isBankPayment={isBankPayment}
        isCardPayment={isCardPayment}
        monthEndSuggestion={monthEndSuggestion}
        handleAutoFillToMonthEnd={handleAutoFillToMonthEnd}
        autoAmountInfo={autoAmountInfo}
        setAutoAmountInfo={setAutoAmountInfo}
        isZeroBalance={isZeroBalance}
        isForcedOtherChargesRuleClient={isForcedOtherChargesRuleClient}
        isForcedOtherChargesRuleActive={isForcedOtherChargesRuleActive}
        selectedClientRetentionConfig={selectedClientRetentionConfig}
        lateFeeSettings={lateFeeSettings}
        setManualOverrideForcedOtherCharges={setManualOverrideForcedOtherCharges}
        manualOtherChargesInput={manualOtherChargesInput}
        setManualOtherChargesInput={setManualOtherChargesInput}
        preview={preview}
        previewAdvanceLetterLabel={previewAdvanceLetterLabel}
        projectedNextChargeDate={projectedNextChargeDate}
        errors={errors}
        paymentInfo={paymentInfo}
        handleConfirmPaymentClick={handleConfirmPaymentClick}
        isDateClosed={isDateClosed}
        isConfirmingPayment={isConfirmingPayment}
        />

        <NotifiedPaymentsPanel
        notifiedSectionRef={notifiedSectionRef}
        isNotifiedOpen={isNotifiedOpen}
        notifiedForm={notifiedForm}
        setNotifiedForm={setNotifiedForm}
        notifiedClientMatch={notifiedClientMatch}
        notifiedErrors={notifiedErrors}
        notifiedSavingId={notifiedSavingId}
        handleAddNotifiedPayment={handleAddNotifiedPayment}
        notifiedUntilNoonOnly={notifiedUntilNoonOnly}
        setNotifiedUntilNoonOnly={setNotifiedUntilNoonOnly}
        notifiedRowsFiltered={notifiedRowsFiltered}
        routeReviewRows={routeReviewRows}
        routeReviewError={routeReviewError}
        handleSortNotified={handleSortNotified}
        notifiedSortField={notifiedSortField}
        notifiedSortDirection={notifiedSortDirection}
        clients={clients}
        editingNotifiedId={editingNotifiedId}
        editingNotifiedForm={editingNotifiedForm}
        setEditingNotifiedForm={setEditingNotifiedForm}
        editingNotifiedClientMatch={editingNotifiedClientMatch}
        handleSaveEditNotified={handleSaveEditNotified}
        handleCancelEditNotified={handleCancelEditNotified}
        handleStartEditNotified={handleStartEditNotified}
        handleDeleteNotifiedPayment={handleDeleteNotifiedPayment}
        handleDeleteNotifiedPayments={handleDeleteNotifiedPayments}
        />

        <PendingCardsPanel
        pendingCardSectionRef={pendingCardSectionRef}
        isCardPendingOpen={isCardPendingOpen}
        cardPendingMessage={cardPendingMessage}
        pendingCardItems={pendingCardItems}
        bulkPendingCardFolio={bulkPendingCardFolio}
        setBulkPendingCardFolio={setBulkPendingCardFolio}
        handleApplyFolioToAllPendingCards={handleApplyFolioToAllPendingCards}
        editingPendingCardId={editingPendingCardId}
        editingPendingCardForm={editingPendingCardForm}
        setEditingPendingCardForm={setEditingPendingCardForm}
        handleSaveEditPendingCard={handleSaveEditPendingCard}
        handleCancelEditPendingCard={handleCancelEditPendingCard}
        handleGeneratePendingCardReceipt={handleGeneratePendingCardReceipt}
        handleStartEditPendingCard={handleStartEditPendingCard}
        handleRemovePendingCard={handleRemovePendingCard}
        />

        {/* -- Pending bank items -- */}
        {isPendingOpen && !paymentAudit.ready && (
          <section className="panel" role={paymentAudit.error ? "alert" : "status"} ref={pendingSectionRef}>
            <p className="hint">{paymentAudit.error || "Cargando auditoria de pagos..."}</p>
            {paymentAudit.error && <button type="button" className="button ghost" onClick={paymentAudit.retry}>Volver a intentar</button>}
          </section>
        )}
        <PendingBankPanel
        pendingSectionRef={pendingSectionRef}
        isPendingOpen={isPendingOpen && paymentAudit.ready}
        pendingBankItems={pendingBankItems}
        pendingImportError={pendingImportError}
        pendingErrors={errors}
        clients={clients}
        activeClients={activeClients}
        getSimilaritySignals={getPendingSimilarity}
        getPendingBankPreview={getPendingPreview}
        isPendingImporting={isPendingImporting}
        bulkPendingApplyingCount={bulkPendingApplyingCount}
        insuranceForwardingCount={insuranceForwardingCount}
        handleApplyAllAssigned={handleApplyAllAssigned}
        handleDismissAllPending={handleDismissAllPending}
        pendingClassifyTarget={pendingClassifyTarget}
        handleOpenClassify={handleOpenClassify}
        handlePendingUnitChange={handlePendingUnitChange}
        pendingTravelFundInputByFolio={pendingTravelFundInputByFolio}
        setPendingTravelFundInputByFolio={setPendingTravelFundInputByFolio}
        handleSavePendingClientTravelFund={handleSavePendingClientTravelFund}
        pendingApplyingFolio={pendingApplyingFolio}
        isPendingClassifySaving={isPendingClassifySaving}
        handleQuickApply={handleQuickApply}
        handleDismissPending={handleDismissPending}
        handleSendPendingToInsurance={handleSendPendingToInsurance}
        renderPendingInlineReview={renderPendingInlineReview}
        />
      </>
      )}
      <DailyIncomePanel
        sectionRef={incomeSectionRef}
        isOpen={isIncomeOpen}
        payments={payments}
        bankRules={bankRules}
        onPaymentsChange={onPaymentsChange}
        currentActor={currentActor}
        readOnly={readOnly}
        isPaymentHistoryLoaded={isPaymentHistoryLoaded}
        routeDeltaByReportId={routeDeltaByReportId}
        onRefreshPayments={onRefreshPayments}
      />
      <PaymentHistoryPanel
        historySectionRef={historySectionRef}
        isHistoryOpen={isHistoryOpen}
        activeClients={activeClients}
        payments={payments}
        dataOwnerUserId={dataOwnerUserId}
        operationalDateKey={operationalDateKey}
        onPaymentsChange={readOnly ? () => undefined : onPaymentsChange}
        isPaymentHistoryLoaded={isPaymentHistoryLoaded}
        onRefreshPayments={onRefreshPayments}
        isDateClosed={isDateClosed}
        getGroupCode={extractGroupCodeFromUnit}
        focusRequest={historyFocusRequest}
        onPreviewPayment={(payment, accountClient) => setHistoryPreview({ payment, accountClient })}
        onDeletePayment={readOnly ? undefined : setDeleteTarget}
        onDeletePayments={readOnly ? undefined : setBulkDeleteTargets}
        readOnly={readOnly}
      />

      <PaymentPreviewDialog
        payment={historyPreview?.payment ?? null}
        accountClient={historyPreview?.accountClient}
        onClose={() => setHistoryPreview(null)}
      />

      {!readOnly && <ReopenCashDialog
        date={reopenTargetDate}
        reason={reopenReason}
        setReason={setReopenReason}
        onCancel={() => setReopenTargetDate(null)}
        onConfirm={() => void handleConfirmReopen()}
      />}

      {!readOnly && <DeletePaymentDialog
        payment={deleteTarget}
        isDateClosed={isDateClosed}
        isDeleting={isDeletingPayments}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(payment) => void handleDeletePayment(payment)}
      />}
      {!readOnly && <DeletePaymentsDialog
        payments={bulkDeleteTargets}
        isDateClosed={isDateClosed}
        isDeleting={isDeletingPayments}
        onCancel={() => setBulkDeleteTargets([])}
        onConfirm={(selectedPayments) => void handleDeletePayments(selectedPayments)}
      />}
    </div>
  );
}
