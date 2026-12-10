import { useEffect, useRef, useState } from "react";
import { formatCurrency } from "../../format";
import { forwardBankItemsToInsurance, reserveCloudReceiptNumbers } from "../../cloudData";
import { isSupabaseOnlyMode } from "../../persistenceMode";
import {
  loadManualBankAssignmentAudit,
  loadManualBankAssignmentAuditFromIndexedDb,
  saveManualBankAssignmentAudit
} from "../../storage";
import type {
  BankRule,
  Client,
  LateFeeSettings,
  ManualBankAssignmentAudit,
  OtherChargesRetentionByClient,
  OtherChargesRetentionCheckpointsByClient,
  Payment,
  PendingBankItem,
  PendingCardItem
} from "../../types";
import type { NotifiedPayment } from "./paymentTypes";
import { importBankCsv } from "./bankCsvImport";
import { extractFoliosFromReference, isNotifiedCandidateMatch, normalizeFolioToken, removeOneMatchingNotified } from "./bankPaymentRules";
import { buildPendingPaymentApplication, buildTakenFolioSet } from "./pendingBankRules";
import { getPaymentSaveErrorMessage } from "./paymentPersistenceErrors";
import { roundMoney } from "./paymentRules";

type Options = {
  manualAssignmentAuditReady?: boolean;
  clients: Client[];
  activeClients: Client[];
  bankRules: BankRule[];
  payments: Payment[];
  pendingBankItems: PendingBankItem[];
  pendingCardItems: PendingCardItem[];
  notifiedPayments: NotifiedPayment[];
  retentionByClient: OtherChargesRetentionByClient;
  retentionCheckpointsByClient?: OtherChargesRetentionCheckpointsByClient;
  lateFeeSettings?: LateFeeSettings;
  operationalDateKey: string;
  currentActor: string;
  dataOwnerUserId?: string | null;
  replacePendingBankItems: (items: PendingBankItem[]) => void;
  replaceNotifiedPayments: (items: NotifiedPayment[]) => void;
  persistClientPaymentState: (clients: Client[], payments: Payment[]) => Promise<boolean>;
  reserveReceiptNumber: () => Promise<string>;
  finalizePayment: (payment: Payment) => void;
  setErrors: (errors: string[]) => void;
  pendingImportError: string;
  setPendingImportError: (message: string) => void;
  openPendingPanel: () => void;
  onClientsChange: (clients: Client[]) => void;
};

export default function usePendingBankWorkflow(options: Options) {
  const {
    manualAssignmentAuditReady = true,
    clients,
    activeClients,
    bankRules,
    payments,
    pendingBankItems,
    pendingCardItems,
    notifiedPayments,
    retentionByClient,
    retentionCheckpointsByClient,
    lateFeeSettings,
    operationalDateKey,
    currentActor,
    dataOwnerUserId,
    replacePendingBankItems,
    replaceNotifiedPayments,
    persistClientPaymentState,
    reserveReceiptNumber,
    finalizePayment,
    setErrors,
    setPendingImportError,
    openPendingPanel,
    onClientsChange
  } = options;
  const [pendingClassifyTarget, setPendingClassifyTarget] = useState<PendingBankItem | null>(null);
  const [pendingClassifyClientId, setPendingClassifyClientId] = useState("");
  const [pendingClassifyError, setPendingClassifyError] = useState("");
  const [isPendingClassifySaving, setIsPendingClassifySaving] = useState(false);
  const [pendingApplyingFolio, setPendingApplyingFolio] = useState<string | null>(null);
  const [pendingOtherChargesInput, setPendingOtherChargesInput] = useState<Record<string, string>>({});
  const [pendingManualOverrideForcedOtherCharges, setPendingManualOverrideForcedOtherCharges] = useState(false);
  const [manualAssignmentAudit, setManualAssignmentAudit] = useState<ManualBankAssignmentAudit[]>(() => dataOwnerUserId ? [] : loadManualBankAssignmentAudit());
  const [auditLoadedFor, setAuditLoadedFor] = useState<string | null>(null);
  const [pendingTravelFundInputByFolio, setPendingTravelFundInputByFolio] = useState<Record<string, string>>({});
  const [isPendingImporting, setIsPendingImporting] = useState(false);
  const [bulkPendingApplyingCount, setBulkPendingApplyingCount] = useState(0);
  const [insuranceForwardingCount, setInsuranceForwardingCount] = useState(0);
  const isBulkPendingApplyingRef = useRef(false);

  function attachNotifiedRouteMetadata(payment: Payment, item: PendingBankItem, clientId: string): void {
    const notice = notifiedPayments.find((candidate) => (
      isNotifiedCandidateMatch(candidate, clientId, item.amountReceived, item.dateApplied)
    ));
    if (!notice?.collectionTeam) return;
    payment.collectionTeam = notice.collectionTeam;
    payment.incomeComment = `Cobro en Ruta · Equipo ${notice.collectionTeam}`;
  }

  useEffect(() => {
    setAuditLoadedFor(null);
    if (!manualAssignmentAuditReady) return;
    let cancelled = false;
    void loadManualBankAssignmentAuditFromIndexedDb()
      .then((items) => {
        if (cancelled) return;
        if (dataOwnerUserId || items.length > 0) setManualAssignmentAudit(items);
        setAuditLoadedFor(dataOwnerUserId ?? "local");
      })
      .catch((error) => console.error("No se pudo cargar auditoria manual desde IndexedDB.", error));
    return () => {
      cancelled = true;
    };
  }, [manualAssignmentAuditReady, dataOwnerUserId]);

  async function processBankCSV(text: string): Promise<void> {
    const result = await importBankCsv(text, {
      clients: activeClients,
      bankRules,
      payments,
      pendingItems: pendingBankItems,
      notifiedPayments,
      operationalDateKey,
      dataOwnerUserId
    });
    if (result.error) {
      setPendingImportError(result.error);
      return;
    }
    if (result.items.length > 0) {
      replacePendingBankItems([...pendingBankItems, ...result.items]);
      openPendingPanel();
    }
    setPendingImportError(result.message);
  }

  async function handleImportBankCSV(): Promise<void> {
    if (isPendingImporting) return;
    setPendingImportError("");
    setIsPendingImporting(true);
    try {
      const picker = window as unknown as Window & {
        showOpenFilePicker: (options: object) => Promise<FileSystemFileHandle[]>;
      };
      const [fileHandle] = await picker.showOpenFilePicker({
        types: [{
          description: "Movimientos del banco (CSV)",
          accept: { "text/csv": [".csv"], "text/plain": [".csv", ".txt"] }
        }],
        multiple: false
      });
      await processBankCSV(await (await fileHandle.getFile()).text());
    } catch (error) {
      if ((error as { name?: string }).name === "AbortError") return;
      setPendingImportError("Error al leer el archivo CSV. Verifica que sea el archivo de movimientos del banco.");
    } finally {
      setIsPendingImporting(false);
    }
  }

  function handleOpenClassify(item: PendingBankItem): void {
    if (pendingClassifyTarget?.folio === item.folio) {
      setPendingClassifyTarget(null);
      setPendingClassifyError("");
      setPendingManualOverrideForcedOtherCharges(false);
      return;
    }
    setPendingClassifyError("");
    setIsPendingClassifySaving(false);
    setPendingClassifyTarget(item);
    setPendingManualOverrideForcedOtherCharges(false);
    setPendingClassifyClientId(item.suggestedClientId ?? "");
    setPendingOtherChargesInput({});
  }

  function handleDismissPending(folio: string): void {
    replacePendingBankItems(pendingBankItems.filter((item) => item.folio !== folio));
  }

  function handleDismissAllPending(): void {
    if (pendingBankItems.length === 0) return;
    if (!window.confirm(`Vas a ignorar ${pendingBankItems.length} pendiente(s) del banco. Esta accion no se puede deshacer.`)) return;
    replacePendingBankItems([]);
    setPendingClassifyTarget(null);
    setPendingImportError(`Se ignoraron ${pendingBankItems.length} pendiente(s) del banco.`);
  }

  async function handleSendPendingToInsurance(items: PendingBankItem[]): Promise<void> {
    if (insuranceForwardingCount > 0 || items.length === 0) return;
    if (!dataOwnerUserId) {
      setErrors(["La integración con Seguros requiere conexión con la nube."]);
      return;
    }
    const selectedFolios = new Set(items.map((item) => normalizeFolioToken(item.folio)));
    const selectedItems = pendingBankItems.filter((item) => selectedFolios.has(normalizeFolioToken(item.folio)));
    if (selectedItems.length !== selectedFolios.size) {
      setErrors(["Uno de los movimientos seleccionados ya cambió. Actualiza la lista e intenta nuevamente."]);
      return;
    }
    const total = roundMoney(selectedItems.reduce((sum, item) => sum + item.amountReceived, 0));
    const confirmed = window.confirm(
      `Vas a enviar ${selectedItems.length} movimiento(s) por ${formatCurrency(total)} a Seguros. `
      + "No se aplicarán a clientes ni generarán recibos. ¿Deseas continuar?"
    );
    if (!confirmed) return;
    setErrors([]);
    setInsuranceForwardingCount(selectedItems.length);
    try {
      await forwardBankItemsToInsurance(dataOwnerUserId, selectedItems, currentActor);
      replacePendingBankItems(pendingBankItems.filter((item) => !selectedFolios.has(normalizeFolioToken(item.folio))));
      window.dispatchEvent(new Event("cobrapp:insurance-bank-updated"));
      setPendingImportError(
        `${selectedItems.length} movimiento(s) enviado(s) a Seguros por ${formatCurrency(total)}. `
        + "No se modificó el saldo de ningún cliente."
      );
    } catch (error) {
      console.error("No se pudieron enviar los movimientos bancarios a Seguros.", error);
      const errorRecord = typeof error === "object" && error !== null
        ? error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
        : null;
      const technicalMessage = [errorRecord?.message, errorRecord?.details, errorRecord?.hint]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0);
      const message = error instanceof Error && error.message.trim()
        ? error.message
        : technicalMessage ?? "No se pudieron enviar los movimientos a Seguros.";
      setErrors([message]);
    } finally {
      setInsuranceForwardingCount(0);
    }
  }

  function handlePendingUnitChange(item: PendingBankItem, nextClientId: string): void {
    if (!manualAssignmentAuditReady || auditLoadedFor !== (dataOwnerUserId ?? "local")) {
      setErrors(["Espera a que termine de cargar la auditoria antes de cambiar la asignacion."]);
      return;
    }
    const previous = item.suggestedClientId ? clients.find((client) => client.id === item.suggestedClientId) ?? null : null;
    const selected = clients.find((client) => client.id === nextClientId) ?? null;
    replacePendingBankItems(pendingBankItems.map((row) => row.folio === item.folio
      ? {
          ...row,
          suggestedClientId: selected?.id,
          suggestedClientName: selected?.name
        }
      : row
    ));
    if (previous?.id === selected?.id) return;
    const event: ManualBankAssignmentAudit = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      folio: item.folio,
      accountNumber: item.accountNumber,
      mappedGroup: item.mappedGroup,
      previousClientId: previous?.id,
      previousClientUnit: previous?.unitId,
      previousClientName: previous?.name,
      nextClientId: selected?.id,
      nextClientUnit: selected?.unitId,
      nextClientName: selected?.name,
      reason: "Asignacion manual desde pendientes"
    };
    const nextAudit = [event, ...manualAssignmentAudit];
    setManualAssignmentAudit(nextAudit);
    saveManualBankAssignmentAudit(nextAudit);
  }

  async function applyPendingItem(item: PendingBankItem, client: Client, reservedReceipt?: string, paymentHistory: Payment[] = payments) {
    const receiptNumber = reservedReceipt ?? (
      dataOwnerUserId && isSupabaseOnlyMode ? "" : await reserveReceiptNumber()
    );
    return buildPendingPaymentApplication(item, client, {
      payments: paymentHistory,
      retentionByClient,
      retentionCheckpointsByClient,
      lateFeeSettings,
      receiptNumber,
      createdBy: currentActor,
      referenceTag: "AUTO-ALTA-SIMILITUD"
    });
  }

  async function handleConfirmClassify(): Promise<void> {
    if (isPendingClassifySaving) return;
    if (!pendingClassifyTarget || !pendingClassifyClientId) {
      setPendingClassifyError("Selecciona un cliente antes de confirmar el pago.");
      return;
    }
    setPendingClassifyError("");
    setErrors([]);
    setIsPendingClassifySaving(true);
    try {
      const client = clients.find((candidate) => candidate.id === pendingClassifyClientId);
      if (!client) {
        setPendingClassifyError("El cliente seleccionado ya no está disponible. Selecciónalo nuevamente.");
        return;
      }
      const folio = normalizeFolioToken(pendingClassifyTarget.folio);
      const takenFolios = buildTakenFolioSet(payments, pendingBankItems, pendingCardItems, {
        excludePendingBankFolios: new Set([folio])
      });
      if (takenFolios.has(folio)) {
        setPendingClassifyError(`No se puede registrar el folio ${folio}: ya fue utilizado.`);
        return;
      }
      const receiptNumber = dataOwnerUserId && isSupabaseOnlyMode ? "" : await reserveReceiptNumber();
      const { updatedClient, payment } = buildPendingPaymentApplication(pendingClassifyTarget, client, {
        payments,
        retentionByClient,
        retentionCheckpointsByClient,
        lateFeeSettings,
        receiptNumber,
        createdBy: currentActor,
        referenceTag: "CLASIFICADO-MANUAL",
        manualOtherChargesInput: pendingOtherChargesInput,
        allowManualOverrideForForcedRule: pendingManualOverrideForcedOtherCharges
      });
      attachNotifiedRouteMetadata(payment, pendingClassifyTarget, client.id);
      const updatedClients = clients.map((candidate) => candidate.id === updatedClient.id ? updatedClient : candidate);
      if (!await persistClientPaymentState(updatedClients, [...payments, payment])) {
        setPendingClassifyError("No se pudo guardar el pago. No se aplicaron cambios.");
        return;
      }
      replaceNotifiedPayments(removeOneMatchingNotified(
        notifiedPayments,
        client.id,
        pendingClassifyTarget.amountReceived,
        pendingClassifyTarget.dateApplied
      ));
      replacePendingBankItems(pendingBankItems.filter((item) => item.folio !== pendingClassifyTarget.folio));
      setPendingClassifyTarget(null);
      setPendingManualOverrideForcedOtherCharges(false);
      finalizePayment(payment);
      setPendingImportError(`Pago ${pendingClassifyTarget.folio} aplicado a ${client.unitId} - ${client.name}.`);
    } catch (error) {
      console.error("No se pudo confirmar el pago bancario clasificado.", error);
      setPendingClassifyError(getPaymentSaveErrorMessage(error));
    } finally {
      setIsPendingClassifySaving(false);
    }
  }

  async function handleQuickApply(item: PendingBankItem): Promise<void> {
    if (!item.suggestedClientId || pendingApplyingFolio) return;
    setErrors([]);
    setPendingApplyingFolio(item.folio);
    try {
      const client = clients.find((candidate) => candidate.id === item.suggestedClientId);
      if (!client) return;
      const folio = normalizeFolioToken(item.folio);
      if (buildTakenFolioSet(payments, pendingBankItems, pendingCardItems, {
        excludePendingBankFolios: new Set([folio])
      }).has(folio)) {
        setErrors([`No se puede registrar el folio ${folio}: ya fue utilizado.`]);
        return;
      }
      const { updatedClient, payment } = await applyPendingItem(item, client);
      attachNotifiedRouteMetadata(payment, item, client.id);
      const updatedClients = clients.map((candidate) => candidate.id === updatedClient.id ? updatedClient : candidate);
      if (!await persistClientPaymentState(updatedClients, [...payments, payment])) {
        setErrors(["No se pudo guardar el pago en nube. No se aplicaron cambios."]);
        return;
      }
      finalizePayment(payment);
      replaceNotifiedPayments(removeOneMatchingNotified(notifiedPayments, client.id, item.amountReceived, item.dateApplied));
      replacePendingBankItems(pendingBankItems.filter((candidate) => candidate.folio !== item.folio));
      setPendingImportError(`Pago ${item.folio} aplicado a ${client.unitId} - ${client.name}.`);
    } catch (error) {
      console.error("No se pudo aplicar el pago bancario pendiente.", error);
      setErrors([getPaymentSaveErrorMessage(error)]);
    } finally {
      setPendingApplyingFolio(null);
    }
  }

  async function handleApplyAllAssigned(): Promise<void> {
    if (isBulkPendingApplyingRef.current) return;
    const clientIds = new Set(clients.map((client) => client.id));
    const candidates = pendingBankItems.filter((item) =>
      !!item.suggestedClientId && clientIds.has(item.suggestedClientId)
    );
    if (candidates.length === 0) return;
    isBulkPendingApplyingRef.current = true;
    setErrors([]);
    setBulkPendingApplyingCount(candidates.length);
    try {
      const updatedClients = new Map(clients.map((client) => [client.id, { ...client }]));
      const newPayments: Payment[] = [];
      const receipts = dataOwnerUserId && !isSupabaseOnlyMode
        ? await reserveCloudReceiptNumbers(dataOwnerUserId, candidates.length)
        : [];
      const candidateFolios = new Set(candidates.map((item) => normalizeFolioToken(item.folio)).filter(Boolean));
      const usedFolios = buildTakenFolioSet(payments, pendingBankItems, pendingCardItems, {
        excludePendingBankFolios: candidateFolios
      });
      let skipped = 0;
      for (const [index, item] of candidates.entries()) {
        const folio = normalizeFolioToken(item.folio);
        if (usedFolios.has(folio)) {
          skipped += 1;
          continue;
        }
        const client = updatedClients.get(item.suggestedClientId ?? "");
        if (!client) continue;
        const result = await applyPendingItem(item, client, receipts[index], [...payments, ...newPayments]);
        attachNotifiedRouteMetadata(result.payment, item, client.id);
        updatedClients.set(result.updatedClient.id, result.updatedClient);
        newPayments.push(result.payment);
        usedFolios.add(folio);
      }
      if (newPayments.length === 0) {
        if (skipped > 0) setErrors([`No se aplicaron pagos en lote: ${skipped} folio(s) ya existian.`]);
        return;
      }
      if (skipped > 0) setErrors([`Se omitieron ${skipped} pago(s) en lote porque su folio ya existia.`]);
      const appliedFolios = new Set(newPayments.flatMap((payment) => extractFoliosFromReference(payment.reference ?? "")));
      if (!await persistClientPaymentState([...updatedClients.values()], [...payments, ...newPayments])) {
        setErrors(["No se pudo guardar pagos en nube. No se aplicaron cambios."]);
        return;
      }
      newPayments.forEach(finalizePayment);
      let remainingNotified = [...notifiedPayments];
      for (const item of candidates) {
        if (!item.suggestedClientId || !appliedFolios.has(normalizeFolioToken(item.folio))) continue;
        remainingNotified = removeOneMatchingNotified(
          remainingNotified,
          item.suggestedClientId,
          item.amountReceived,
          item.dateApplied
        );
      }
      replaceNotifiedPayments(remainingNotified);
      replacePendingBankItems(pendingBankItems.filter((item) => !appliedFolios.has(normalizeFolioToken(item.folio))));
    } catch (error) {
      setErrors([getPaymentSaveErrorMessage(error)]);
    } finally {
      isBulkPendingApplyingRef.current = false;
      setBulkPendingApplyingCount(0);
    }
  }

  function handleSavePendingClientTravelFund(client: Client, folio: string): void {
    const amount = Number.parseFloat(pendingTravelFundInputByFolio[folio] ?? "");
    if (!Number.isFinite(amount) || amount < 0) {
      setPendingImportError("El fondo de viaje debe ser un numero valido mayor o igual a 0.");
      return;
    }
    const nextFund = roundMoney(Math.max(0, amount));
    onClientsChange(clients.map((row) => row.id === client.id ? { ...row, travelFundBalance: nextFund } : row));
    setPendingImportError(`Fondo de viaje actualizado para ${client.unitId}: ${formatCurrency(nextFund)}.`);
  }

  return {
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
  };
}
