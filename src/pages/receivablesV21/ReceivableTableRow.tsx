import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { useManagementDraftSection } from "./ManagementDraftGate";
import { inlineComputedStylesForCanvas } from "../../canvasExportStyles";
import { formatCurrency, formatDate } from "../../format";
import { InstallmentConceptBadge } from "../../components/InstallmentConceptBadge";
import { PLAN_LABEL, STATE_LABEL, WEEKDAY_LABEL, type ReceivableRow } from "../../receivablesV21";
import type {
  CollectionStatus,
  CollectionStatusRecord,
  DailyContactCloudAttempts,
  DailyContactResult,
  DailyContactSaveStates,
  DailyContactShift,
  OperationalReviewCheck,
  FieldManagementType,
  RouteUrgency
} from "./receivablesTypes";
import {
  COLLECTION_CUT_OPTIONS,
  DAILY_CONTACT_SHIFT_OPTIONS,
  DAILY_COLLECTION_STATUS_OPTIONS,
  ROUTE_ASSIGNMENT_OPTIONS,
  ROUTE_COLLECTION_STATUS_OPTIONS,
  ROUTE_URGENCY_OPTIONS,
  COLLECTION_STATUS_HELP,
  COLLECTION_STATUS_OPTIONS,
  CONTACT_TIME_OPTIONS,
  clientOperationalStatusLabel,
  clientOperationalStatusTone,
  currentDailyContactShift,
  normalizeContactTime,
  normalizeRouteAssignment,
  overdueInstallmentsText,
  shouldDefaultToCovered,
  stateToneClass,
  type CollectionClosureItem,
  type CollectionCutKey,
  type ReceivablesWorkflowTab
} from "./receivablesPageRules";
import { expectedPaymentAlertForRow } from "./receivablePaymentAlerts";
import type { ReceivableRiskSignal } from "./receivableRiskSignals";
import type { ClientTenureProfile } from "./receivablesPriority";
import { ClientTenureTrafficLight } from "./ClientTenureTrafficLight";
import { resolveDailyContactAttempts, type ClientPaymentToday } from "./collectionContactSummary";
import type { WeeklyRentSummary } from "./weeklyRentSummary";
import { WeeklyRentProgress } from "./WeeklyRentProgress";
import { operationalReviewProgress } from "./operationalReview";
import { ReceivablePaymentHistory } from "./ReceivablePaymentHistory";
import type { Payment } from "../../types";
import "./receivablesWorkspace.css";
import type { ContactShiftAccess } from "./contactShiftAccess";
import type { CollectionRequirement } from "./periodCommitment";
import { SundayReservationPanel, useSundayUnitReservation } from "./SundayUnitReservations";

type Props = {
  otherChargesRetention?: import("../../types").OtherChargesRetentionConfig;
  collectionRequirement?: CollectionRequirement;
  dataOwnerUserId?: string | null;
  historyPayments?: Payment[];
  isPaymentHistoryLoaded?: boolean;
  row: ReceivableRow;
  riskSignals: ReceivableRiskSignal[];
  statusRecord?: CollectionStatusRecord;
  operationalStatus: string;
  tenureLabel: string;
  clientTenureProfile?: ClientTenureProfile;
  paymentToday?: ClientPaymentToday;
  weeklyRentSummary?: WeeklyRentSummary;
  paymentsTodayReady?: boolean;
  todayDateKey: string;
  now: Date;
  isTodayCollectionClosed: boolean;
  workflowTab: ReceivablesWorkflowTab;
  collectionCutItems: Partial<Record<CollectionCutKey, CollectionClosureItem>>;
  visibleCutKey: CollectionCutKey | "all";
  whatsAppMessage: string;
  whatsAppGroupRows?: ReceivableRow[];
  statementGroupRows?: ReceivableRow[];
  onSelectDetail: (row: ReceivableRow) => void;
  onEditUnitStatus?: (row: ReceivableRow) => void;
  onCollectionCutStatusChange: (cutKey: CollectionCutKey, clientId: string, nextStatus: string) => void;
  onCollectionCutCommentChange: (cutKey: CollectionCutKey, clientId: string, value: string) => void;
  onRouteTagChange: (clientId: string, tagged: boolean) => boolean | Promise<boolean>;
  onRouteManagementTypeChange: (clientId: string, value: FieldManagementType) => void;
  onRouteManagementCommentChange: (clientId: string, value: string) => void;
  onRouteAssignmentChange: (clientId: string, value: string) => void;
  onRouteUrgencyChange: (clientId: string, value: RouteUrgency) => void;
  onRouteReleaseAmountChange: (clientId: string, value: string) => void;
  onWhatsAppMessageSent: (clientId: string, message: string) => void;
  onSupportNoteChange: (clientId: string, value: string) => void;
  onContactTimeChange: (clientId: string, value: string) => void;
  onPersistPendingChanges: () => void;
  dailyContactCloudAttempts?: DailyContactCloudAttempts;
  dailyContactSaveStates?: DailyContactSaveStates;
  contactShiftAccess?: ContactShiftAccess;
  onDailyContactAttemptChange: (clientId: string, shift: DailyContactShift, result: DailyContactResult | "pending") => void;
  onOperationalReviewChange: (clientId: string, operationalStatus: string, check: OperationalReviewCheck, checked: boolean) => void;
  onOpenRoutePreparation: (clientId: string) => void;
  onOpenRoute: () => void;
  onNextUnit?: () => void;
  unitNavigation?: ReactNode;
};

type RoutePreparationDraft = {
  releaseAmount: string;
  routeAssignment: string;
  managementType: FieldManagementType;
  urgency: RouteUrgency;
  comment: string;
};

function safeFilenamePart(value: string): string {
  return value.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "cliente";
}

const STATEMENT_SUGGESTION_WINDOW_MS = 24 * 60 * 60 * 1000;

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

function formatElapsedDaysSince(value: string | null | undefined, now: Date): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const elapsedMs = Math.max(0, now.getTime() - date.getTime());
  const elapsedDays = Math.floor(elapsedMs / STATEMENT_SUGGESTION_WINDOW_MS);
  if (elapsedDays < 1) return "hace menos de 1 dia";
  return `hace ${elapsedDays} dia${elapsedDays === 1 ? "" : "s"}`;
}

function formatStatementTimestamp(value: string | null | undefined, now: Date): string {
  if (!value) return "Sin pagos registrados";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDate(new Date(`${value.slice(0, 10)}T12:00:00`));
  const elapsed = formatElapsedDaysSince(value, now);
  return `${formatDate(date)} ${date.toLocaleTimeString("es-PA", { hour: "2-digit", minute: "2-digit" })}${elapsed ? ` (${elapsed})` : ""}`;
}

function roundStatementMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function statementRentSplit(row: ReceivableRow): { overdueRent: number; currentRent: number } {
  const totalPending = roundStatementMoney(Math.max(0, row.totalPending));
  if (totalPending <= 0) return { overdueRent: 0, currentRent: 0 };
  const overdueRent = roundStatementMoney(Math.min(totalPending, Math.max(0, row.overdueBalance)));
  return {
    overdueRent,
    currentRent: roundStatementMoney(Math.max(0, totalPending - overdueRent))
  };
}

function statementInstallmentsLabel(amount: number, rentAmount: number): string {
  if (rentAmount <= 0 || amount <= 0) return "";
  const installments = amount / rentAmount;
  const wholeInstallments = Math.floor(installments);
  const hasPartialInstallment = amount - wholeInstallments * rentAmount > 0.01;
  if (wholeInstallments <= 0) return hasPartialInstallment ? " (1 cuota parcial)" : "";
  const wholeLabel = `${wholeInstallments} cuota${wholeInstallments === 1 ? "" : "s"}`;
  return ` (${wholeLabel}${hasPartialInstallment ? " + parcial" : ""})`;
}

function statementRoundedInstallmentsLabel(amount: number, rentAmount: number): string {
  if (rentAmount <= 0 || amount <= 0) return "";
  const installments = Math.ceil(amount / rentAmount);
  return ` (${installments} cuota${installments === 1 ? "" : "s"})`;
}

function statementWholeAndPartialRent(amount: number, rentAmount: number): { wholeRent: number; partialRent: number } {
  if (rentAmount <= 0 || amount <= 0) return { wholeRent: roundStatementMoney(Math.max(0, amount)), partialRent: 0 };
  const wholeInstallments = Math.floor(amount / rentAmount);
  const wholeRent = roundStatementMoney(wholeInstallments * rentAmount);
  return {
    wholeRent,
    partialRent: roundStatementMoney(Math.max(0, amount - wholeRent))
  };
}

function StatementBalanceCard({ row, now }: { row: ReceivableRow; now: Date }) {
  const planLabel = planDetailLabel(row);
  const { overdueRent, currentRent } = statementRentSplit(row);
  const { wholeRent: fullOverdueRent, partialRent: overduePartialRent } = statementWholeAndPartialRent(overdueRent, row.rentAmount);
  const showOverduePartialRent = overduePartialRent > 0;
  const showOverdueRent = fullOverdueRent > 0;
  const showCurrentRent = currentRent > 0;
  const overdueInstallmentsLabel = statementInstallmentsLabel(fullOverdueRent, row.rentAmount);
  const currentInstallmentsLabel = statementInstallmentsLabel(currentRent, row.rentAmount);
  const totalInstallmentsLabel = statementRoundedInstallmentsLabel(row.totalPending, row.rentAmount);
  const lastPaymentValue = row.lastPaymentAt ?? (row.lastPaymentDate ? `${row.lastPaymentDate}T12:00:00` : null);
  return (
    <div className="statement-card">
      <div className="statement-topbar">
        <div>
          <div className="statement-title">Estado de cuenta actualizado</div>
        </div>
        <div className="statement-date">Al {formatDate(now)}</div>
      </div>

      <div className="statement-identity">
        <div className="statement-unit-block">
          <span>Unidad</span>
          <strong>{row.unitId}</strong>
        </div>
        <div className="statement-client-block">
          <span>Cliente</span>
          <strong>{row.name || "Cliente"}</strong>
          <em>Plan {planLabel.toLowerCase()} / {formatCurrency(row.rentAmount)}</em>
        </div>
      </div>

      <div className="statement-total-panel">
        <span>Pendiente por pagar</span>
        <strong>{formatCurrency(Math.max(0, row.totalPending))}</strong>
      </div>

      <div className="statement-detail-panel">
        <div className="statement-section-title">Resumen para pago</div>
        {showOverduePartialRent ? (
          <div className="statement-detail-row">
            <span>Saldo para bajar una cuota vencida <em>(1 cuota parcial)</em></span>
            <strong>{formatCurrency(overduePartialRent)}</strong>
          </div>
        ) : null}
        {showOverdueRent ? (
          <div className="statement-detail-row">
            <span>Renta vencida{overdueInstallmentsLabel ? <em>{overdueInstallmentsLabel}</em> : null}</span>
            <strong>{formatCurrency(fullOverdueRent)}</strong>
          </div>
        ) : null}
        {showCurrentRent ? (
          <div className="statement-detail-row">
            <span>Saldo corriente{showOverdueRent || showOverduePartialRent ? "" : " (no vencido)"}{currentInstallmentsLabel ? <em>{currentInstallmentsLabel}</em> : null}</span>
            <strong>{formatCurrency(currentRent)}</strong>
          </div>
        ) : null}
        <div className="statement-detail-row statement-detail-row--total">
          <span>Total pendiente{totalInstallmentsLabel ? <em>{totalInstallmentsLabel}</em> : null}</span>
          <strong>{formatCurrency(Math.max(0, row.totalPending))}</strong>
        </div>
      </div>

      <div className="statement-last-payment">
        <span>Ultimo pago recibido</span>
        <strong>{formatStatementTimestamp(lastPaymentValue, now)}</strong>
      </div>

      <div className="statement-note">
        Si ya realizo el pago recientemente, por favor ignore este aviso. Gracias.
      </div>
    </div>
  );
}

function statementShortDate(value: string | null | undefined): string {
  if (!value) return "Sin pagos";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin pagos";
  return date.toLocaleDateString("es-PA", { day: "2-digit", month: "2-digit" });
}

function statementInstallmentsSummary(row: ReceivableRow): string {
  const totalPending = Math.max(0, row.totalPending);
  if (totalPending <= 0) return "Al día";
  if (row.rentAmount <= 0) return "Saldo pendiente";
  const installments = Math.ceil(totalPending / row.rentAmount);
  return `${installments} cuota${installments === 1 ? "" : "s"}`;
}

function ConsolidatedStatementBalanceCard({ rows, now }: { rows: ReceivableRow[]; now: Date }) {
  const primaryRow = rows[0];
  const totalPending = roundStatementMoney(rows.reduce((sum, item) => sum + Math.max(0, item.totalPending), 0));
  return (
    <div className="statement-card">
      <div className="statement-topbar">
        <div className="statement-title">Estado de cuenta</div>
        <div className="statement-date">Al {formatDate(now)}</div>
      </div>

      <div className="statement-consolidated-client">
        <span>Cliente</span>
        <strong>{primaryRow?.name || "Cliente"}</strong>
      </div>

      <div className="statement-total-panel">
        <span>Total pendiente</span>
        <strong>{formatCurrency(totalPending)}</strong>
      </div>

      <div className="statement-consolidated-list">
        {rows.map((item) => {
          const itemPending = roundStatementMoney(Math.max(0, item.totalPending));
          const lastPaymentValue = item.lastPaymentAt ?? (item.lastPaymentDate ? `${item.lastPaymentDate}T12:00:00` : null);
          return (
            <div className="statement-consolidated-unit" key={item.id}>
              <div className="statement-consolidated-unit-main">
                <strong>{item.unitId}</strong>
                <b className={itemPending > 0 ? "" : "is-paid"}>{itemPending > 0 ? formatCurrency(itemPending) : "AL DÍA"}</b>
              </div>
              <div className="statement-consolidated-unit-meta">
                <span>{statementInstallmentsSummary(item)}</span>
                <span>Último pago: {statementShortDate(lastPaymentValue)}</span>
              </div>
            </div>
          );
        })}
        <div className="statement-consolidated-count">
          {rows.length} unidad{rows.length === 1 ? "" : "es"}
        </div>
      </div>

      <div className="statement-note">
        Si ya realizo el pago recientemente, por favor ignore este aviso. Gracias.
      </div>
    </div>
  );
}

async function buildReceivableBalanceCanvas(rows: ReceivableRow[], now: Date): Promise<HTMLCanvasElement> {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-10000px";
  host.style.top = "0";
  host.style.width = "528px";
  host.style.pointerEvents = "none";
  host.style.zIndex = "-1";
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    root.render(
      <div className="receipt-page">
        <div className="statement-export-frame">
          <ConsolidatedStatementBalanceCard rows={rows} now={now} />
        </div>
      </div>
    );
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (document.fonts?.ready) await document.fonts.ready;
    const target = host.querySelector(".statement-export-frame") as HTMLDivElement | null;
    if (!target) throw new Error("No se pudo renderizar el estado de cuenta.");
    const html2canvas = (await import("html2canvas")).default;
    const restoreStyles = inlineComputedStylesForCanvas(target);
    try {
      return await html2canvas(target, {
        scale: 1,
        backgroundColor: "#ffffff",
        useCORS: true,
        width: target.scrollWidth,
        height: target.scrollHeight
      });
    } finally {
      restoreStyles();
    }
  } finally {
    root.unmount();
    document.body.removeChild(host);
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("No se pudo generar la imagen."));
    }, "image/png");
  });
}

function downloadReceivableBalanceImage(rows: ReceivableRow[], canvas: HTMLCanvasElement): void {
  const primaryRow = rows[0];
  const link = document.createElement("a");
  link.download = `saldo-consolidado-${safeFilenamePart(primaryRow?.name || "cliente")}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

async function copyReceivableBalanceImage(rows: ReceivableRow[], now: Date): Promise<"copied" | "downloaded"> {
  const canvas = await buildReceivableBalanceCanvas(rows, now);
  const blob = await canvasToPngBlob(canvas);
  const clipboard = navigator.clipboard as Clipboard & {
    write?: (items: ClipboardItem[]) => Promise<void>;
  };
  if (typeof clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
    await clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    return "copied";
  }
  downloadReceivableBalanceImage(rows, canvas);
  return "downloaded";
}

function BalanceImageIcon() {
  return (
    <svg className="ar-phone-edit-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
      <path d="M8 9.4h8" />
      <path d="M8 13h5" />
      <path d="M8 16.6h8" />
    </svg>
  );
}

function cutDisplayLabel(cutKey: CollectionCutKey): string {
  if (cutKey === "night") return "Gestion";
  return "Gestion";
}

function getStatusOptionsForCut(_cutKey: CollectionCutKey): Array<{ value: CollectionStatus; label: string; description: string }> {
  return DAILY_COLLECTION_STATUS_OPTIONS;
}

function lastPaymentLabel(lastPaymentDate: string | null, now: Date): string {
  if (!lastPaymentDate) return "Sin pagos";
  const paymentDate = new Date(`${lastPaymentDate}T12:00:00`);
  const referenceDate = new Date(now);
  paymentDate.setHours(0, 0, 0, 0);
  referenceDate.setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.round((referenceDate.getTime() - paymentDate.getTime()) / (24 * 60 * 60 * 1000)));
  if (days === 0) return "PAGO HOY";
  if (days === 1) return "Ultimo pago hace 1 dia";
  return `Ultimo pago hace ${days} dias`;
}

function dateKeyLabel(dateKey: string | null): string {
  if (!dateKey) return "-";
  return formatDate(new Date(`${dateKey}T12:00:00`));
}

function planDetailLabel(row: ReceivableRow): string {
  if (!row.hasActiveClient) return "Sin plan";
  if (row.plan === "weekly" && row.weeklyChargeDay) return `${PLAN_LABEL[row.plan]} / ${WEEKDAY_LABEL[row.weeklyChargeDay]}`;
  return PLAN_LABEL[row.plan];
}

function isWhatsAppEligibleUnit(row: ReceivableRow, operationalStatus: string): boolean {
  return row.hasActiveClient && operationalStatus.trim().toLowerCase() === "activo";
}

function hasPendingRent(row: ReceivableRow, operationalStatus: string): boolean {
  return isWhatsAppEligibleUnit(row, operationalStatus) && row.totalPending > 0;
}

function defaultCollectionStatus(row: ReceivableRow, operationalStatus: string, cutKey: CollectionCutKey): CollectionStatus | "" {
  if (cutKey !== "night") return "";
  return shouldDefaultToCovered(row, operationalStatus) ? "covered" : "unassigned";
}

function contactTimeMinutes(value: string | undefined): number | null {
  const match = value?.match(/^(\d{1,2}):(\d{2})\s(AM|PM)$/);
  if (!match) return null;
  const hour12 = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour12) || !Number.isFinite(minute)) return null;
  const hour24 = (hour12 % 12) + (match[3] === "PM" ? 12 : 0);
  return hour24 * 60 + minute;
}

function contactTimeMeta(value: string | undefined, now: Date): { tone: "missing" | "overdue" | "soon" | "scheduled"; label: string } {
  const minutes = contactTimeMinutes(value);
  if (minutes === null || !value) return { tone: "missing", label: "Llamada" };
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const diff = minutes - currentMinutes;
  if (diff < 0) return { tone: "overdue", label: "Vencida" };
  if (diff <= 60) return { tone: "soon", label: "Próxima" };
  return { tone: "scheduled", label: "Llamada" };
}

function pendingRentLettersLabel(amount: number, rentAmount: number): string {
  const amountCents = Math.max(0, Math.round(amount * 100));
  const rentCents = Math.round(rentAmount * 100);
  if (!(amountCents > 0) || !(rentCents > 0)) return "0 letras";
  const letters = Math.ceil(amountCents / rentCents);
  return `${letters} ${letters === 1 ? "letra" : "letras"}`;
}

function ReceivableTableRowComponent({
  otherChargesRetention,
  collectionRequirement,
  dataOwnerUserId,
  historyPayments,
  isPaymentHistoryLoaded,
  row,
  riskSignals,
  statusRecord,
  operationalStatus,
  tenureLabel,
  clientTenureProfile,
  paymentToday,
  weeklyRentSummary,
  paymentsTodayReady = true,
  todayDateKey,
  now,
  isTodayCollectionClosed,
  workflowTab,
  collectionCutItems,
  visibleCutKey,
  whatsAppMessage,
  whatsAppGroupRows,
  statementGroupRows,
  onSelectDetail,
  onCollectionCutStatusChange,
  onCollectionCutCommentChange,
  onRouteTagChange,
  onRouteManagementTypeChange,
  onRouteManagementCommentChange,
  onRouteAssignmentChange,
  onRouteUrgencyChange,
  onRouteReleaseAmountChange,
  onWhatsAppMessageSent,
  onSupportNoteChange,
  onContactTimeChange,
  onPersistPendingChanges,
  dailyContactCloudAttempts,
  dailyContactSaveStates,
  contactShiftAccess,
  onDailyContactAttemptChange,
  onOperationalReviewChange,
  onOpenRoutePreparation,
  onOpenRoute,
  onEditUnitStatus,
  onNextUnit,
  unitNavigation
}: Props) {
  const sundayReservation = useSundayUnitReservation();
  const isParts = row.installmentConcept === "parts";
  const reservationLocked = Boolean(sundayReservation?.enabled && !sundayReservation.owns(row.unitId));
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const timeInputRef = useRef<HTMLInputElement>(null);
  const resultSelectRef = useRef<HTMLSelectElement>(null);
  const gpsReviewRef = useRef<HTMLInputElement>(null);
  const billingReviewRef = useRef<HTMLInputElement>(null);
  const whatsAppReviewRef = useRef<HTMLInputElement>(null);
  const workshopReviewRef = useRef<HTMLInputElement>(null);
  const [isCopyingBalanceImage, setIsCopyingBalanceImage] = useState(false);
  const [isPaymentAlertCalculationOpen, setIsPaymentAlertCalculationOpen] = useState(false);
  const [isPaymentHistoryOpen, setIsPaymentHistoryOpen] = useState(false);
  useLayoutEffect(() => {
    const input = noteInputRef.current;
    if (!input) return;
    let lastWidth = -1;
    const resize = () => {
      input.style.height = "auto";
      const border = input.offsetHeight - input.clientHeight;
      input.style.height = `${input.scrollHeight + border}px`;
      lastWidth = input.clientWidth;
    };
    resize();
    const observer = new ResizeObserver(() => { if (input.clientWidth !== lastWidth) resize(); });
    observer.observe(input);
    return () => observer.disconnect();
  }, [statusRecord?.supportNote, workflowTab, row.id, isPaymentHistoryOpen]);
  const expectedPaymentAlert = expectedPaymentAlertForRow(row);
  const statementWasSentRecently = hasTimestampWithinWindow(statusRecord?.whatsAppMessageSentAt, now, STATEMENT_SUGGESTION_WINDOW_MS);
  const isEligibleForWhatsApp = isWhatsAppEligibleUnit(row, operationalStatus);
  const canSendToRoute = isWhatsAppEligibleUnit(row, operationalStatus);
  const requiresWhatsAppManagement = hasPendingRent(row, operationalStatus);
  const requiresStatementSuggestion = requiresWhatsAppManagement &&
    hasLastPaymentOutsideSuggestionWindow(row, now) &&
    !statementWasSentRecently;
  const showStatementSuggestion = requiresStatementSuggestion || statementWasSentRecently;
  const whatsAppIsResolved = statementWasSentRecently || !requiresStatementSuggestion;
  const lastPaymentIsToday = row.lastPaymentDate
    ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) === formatDate(now)
    : false;
  const sentAt = statusRecord?.whatsAppMessageSentAt ? new Date(statusRecord.whatsAppMessageSentAt) : null;
  const sentTime = sentAt && !Number.isNaN(sentAt.getTime())
    ? sentAt.toLocaleTimeString("es-PA", { hour: "2-digit", minute: "2-digit" })
    : "";
  const deliveryStatusTitle = whatsAppIsResolved
    ? sentTime ? `Enviado a las ${sentTime}` : "Marcado como enviado"
    : "Sugerido: marcar como enviado si lo mandaste manualmente";
  const consolidatedStatementRows = statementGroupRows?.length ? statementGroupRows : [row];
  const balanceImageTitle = isCopyingBalanceImage
    ? "Preparando estado de cuenta..."
    : consolidatedStatementRows.length > 1
      ? `Preparar estado consolidado para compartir (${consolidatedStatementRows.length} unidades)`
      : "Preparar estado de cuenta para compartir";
  const visibleCutOptions = visibleCutKey === "all"
    ? COLLECTION_CUT_OPTIONS
    : COLLECTION_CUT_OPTIONS.filter((option) => option.key === visibleCutKey);
  const totalDue = row.overdueBalance + row.totalOtherCharges;
  const isRouteHighlighted = !!statusRecord?.isRouteTagged;
  const isRouteWorkflow = workflowTab === "route";
  const groupedWhatsAppRows = whatsAppGroupRows?.filter((item) => item.id !== row.id) ?? [];
  const groupedWhatsAppUnits = groupedWhatsAppRows.map((item) => item.unitId).filter(Boolean);
  const [contactTimeDraft, setContactTimeDraft] = useState(statusRecord?.contactTime ?? "");
  const [customRouteEditorOpen, setCustomRouteEditorOpen] = useState(false);
  const [isRouteModalOpen, setIsRouteModalOpen] = useState(false);
  const [isRouteRemovalOpen, setIsRouteRemovalOpen] = useState(false);
  const [routeRemovalSaving, setRouteRemovalSaving] = useState(false);
  const [routeRemovalError, setRouteRemovalError] = useState("");
  const [routePreparationDraft, setRoutePreparationDraft] = useState<RoutePreparationDraft | null>(null);
  const [optionalCollectionOpen, setOptionalCollectionOpen] = useState(false);
  const contactTimeDirtyRef = useRef(false);
  useManagementDraftSection(`row:${row.id}`, { rowId:row.id,unitId:row.unitId,
    pending:optionalCollectionOpen || isRouteModalOpen || isRouteRemovalOpen || Boolean(routePreparationDraft) || contactTimeDraft !== (statusRecord?.contactTime ?? ""),
    value:{contactTimeDraft,optionalCollectionOpen,customRouteEditorOpen,isRouteModalOpen,isRouteRemovalOpen,routePreparationDraft} },
    !isTodayCollectionClosed, raw=>{
      const value=raw as {contactTimeDraft?:string;optionalCollectionOpen?:boolean;customRouteEditorOpen?:boolean;isRouteModalOpen?:boolean;isRouteRemovalOpen?:boolean;routePreparationDraft?:RoutePreparationDraft|null};
      if(typeof value?.contactTimeDraft==="string"){contactTimeDirtyRef.current=true;setContactTimeDraft(value.contactTimeDraft);}
      setOptionalCollectionOpen(Boolean(value?.optionalCollectionOpen));setCustomRouteEditorOpen(Boolean(value?.customRouteEditorOpen));
      setIsRouteModalOpen(Boolean(value?.isRouteModalOpen));setIsRouteRemovalOpen(Boolean(value?.isRouteRemovalOpen));
      setRoutePreparationDraft(value?.routePreparationDraft ?? null);
    });
  const routeReleaseAmount = statusRecord?.routeReleaseAmount ?? statusRecord?.managementAmount;
  const routeAssignment = statusRecord?.routeAssignment ?? "";
  const routeUrgency = statusRecord?.routeUrgency ?? "normal";
  const routeUrgencyLabel = ROUTE_URGENCY_OPTIONS.find((option) => option.value === routeUrgency)?.label ?? "Normal";
  const isRouteReleaseAmountMissing = typeof routeReleaseAmount !== "number" || routeReleaseAmount <= 0;
  const isRouteAssignmentMissing = !routeAssignment;
  const missingRouteRequirements = [
    isRouteReleaseAmountMissing ? "saldo para liberar" : null,
    isRouteAssignmentMissing ? "ruta asignada" : null
  ].filter((item): item is string => !!item);
  const isRoutePreparationComplete = missingRouteRequirements.length === 0;
  const modalReleaseAmount = routePreparationDraft?.releaseAmount ?? (routeReleaseAmount ?? "");
  const modalRouteAssignment = routePreparationDraft?.routeAssignment ?? routeAssignment;
  const modalManagementType = routePreparationDraft?.managementType ?? statusRecord?.managementType ?? "solo_cobrar";
  const modalUrgency = routePreparationDraft?.urgency ?? routeUrgency;
  const modalComment = routePreparationDraft?.comment ?? statusRecord?.managementComment ?? "";
  const modalMissingRouteRequirements = [
    !(Number(modalReleaseAmount) > 0) ? "saldo para liberar" : null,
    !modalRouteAssignment ? "ruta asignada" : null
  ].filter((item): item is string => !!item);
  const isModalRoutePreparationComplete = modalMissingRouteRequirements.length === 0;

  function closeRoutePreparationModal(): void {
    setIsRouteModalOpen(false);
    setRoutePreparationDraft(null);
    setCustomRouteEditorOpen(false);
  }

  function openExistingRoutePreparation(): void {
    setRoutePreparationDraft(null);
    setIsRouteModalOpen(true);
  }

  function openNewRoutePreparation(): void {
    setRoutePreparationDraft({
      releaseAmount: routeReleaseAmount ? String(routeReleaseAmount) : "",
      routeAssignment,
      managementType: statusRecord?.managementType ?? "solo_cobrar",
      urgency: routeUrgency,
      comment: statusRecord?.managementComment ?? ""
    });
    setIsRouteModalOpen(true);
  }

  function openRouteRemoval(): void {
    setRouteRemovalError("");
    setIsRouteRemovalOpen(true);
  }

  function closeRouteRemoval(): void {
    if (routeRemovalSaving) return;
    setRouteRemovalError("");
    setIsRouteRemovalOpen(false);
  }

  async function confirmRouteRemoval(): Promise<void> {
    if (routeRemovalSaving) return;
    setRouteRemovalSaving(true);
    setRouteRemovalError("");
    try {
      const removed = await onRouteTagChange(row.id, false);
      if (!removed) {
        setRouteRemovalError("No se pudo sacar la unidad de la ruta. Actualiza e intenta nuevamente.");
        return;
      }
      setIsRouteRemovalOpen(false);
    } catch {
      setRouteRemovalError("No se pudo sacar la unidad de la ruta. Actualiza e intenta nuevamente.");
    } finally {
      setRouteRemovalSaving(false);
    }
  }

  function finishRoutePreparation(): void {
    if (!routePreparationDraft) {
      closeRoutePreparationModal();
      return;
    }
    if (!isModalRoutePreparationComplete) return;
    onRouteTagChange(row.id, true);
    onRouteReleaseAmountChange(row.id, routePreparationDraft.releaseAmount);
    onRouteAssignmentChange(row.id, routePreparationDraft.routeAssignment);
    onRouteManagementTypeChange(row.id, routePreparationDraft.managementType);
    onRouteUrgencyChange(row.id, routePreparationDraft.urgency);
    onRouteManagementCommentChange(row.id, routePreparationDraft.comment);
    closeRoutePreparationModal();
  }

  useEffect(() => {
    setContactTimeDraft(current=>{if(contactTimeDirtyRef.current && current!==(statusRecord?.contactTime ?? ""))return current;contactTimeDirtyRef.current=false;return statusRecord?.contactTime ?? "";});
  }, [statusRecord?.contactTime]);

  useEffect(() => {
    if (!isRouteModalOpen && !isRouteRemovalOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isRouteRemovalOpen) closeRouteRemoval();
      else closeRoutePreparationModal();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isRouteModalOpen, isRouteRemovalOpen, routeRemovalSaving]);

  function handleConfirmWhatsAppSent(): void {
    onWhatsAppMessageSent(row.id, whatsAppMessage);
  }

  async function handleCopyBalanceImage(): Promise<void> {
    if (isCopyingBalanceImage) return;
    setIsCopyingBalanceImage(true);
    try {
      const result = await copyReceivableBalanceImage(consolidatedStatementRows, now);
      if (result === "downloaded") {
        window.alert("Tu navegador no permitio copiar la imagen. Se descargo el estado de cuenta como respaldo.");
      }
    } catch {
      window.alert("No se pudo copiar la imagen del estado de cuenta. Intenta nuevamente desde un navegador compatible.");
    } finally {
      setIsCopyingBalanceImage(false);
    }
  }

  function handleContactTimeDraftChange(value: string): void {
    const draft = value.toUpperCase().replace(/\s+/g, " ").slice(0, 8);
    contactTimeDirtyRef.current=true;setContactTimeDraft(draft);
    const normalized = normalizeContactTime(draft);
    if (normalized || draft === "") onContactTimeChange(row.id, normalized ?? "");
  }

  function handleContactTimeDraftBlur(): void {
    const normalized = normalizeContactTime(contactTimeDraft);
    if(normalized)setContactTimeDraft(normalized);
    onPersistPendingChanges();
  }

  function renderRouteRemovalModal() {
    if (!isRouteRemovalOpen || typeof document === "undefined") return null;
    return createPortal(
      <div className="modal-overlay ar-route-modal-overlay" onClick={closeRouteRemoval}>
        <div
          className="modal ar-route-removal-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`route-removal-title-${row.id}`}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="modal-header ar-route-modal-header">
            <div>
              <span className="ar-route-modal-kicker">Confirmar salida</span>
              <h2 id={`route-removal-title-${row.id}`}>Sacar {row.unitId} de la ruta</h2>
              <p>{row.name}</p>
            </div>
            <button type="button" className="modal-close" onClick={closeRouteRemoval} disabled={routeRemovalSaving} aria-label="Cerrar">×</button>
          </div>
          <div className="ar-route-removal-copy">
            <p>La unidad dejará de aparecer en Ruta en calle y volverá a Pendiente en Gestión.</p>
            <p>Los pagos y el historial se conservarán.</p>
            {routeRemovalError ? <p className="error-text" role="alert">{routeRemovalError}</p> : null}
          </div>
          <div className="ar-route-modal-actions">
            <button type="button" className="button ghost" onClick={closeRouteRemoval} disabled={routeRemovalSaving}>Cancelar</button>
            <button type="button" className="button ar-route-removal-confirm" onClick={() => void confirmRouteRemoval()} disabled={routeRemovalSaving}>
              {routeRemovalSaving ? "Sacando…" : "Sí, sacar de ruta"}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  if ((workflowTab as string) === "management") {
    const isOperationallyActive = isWhatsAppEligibleUnit(row, operationalStatus);
    const review = operationalReviewProgress(statusRecord, row.unitId, operationalStatus, todayDateKey);
    const isOperationallyReviewed = review.complete;
    const savedOutcome = !statusRecord?.isRouteTagged && ["contacted", "covered", "paid", "no_answer", "reminder", "call_later"].includes(statusRecord?.status ?? "")
      ? COLLECTION_STATUS_OPTIONS.find(option => option.value === statusRecord?.status) : undefined;
    const managementValue = savedOutcome?.value ?? "pending";
    const paymentDate = row.lastPaymentDate ? formatDate(new Date(`${row.lastPaymentDate}T12:00:00`)) : "Sin pagos";
    const paymentRelative = lastPaymentLabel(row.lastPaymentDate, now)
      .replace(/^PAGO HOY$/, "Hoy")
      .replace(/^Ultimo pago /, "");
    const planLabel = row.hasActiveClient
      ? `${planDetailLabel(row)}${row.rentAmount > 0 ? ` · ${formatCurrency(row.rentAmount)}` : ""}`
      : "Sin plan";
    const currentRentBalance = Math.max(0, row.totalPending - row.overdueBalance);
    const totalRentBalance = currentRentBalance + row.overdueBalance;
    const outstandingFines = Math.max(0, row.outstandingFineAmount ?? 0);
    const outstandingTickets = Math.max(0, row.outstandingTicketAmount ?? 0);
    const totalOutstandingBalance = totalRentBalance + Math.max(0, row.totalOtherCharges) + outstandingFines + outstandingTickets;
    const noManagement = isOperationallyActive && collectionRequirement?.status === "fulfilled";
    const reviewingPayment = isOperationallyActive && collectionRequirement?.status === "review";
    const checkingCommitment = isOperationallyActive && (collectionRequirement?.status === "checking" || reviewingPayment);
    const commitmentCovered = noManagement && collectionRequirement?.reason === "covered";
    const overdueRentLetters = pendingRentLettersLabel(row.overdueBalance, row.rentAmount);
    const visibleRiskSignals = riskSignals.filter(signal => signal.category !== "tenure");
    const phoneDigits = row.whatsAppPhone?.replace(/\D/g, "") ?? "";
    const contactPhone = phoneDigits.length === 8 ? `507${phoneDigits}` : phoneDigits.length >= 10 && phoneDigits.length <= 15 ? phoneDigits : "";
    const contactUrl = contactPhone ? `https://wa.me/${contactPhone}?text=${encodeURIComponent(whatsAppMessage)}` : "";
    const extraBalances = [
      { label: "Otros cargos", amount: Math.max(0, row.totalOtherCharges) },
      { label: "Multas", amount: outstandingFines },
      { label: "Boletas", amount: outstandingTickets }
    ].filter(item => Math.round(item.amount * 100) > 0);
    const extraBalance = extraBalances.reduce((sum, item) => sum + item.amount, 0);
    const extraLabels = extraBalances.map(item => item.label.toLowerCase());
    const extraLabel = extraLabels.length > 1 ? `${extraLabels.slice(0, -1).join(", ")} y ${extraLabels[extraLabels.length - 1]}` : extraLabels[0] ?? "cargos pendientes";
    const clearBalanceMessage = commitmentCovered ? `${isParts ? "Cuotas de piezas" : "Renta"} al día. Otros cargos: ${formatCurrency(collectionRequirement!.paid)} de ${formatCurrency(collectionRequirement!.amount)} cubiertos en este período.`
      : collectionRequirement?.reason === "not_due" ? `${isParts ? "Cuotas de piezas" : "Renta"} al día. No hay una cuota de otros cargos exigible ahora.` : "Esta unidad está al día.";
    const focus = !isOperationallyActive
      ? { title: isOperationallyReviewed ? "Revisión completa" : `Revisión pendiente: ${clientOperationalStatusLabel(operationalStatus)}`, message: isOperationallyReviewed
        ? review.requiresWhatsAppCheck ? "Saldos revisados en el grupo de WhatsApp."
          : `GPS revisado.${review.requiresWorkshopCheck ? " Auto confirmado en el taller." : ""}${review.requiresBillingGroupCheck ? " Sin grupo de facturación confirmado." : ""}`
        : review.requiresWhatsAppCheck ? "Revisa los saldos en el grupo de WhatsApp."
          : !review.gpsReviewed ? `Revisa el GPS de la unidad.${review.requiresWorkshopCheck ? " Debes confirmar que el auto está en el taller." : ""}`
          : review.requiresWorkshopCheck && !review.workshopConfirmed ? "Debes confirmar que el auto está en el taller."
          : "Falta confirmar que no tenga un grupo de facturación creado.", tone: "review" }
      : checkingCommitment
        ? { title: reviewingPayment ? "Pago pendiente de revisión" : "Comprobando el compromiso del período", message: reviewingPayment ? "Los pagos ya se cargaron. Revisa su desglose antes de solicitar el compromiso de esta unidad." : "Falta confirmar la aplicación de los pagos. El saldo acumulado no se toma como cuota exigible.", tone: "review" }
      : noManagement
        ? { title: commitmentCovered ? "Compromiso del período cumplido" : "Sin cobro pendiente", message: `${clearBalanceMessage} ${isOperationallyReviewed ? "Saldos revisados en el grupo de WhatsApp." : "Revisa los saldos en el grupo de WhatsApp."}`, tone: isOperationallyReviewed ? "clear" : "review" }
      : statusRecord?.isRouteTagged
        ? { title: isRoutePreparationComplete ? "Dar seguimiento en ruta" : "Completar los datos de la ruta", message: statusRecord.routeAssignment ? `Ruta asignada: ${statusRecord.routeAssignment}.` : "La gestión de ruta está pendiente de completar.", tone: "review" }
        : totalOutstandingBalance <= 0
          ? { title: "Sin cobro pendiente", message: onNextUnit ? "Puedes continuar con la siguiente unidad." : "Esta unidad está al día.", tone: "clear" }
          : row.overdueBalance > 0
            ? { title: expectedPaymentAlert?.kind === "partial" ? "Completar cuota vencida" : isParts ? "Cobrar cuotas de piezas vencidas" : "Cobrar renta vencida", message: expectedPaymentAlert?.kind === "partial"
                ? `Faltan ${formatCurrency(expectedPaymentAlert.amountMissingFromOldestInstallment)} de la cuota más antigua. ${row.daysLate} días de atraso.`
                : `${overdueRentLetters} pendientes · ${row.daysLate} días de atraso.`, tone: "overdue" }
            : extraBalance > 0
              ? { title: `Cobrar ${extraLabel}`, message: totalRentBalance > 0 ? `Sin ${isParts ? "cuotas de piezas vencidas" : "renta vencida"}. ${isParts ? "Cuotas de piezas corrientes" : "Renta corriente"}: ${formatCurrency(currentRentBalance)}.` : collectionRequirement?.period ? `${isParts ? "Cuotas de piezas" : "Renta"} al día. Faltan ${formatCurrency(collectionRequirement.remaining)} del compromiso del período.` : `${isParts ? "Cuotas de piezas" : "Renta"} al día.`, tone: "review" }
              : { title: isParts ? "Revisar cuotas de piezas corrientes" : "Revisar renta corriente", message: row.nextDueDate ? `Fecha de pago: ${formatDate(new Date(`${row.nextDueDate}T12:00:00`))}.` : "Confirma el período de pago en el estado de cuenta.", tone: "current" };
    const recordedNote = statusRecord?.supportNote?.trim() ?? "";
    const recordedTime = statusRecord?.contactTime?.trim() ?? "";
    const focusControl = (control: HTMLElement | null): void => {
      control?.scrollIntoView({ block: "nearest", behavior: "auto" });
      control?.focus({ preventScroll: true });
    };
    const focusAction = !isOperationallyActive
      ? { label: isOperationallyReviewed || isTodayCollectionClosed ? "Ver cuenta" : review.requiresWhatsAppCheck ? "Revisar saldos en WhatsApp" : !review.gpsReviewed ? "Revisar GPS" : review.requiresWorkshopCheck && !review.workshopConfirmed ? "Confirmar auto en el taller" : "Revisar facturación", run: () => isOperationallyReviewed || isTodayCollectionClosed ? onSelectDetail(row) : focusControl(review.requiresWhatsAppCheck ? whatsAppReviewRef.current : !review.gpsReviewed ? gpsReviewRef.current : review.requiresWorkshopCheck && !review.workshopConfirmed ? workshopReviewRef.current : billingReviewRef.current) }
      : noManagement
        ? !isOperationallyReviewed && !isTodayCollectionClosed ? { label: "Revisar saldos en WhatsApp", run: () => focusControl(whatsAppReviewRef.current) }
          : onNextUnit ? { label: "Siguiente unidad", run: onNextUnit } : null
      : checkingCommitment
        ? { label: "Consultar pagos", run: () => setIsPaymentHistoryOpen(true) }
      : statusRecord?.isRouteTagged
        ? { label: isRoutePreparationComplete ? "Ver ruta" : isTodayCollectionClosed ? "Ver cuenta" : "Completar ruta", run: () => isRoutePreparationComplete ? onOpenRoute() : isTodayCollectionClosed ? onSelectDetail(row) : onOpenRoutePreparation(row.id) }
        : totalOutstandingBalance <= 0
          ? onNextUnit ? { label: "Siguiente unidad", run: onNextUnit } : null
          : isTodayCollectionClosed
            ? { label: "Ver cuenta", run: () => onSelectDetail(row) }
            : managementValue === "contacted"
              ? !recordedNote ? { label: "Anotar respuesta", run: () => focusControl(noteInputRef.current) }
                : !recordedTime ? { label: "Programar seguimiento", run: () => focusControl(timeInputRef.current) }
                  : { label: "Revisar seguimiento", run: () => focusControl(noteInputRef.current) }
              : row.overdueBalance <= 0 && extraBalance <= 0
                ? { label: "Ver cuenta", run: () => onSelectDetail(row) }
                : contactUrl ? { label: "Contactar por WhatsApp", href: contactUrl }
                  : { label: "Registrar resultado", run: () => focusControl(resultSelectRef.current) };
    const dailyContactAttempts = resolveDailyContactAttempts(statusRecord, todayDateKey, dailyContactCloudAttempts);
    const currentContactShift = currentDailyContactShift(now);
    const currentContactShiftIndex = DAILY_CONTACT_SHIFT_OPTIONS.findIndex((option) => option.key === currentContactShift);
    const completedContactCount = DAILY_CONTACT_SHIFT_OPTIONS.filter((option) => dailyContactAttempts[option.key]?.result === "contacted").length;
    const dailyContactSaveState = DAILY_CONTACT_SHIFT_OPTIONS.some((option) => dailyContactSaveStates?.[option.key] === "error")
      ? "error"
      : DAILY_CONTACT_SHIFT_OPTIONS.some((option) => dailyContactSaveStates?.[option.key] === "saving")
        ? "saving"
        : DAILY_CONTACT_SHIFT_OPTIONS.some((option) => dailyContactSaveStates?.[option.key] === "saved")
          ? "saved"
          : null;
    const balanceItems = [
      { key: "rent", label: isParts ? "Cuotas de piezas vencidas" : "Renta vencida", amount: row.overdueBalance, detail: overdueRentLetters },
      { key: "balance", label: isParts ? "Cuotas de piezas corrientes" : "Renta corriente", amount: currentRentBalance, detail: "Pendiente del período actual" },
      { key: "charges", label: "Otros cargos", amount: row.totalOtherCharges, detail: "" },
      { key: "penalties", label: "Multas y boletas", amount: outstandingFines + outstandingTickets, detail: `Multas ${formatCurrency(outstandingFines)} · Boletas ${formatCurrency(outstandingTickets)}` }
    ];
    const commitmentCycle = otherChargesRetention?.cycle === "daily" ? "diarios" : otherChargesRetention?.cycle === "weekly" ? "semanales"
      : otherChargesRetention?.cycle === "biweekly" ? "quincenales" : otherChargesRetention?.cycle === "monthly" ? "mensuales" : "por pago";
    const renderBalance = (item: typeof balanceItems[number]) => <div key={item.key} className={`ar-essential-value ar-essential-value--${item.key} ${Math.round(item.amount * 100) > 0 ? "has-debt" : ""}`}>
      <span>{item.label}</span><strong>{formatCurrency(item.amount)}</strong>
      {Math.round(item.amount * 100) > 0 && item.detail ? <small>{item.detail}</small> : null}
      {item.key === "charges" && item.amount > 0 && otherChargesRetention && Number.isFinite(otherChargesRetention.amount) && otherChargesRetention.amount > 0
        ? <small className="ar-other-charge-commitment" aria-label={`Compromiso de otros cargos: ${formatCurrency(otherChargesRetention.amount)} ${commitmentCycle}`}><span>Compromiso</span><b>{formatCurrency(otherChargesRetention.amount)} {commitmentCycle}</b></small> : null}
      {item.key === "charges" && item.amount > 0 && collectionRequirement?.period && collectionRequirement.reason !== "not_due" ? <small className={`ar-commitment-period ${commitmentCovered ? "is-covered" : ""}`}>
        {checkingCommitment ? "Verificando lo aplicado al período…" : commitmentCovered ? `Período cubierto: ${formatCurrency(collectionRequirement.paid)} de ${formatCurrency(collectionRequirement.amount)}` : `Falta del período: ${formatCurrency(collectionRequirement.remaining)}`}
      </small> : null}
    </div>;
    const openBalances = balanceItems.filter(item => Math.round(item.amount * 100) > 0);
    const clearBalances = balanceItems.filter(item => Math.round(item.amount * 100) <= 0);
    const operationalReviewFields = (
      <div className="ar-unit-review" role="group" aria-label={`Revisión de ${row.unitId}`}>
        <div className={`ar-unit-review-progress ${isOperationallyReviewed ? "is-complete" : ""}`} aria-live="polite">
          <strong>{review.completed}/{review.total} {review.total === 1 ? "verificación" : "verificaciones"}</strong><span>{isOperationallyReviewed ? "Completa" : "Pendiente"}</span>
        </div>
        {review.requiresWhatsAppCheck ? <label className={`ar-unit-review-check ${review.whatsAppBalancesReviewed ? "is-checked" : ""}`}>
          <input ref={whatsAppReviewRef} type="checkbox" checked={review.whatsAppBalancesReviewed} disabled={isTodayCollectionClosed}
            onChange={event => onOperationalReviewChange(row.id, operationalStatus, "whatsAppBalancesReviewed", event.target.checked)}
            aria-label={`Saldos revisados en el grupo de WhatsApp de ${row.unitId}`} />
          <span><strong>Saldos revisados en el grupo de WhatsApp</strong><small>Revisa los saldos en el grupo de WhatsApp y confirma para avanzar.</small></span>
        </label> : <label className={`ar-unit-review-check ${review.gpsReviewed ? "is-checked" : ""}`}>
          <input ref={gpsReviewRef} type="checkbox" checked={review.gpsReviewed} disabled={isTodayCollectionClosed}
            onChange={event => onOperationalReviewChange(row.id, operationalStatus, "gpsReviewed", event.target.checked)}
            aria-label={`GPS revisado de ${row.unitId}`} />
          <span><strong>GPS revisado</strong><small>Revisa la ubicación y el estado del GPS.</small></span>
        </label>}
        {review.requiresWorkshopCheck ? <label className={`ar-unit-review-check ${review.workshopConfirmed ? "is-checked" : ""}`}>
          <input ref={workshopReviewRef} type="checkbox" checked={review.workshopConfirmed} disabled={isTodayCollectionClosed}
            onChange={event => onOperationalReviewChange(row.id, operationalStatus, "workshopConfirmed", event.target.checked)}
            aria-label={`Confirmo que el auto ${row.unitId} está en el taller`} />
          <span><strong>Confirmo que el auto está en el taller</strong><small>Verifica su presencia física en el taller. Esta confirmación es obligatoria.</small></span>
        </label> : null}
        {review.requiresBillingGroupCheck ? <label className={`ar-unit-review-check ${review.billingGroupAbsent ? "is-checked" : ""}`}>
          <input ref={billingReviewRef} type="checkbox" checked={review.billingGroupAbsent} disabled={isTodayCollectionClosed}
            onChange={event => onOperationalReviewChange(row.id, operationalStatus, "billingGroupAbsent", event.target.checked)}
            aria-label={`Sin grupo de facturación de ${row.unitId}`} />
          <span><strong>Sin grupo de facturación</strong><small>Confirma que no tenga un grupo de facturación creado.</small></span>
        </label> : null}
      </div>
    );
    const routeControls = !isOperationallyActive ? null : statusRecord?.isRouteTagged && isRoutePreparationComplete ? (
      <div className="ar-essential-route-actions">
        <button type="button" className="ar-essential-route-button is-in-route" onClick={onOpenRoute} disabled={isTodayCollectionClosed || routeRemovalSaving}>Ver en ruta</button>
        <button type="button" className="ar-essential-route-remove-button" onClick={openRouteRemoval} disabled={isTodayCollectionClosed || routeRemovalSaving}>Sacar de ruta</button>
      </div>
    ) : <button type="button" className={`ar-essential-route-button ar-primary-route ${statusRecord?.isRouteTagged ? "is-in-route" : ""}`} onClick={() => onOpenRoutePreparation(row.id)} disabled={isTodayCollectionClosed}>
      <span>{statusRecord?.isRouteTagged ? "Completar ruta" : "Enviar a ruta"}</span>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
    </button>;
    const collectionFields = <div className="ar-essential-notes">
      <label className="ar-essential-label" htmlFor={`collection-note-${row.id}`}>{isOperationallyActive ? "Respuesta del cliente y próximo paso" : "Notas de revisión y próximo paso"}</label>
      <textarea ref={noteInputRef} id={`collection-note-${row.id}`} value={statusRecord?.supportNote ?? ""}
        onChange={event => onSupportNoteChange(row.id, event.target.value)} onBlur={onPersistPendingChanges}
        placeholder={isOperationallyActive ? "Anota qué respondió y qué harás después." : "Anota lo que encontraste en el GPS, el taller o en facturación."} maxLength={300} rows={3} disabled={isTodayCollectionClosed} aria-label={`Notas de ${row.unitId}`} />
      {isOperationallyActive ? <div className="ar-collector-form-row">
        <div className="ar-collector-time-field">
          <label className="ar-essential-label" htmlFor={`collection-time-${row.id}`}>Volver a contactar a las</label>
          <input ref={timeInputRef} id={`collection-time-${row.id}`} className="ar-essential-contact-time" type="text"
            list={`contact-time-options-${row.id}`} value={contactTimeDraft} onChange={event => handleContactTimeDraftChange(event.target.value)}
            onBlur={handleContactTimeDraftBlur} disabled={isTodayCollectionClosed} placeholder="Ej. 6:30 PM" maxLength={8} aria-label={`Hora posible de contacto de ${row.unitId}`} />
          <datalist id={`contact-time-options-${row.id}`}>{CONTACT_TIME_OPTIONS.map(time => <option key={time} value={time} />)}</datalist>
        </div>
        {isOperationallyActive ? <div className="ar-essential-management ar-collector-result-field">
          <label className="ar-essential-label" htmlFor={`collection-result-${row.id}`}>Resultado del contacto</label>
          <select ref={resultSelectRef} id={`collection-result-${row.id}`} value={managementValue}
            onChange={event => onCollectionCutStatusChange("night", row.id, event.target.value)} disabled={isTodayCollectionClosed || statusRecord?.isRouteTagged} aria-label={`Gestión de ${row.unitId}`}>
            <option value="pending">Pendiente</option><option value="contacted">Contactado</option>
            {savedOutcome && savedOutcome.value !== "contacted" ? <option value={savedOutcome.value}>{savedOutcome.label}</option> : null}
          </select>
          {managementValue === "pending" && !isTodayCollectionClosed ? <small className="ar-collector-result-help">El check de Mañana guardado permite avanzar; Contactado registra el resultado.</small> : null}
        </div> : null}
      </div> : null}
    </div>;

    return (
      <tr className="ar-card-row ar-essential-table-row">
        <td colSpan={4} className="ar-card-cell">
          <article className={`ar-essential-card ar-collection-workspace ${isOperationallyActive ? "is-active" : "is-automatic"}`}>
            <section className="ar-essential-identity">
              <div className="ar-collector-person">
              <div className="ar-essential-unit-line">
                <div className="ar-essential-unit-concept">
                <button type="button" className="ar-essential-unit" onClick={() => onSelectDetail(row)}>
                  {row.unitId}
                </button>
                {isParts && <InstallmentConceptBadge settled={row.totalPending <= 0 && row.installmentsRemaining <= 0} />}
                </div>
                <ClientTenureTrafficLight profile={clientTenureProfile} hasClient={row.hasActiveClient} />
              </div>
              <div className="ar-collector-person-details">
                <strong className="ar-essential-client-name" title={row.name}>{row.name}</strong>
                {onEditUnitStatus && operationalStatus !== "provisional_rental" ? <button
                  type="button"
                  className={`${clientOperationalStatusTone(operationalStatus)} ar-unit-status-edit`}
                  aria-label={`Cambiar estado de ${row.unitId}: ${clientOperationalStatusLabel(operationalStatus)}`}
                  aria-haspopup="dialog"
                  title="Cambiar el estado de la unidad"
                  onClick={() => onEditUnitStatus(row)}
                  disabled={reservationLocked}
                >
                  {clientOperationalStatusLabel(operationalStatus)}
                  <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
                </button> : <span className={clientOperationalStatusTone(operationalStatus)} title={operationalStatus === "provisional_rental" ? "Gestiona este estado desde el alquiler provisional." : undefined}>
                  {clientOperationalStatusLabel(operationalStatus)}
                </span>}
              </div>
              </div>
              <div className="ar-collector-context">
              <div className="ar-essential-last-payment">
                <span>Último pago</span>
                <strong>{paymentDate}{row.lastPaymentDate ? ` · ${paymentRelative}` : ""}</strong>
              </div>
              <div className="ar-essential-plan"><span>Plan de pago</span><strong>{planLabel}</strong></div>
              <button type="button" className="ar-history-open" aria-expanded={isPaymentHistoryOpen}
                onClick={() => setIsPaymentHistoryOpen(current => !current)}>Historial de pagos</button>
              </div>
              <SundayReservationPanel unit={row.unitId} />
              {unitNavigation}
            </section>
            <fieldset className="ar-sunday-reservation-fields" disabled={reservationLocked}
              onClickCapture={event => { if (reservationLocked && (event.target as Element).closest("a,button,input,textarea,select")) { event.preventDefault(); event.stopPropagation(); } }}>
            {isPaymentHistoryOpen ? <ReceivablePaymentHistory key={row.id} row={row} owner={dataOwnerUserId} payments={historyPayments}
              historyLoaded={isPaymentHistoryLoaded} today={todayDateKey} onClose={() => setIsPaymentHistoryOpen(false)} /> : <>
            <section className={`ar-essential-financial ${weeklyRentSummary ? "has-weekly-summary" : ""}`} aria-label={`Información de cuenta de ${row.unitId}`}>
              {isParts && <>
                <div className="ar-installment-concept"><p>Las cuotas de esta cuenta corresponden al saldo de piezas.</p></div>
                <div className="ar-parts-summary"><span>Cuotas de piezas pendientes: <b>{row.installmentsRemaining}</b></span><span>Valor de la cuota: <b>{formatCurrency(row.rentAmount)}</b></span></div>
              </>}
              <div className="ar-financial-heading"><h2 className="ar-section-title">{isParts ? "Saldo de piezas" : "Deuda del cliente"}</h2>
                {expectedPaymentAlert ? <button type="button" className="ar-collector-calculation-toggle" onClick={() => setIsPaymentAlertCalculationOpen(current => !current)} aria-expanded={isPaymentAlertCalculationOpen}>{isPaymentAlertCalculationOpen ? "Ocultar cálculo de las letras" : "Ver cálculo de las letras vencidas"}</button> : null}
              </div>
            <section className={`ar-collector-focus ar-collector-focus--${focus.tone}`} aria-label={`Situación de cobro de ${row.unitId}`}>
              <div className="ar-collector-focus-copy"><strong>{focus.title}</strong><p>{focus.message}</p></div>
              {focusAction ? "href" in focusAction ? <a className="ar-collector-next-action" href={focusAction.href} target="_blank" rel="noopener noreferrer">{focusAction.label}</a> : <button type="button" className="ar-collector-next-action" onClick={focusAction.run}>{focusAction.label}</button> : null}
            </section>
              <div className="ar-collector-debt-list">
                {openBalances.length > 0 ? <div className="ar-debt-open" role="group" aria-label="Conceptos con saldo">{openBalances.map(renderBalance)}</div> : null}
                {clearBalances.length > 0 ? <div className="ar-debt-clear" role="group" aria-label="Conceptos sin saldo"><span className="ar-debt-clear-caption">Sin saldo</span><div>{clearBalances.map(renderBalance)}</div></div> : null}
              </div>
              {weeklyRentSummary ? <WeeklyRentProgress summary={weeklyRentSummary} ready={paymentsTodayReady} isParts={isParts} /> : null}
              {visibleRiskSignals.length > 0 ? (
                <div className="ar-risk-signals" aria-label={`Señales de riesgo de ${row.unitId}`}>
                  {visibleRiskSignals.map((signal) => (
                    <div className={`ar-risk-signal ar-risk-signal--${signal.kind}`} key={signal.kind}>
                      <span className="ar-risk-signal-icon" aria-hidden="true">
                        {signal.kind === "new_client" ? "N" : signal.kind === "repeated_underpayment" ? "↓" : "$"}
                      </span>
                      <span className="ar-risk-signal-copy">
                        <strong>{signal.title}</strong>
                        <small>{signal.message}</small>
                      </span>
                      {signal.valueLabel ? <b>{signal.valueLabel}</b> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {expectedPaymentAlert && isPaymentAlertCalculationOpen ? (
                <div className={`ar-payment-alert ar-payment-alert--${expectedPaymentAlert.kind}`}>
                  <div className="ar-payment-alert-icon" aria-hidden="true">!</div>
                  <div className="ar-payment-alert-copy">
                    <div className="ar-payment-alert-heading">
                      <strong>{expectedPaymentAlert.title}</strong>
                      <b>
                        {expectedPaymentAlert.overdueInstallments} letra{expectedPaymentAlert.overdueInstallments === 1 ? "" : "s"} pendiente{expectedPaymentAlert.overdueInstallments === 1 ? "" : "s"}
                        {" · "}{formatCurrency(expectedPaymentAlert.totalOverdueAmount)} vencido
                      </b>
                    </div>
                    <span>{expectedPaymentAlert.message}</span>
                    {expectedPaymentAlert.kind === "partial" ? (
                      <span className="ar-payment-alert-oldest">
                        Letra más antigua: pagó {formatCurrency(expectedPaymentAlert.amountAppliedToOldestInstallment)} de {formatCurrency(expectedPaymentAlert.installmentAmount)}; faltan <strong>{formatCurrency(expectedPaymentAlert.amountMissingFromOldestInstallment)}</strong>.
                      </span>
                    ) : null}
                    {isPaymentAlertCalculationOpen ? (
                      <div className="ar-payment-alert-breakdown">
                        {expectedPaymentAlert.kind === "partial" ? (
                          <>
                            <span>
                              <strong>Letra más antigua · parcial</strong>
                              <b>{formatCurrency(expectedPaymentAlert.amountMissingFromOldestInstallment)} pendiente</b>
                            </span>
                            {expectedPaymentAlert.fullUnpaidInstallments > 0 ? (
                              <span>
                                <strong>
                                  {expectedPaymentAlert.fullUnpaidInstallments} letra{expectedPaymentAlert.fullUnpaidInstallments === 1 ? "" : "s"} completa{expectedPaymentAlert.fullUnpaidInstallments === 1 ? "" : "s"} sin cubrir
                                </strong>
                                <b>{formatCurrency(expectedPaymentAlert.fullUnpaidAmount)}</b>
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span>
                            <strong>{expectedPaymentAlert.calculationLabel}</strong>
                          </span>
                        )}
                        <span className="ar-payment-alert-breakdown-total">
                          <strong>Total vencido</strong>
                          <b>{formatCurrency(expectedPaymentAlert.totalOverdueAmount)}</b>
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            <section className="ar-essential-followup">
              <div className="ar-collector-action-heading">
                <h2 className="ar-section-title">{!isOperationallyActive || noManagement ? "Revisión de la unidad" : "Gestión del cliente"}</h2>
                {paymentsTodayReady && paymentToday && paymentToday.amount > 0
                  ? <span className="ar-client-payment-today" aria-label={`Abonado hoy: ${formatCurrency(paymentToday.amount)}`} title={`${paymentToday.count} ${paymentToday.count === 1 ? "abono aplicado" : "abonos aplicados"} hoy`}><span>Abonado hoy</span><strong>{formatCurrency(paymentToday.amount)}</strong></span>
                  : isOperationallyActive && !noManagement && !checkingCommitment && totalOutstandingBalance > 0 && !contactUrl ? <span className="ar-collector-no-phone">Sin teléfono registrado</span> : null}
              </div>
              {noManagement || checkingCommitment ? <div className={`ar-period-management-status ${noManagement ? "is-covered" : ""}`} role="status">
                <strong>{reviewingPayment ? "Revisar el desglose de los pagos" : checkingCommitment ? "Verificando pagos del período" : commitmentCovered ? `${isParts ? "Piezas" : "Renta"} y compromiso al día` : "No hay cobro exigible en este período"}</strong>
                <p>{reviewingPayment ? "Esta unidad no se incluye en los pendientes. Puedes consultar sus pagos y continuar con las demás unidades." : checkingCommitment ? "No se solicitará una gestión basándose solo en el saldo acumulado mientras se comprueban los pagos." : isOperationallyReviewed ? "Saldos revisados en el grupo de WhatsApp. El contacto con el cliente es opcional." : "El contacto con el cliente es opcional. Revisa los saldos en el grupo de WhatsApp para completar el primer recorrido del día."}</p>
                {collectionRequirement?.period && collectionRequirement.reason !== "not_due" ? <span>{formatDate(new Date(collectionRequirement.period.start + "T12:00:00"))} — {formatDate(new Date(collectionRequirement.period.end + "T12:00:00"))}</span> : null}
                {noManagement && collectionRequirement?.period?.next ? <small>Próximo compromiso: {formatDate(new Date(collectionRequirement.period.next + "T12:00:00"))}</small> : null}
              </div> : null}
              {noManagement ? operationalReviewFields : null}
              <details className={`ar-optional-collection ${noManagement || checkingCommitment ? "is-optional" : "is-required"}`} open={!noManagement && !checkingCommitment || optionalCollectionOpen}
                onToggle={event=>setOptionalCollectionOpen(event.currentTarget.classList.contains("is-optional") && event.currentTarget.open)}>
                <summary>{noManagement ? "Registrar contacto opcional" : checkingCommitment ? "Ver gestión opcional" : "Gestión"}</summary>
              <div className="ar-collector-contact-actions">
                {isOperationallyActive && totalOutstandingBalance > 0 && contactUrl && !(focusAction && "href" in focusAction) ? <a className="ar-collector-contact-button" href={contactUrl} target="_blank" rel="noopener noreferrer">Abrir WhatsApp <span>{row.whatsAppPhone}</span></a> : null}
              </div>
              {isOperationallyActive ? collectionFields : null}
              <div className="ar-essential-management ar-collector-management-extra">
                {isOperationallyActive ? (
                  <>
                    {(
                      <>
                        <div className="ar-daily-contact-header">
                          <span className="ar-essential-label">Contactos de hoy</span>
                          <strong>{completedContactCount}/3</strong>
                        </div>
                        <div className="ar-daily-contact-checklist" role="group" aria-label={`Contactos de hoy para ${row.unitId}`}>
                          {DAILY_CONTACT_SHIFT_OPTIONS.map((option) => (
                            <span key={`${option.key}-label`} className="ar-daily-contact-shift-label">{option.label}</span>
                          ))}
                          {DAILY_CONTACT_SHIFT_OPTIONS.map((option, index) => {
                            const access = contactShiftAccess?.[option.key];
                            if (access?.locked) return <span key={option.key} className="ar-daily-contact-check ar-daily-contact-locked" role="note"
                              aria-label={`${option.label} bloqueada: ${access.reason}`} title={access.reason}>🔒<small>{option.key === "morning" ? "Comprobando" : option.key === "afternoon" ? "Completa Mañana" : "Completa Tarde"}</small></span>;
                            const attempt = dailyContactAttempts[option.key];
                            const saveState = dailyContactSaveStates?.[option.key];
                            const isFutureShift = index > currentContactShiftIndex;
                            const attemptDate = attempt?.updatedAt ? new Date(attempt.updatedAt) : null;
                            const attemptTime = attemptDate && !Number.isNaN(attemptDate.getTime())
                              ? attemptDate.toLocaleTimeString("es-PA", { hour: "numeric", minute: "2-digit" })
                              : "";
                            return (
                              <label
                                key={option.key}
                                className={`ar-daily-contact-check ${attempt?.result === "contacted" ? "is-checked" : ""} ${saveState ? `is-${saveState}` : ""}`}
                                title={saveState === "error"
                                  ? "No se pudo guardar en la nube. Intenta nuevamente."
                                  : saveState === "saving"
                                    ? "Guardando en la nube..."
                                    : attemptTime
                                      ? `Contactado a las ${attemptTime}`
                                      : isFutureShift ? "Aún no corresponde" : "Marcar como contactado"}
                              >
                                <input
                                  type="checkbox"
                                  checked={attempt?.result === "contacted"}
                                  onChange={(event) => onDailyContactAttemptChange(row.id, option.key, event.target.checked ? "contacted" : "pending")}
                                  disabled={isTodayCollectionClosed || isFutureShift || saveState === "saving"}
                                  aria-busy={saveState === "saving"}
                                  aria-label={`${option.label}: contactado con ${row.unitId}`}
                                />
                              </label>
                            );
                          })}
                        </div>
                        {dailyContactSaveState ? (
                          <div
                            className={`ar-daily-contact-save-state is-${dailyContactSaveState}`}
                            role={dailyContactSaveState === "error" ? "alert" : "status"}
                            aria-live="polite"
                          >
                            {dailyContactSaveState === "saving"
                              ? "Guardando en la nube..."
                              : dailyContactSaveState === "saved"
                                ? "Guardado ✓"
                                : "Error al guardar. Intenta otra vez."}
                          </div>
                        ) : null}
                      </>
                    )}
                  </>
                ) : (
                  operationalReviewFields
                )}
              </div>

              {!isOperationallyActive ? collectionFields : null}
              <div className="ar-collector-tools">
                <button type="button" className={`ar-essential-statement-button ${isCopyingBalanceImage ? "is-copying" : ""}`} onClick={() => void handleCopyBalanceImage()} disabled={isCopyingBalanceImage} title={balanceImageTitle} aria-label={balanceImageTitle}>
                  {isCopyingBalanceImage ? <><span className="ar-copy-spinner" aria-hidden="true" /><span>Preparando...</span></> : <><BalanceImageIcon /><span>Copiar estado de cuenta</span></>}
                </button>
                {routeControls}
              </div>
              </details>
            </section>
            </>}
            </fieldset>
          </article>
          {renderRouteRemovalModal()}
        </td>
      </tr>
    );
  }

  function renderCutCell(cutKey: CollectionCutKey) {
    const item = collectionCutItems[cutKey];
    const isRouteTagged = !!statusRecord?.isRouteTagged;
    const rawValue = isRouteTagged
      ? "pending"
      : item?.collectionStatus ?? (cutKey === "night" ? statusRecord?.status : undefined) ?? defaultCollectionStatus(row, operationalStatus, cutKey);
    const baseStatusOptions = workflowTab === "route" ? ROUTE_COLLECTION_STATUS_OPTIONS : getStatusOptionsForCut(cutKey);
    const statusOptions = baseStatusOptions;
    const value = statusOptions.some((option) => option.value === rawValue) ? rawValue : "";
    const selectedStatusHelp = value ? COLLECTION_STATUS_HELP[value as CollectionStatus] : undefined;
    return (
      <div className={`ar-cut-stack-row ar-cut-stack-row--${cutKey}`}>
        <div className="ar-cut-stack-head">
          <span className="ar-cut-stack-label">{cutDisplayLabel(cutKey)}</span>
          <span className={clientOperationalStatusTone(operationalStatus)}>
            {clientOperationalStatusLabel(operationalStatus)}
          </span>
          {!row.hasActiveClient ? <span className="ar-mini-badge ar-mini-badge--muted">Sin cliente</span> : null}
        </div>
        <div className="ar-cut-cell-content">
          <select
            className={`ar-cut-select ar-cut-select--${value || "empty"}`}
            value={value}
            title={selectedStatusHelp}
            aria-label={selectedStatusHelp ? `Gestion: ${selectedStatusHelp}` : "Gestion"}
            onChange={(event) => onCollectionCutStatusChange(cutKey, row.id, event.target.value)}
            disabled={isTodayCollectionClosed || isRouteTagged}
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value} title={option.description}>{option.label}</option>
            ))}
          </select>
          {isRouteTagged || canSendToRoute ? <div className={`ar-route-inline-control ${isRouteTagged ? "is-active" : ""}`}>
            {workflowTab === "management" ? (
              isRouteTagged ? (
                <>
                  <div className="ar-route-primary-actions">
                    <button
                      type="button"
                      className={`button ghost small ar-route-tag-toggle is-active ar-route-tag-toggle--${routeUrgency}`}
                      onClick={() => onRouteTagChange(row.id, false)}
                      disabled={isTodayCollectionClosed}
                      aria-pressed="true"
                      title="Quitar etiqueta En ruta"
                    >
                      En ruta{routeUrgency !== "normal" ? ` · ${routeUrgencyLabel}` : ""} ×
                    </button>
                    <button
                      type="button"
                      className={`button small ar-route-details-button ${isRoutePreparationComplete ? "is-complete" : "needs-action"}`}
                      onClick={openExistingRoutePreparation}
                      disabled={isTodayCollectionClosed}
                    >
                      {isRoutePreparationComplete ? "Ver detalles" : "Completar ruta"}
                    </button>
                  </div>
                  <div className="ar-route-compact-summary" aria-label={`Resumen de ruta de ${row.unitId}`}>
                    <span title="Saldo para liberar"><strong>{routeReleaseAmount ? formatCurrency(routeReleaseAmount) : "Monto pendiente"}</strong></span>
                    <span title="Ruta asignada"><strong>{routeAssignment || "Ruta pendiente"}</strong></span>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="button ghost small ar-route-tag-toggle"
                  onClick={openNewRoutePreparation}
                  disabled={isTodayCollectionClosed}
                  aria-pressed="false"
                >
                  Enviar a ruta
                </button>
              )
            ) : <span className="ar-route-tab-handoff">Pendiente · En ruta</span>}
          </div> : null}
          {item?.comment ? (
            <span className="hint ar-cut-comment">Comentario: {item.comment}</span>
          ) : null}
          <div className="ar-cut-actions">
            {workflowTab === "route" ? <span>En ruta</span> : null}
            {item?.managementComment ? <span>{item.managementComment}</span> : null}
          </div>
        </div>
      </div>
    );
  }

  const showContactTimeSupport = workflowTab === "management" && statusRecord?.status === "pending";
  const contactMeta = contactTimeMeta(statusRecord?.contactTime, now);

  return (
    <tr className="ar-card-row">
      <td colSpan={4} className="ar-card-cell">
        <article className={`ar-receivable-card ${isRouteHighlighted ? "ar-receivable-card--route" : ""}`}>
          <div className="ar-card-finance">
            <div className="ar-client-money-main">
              <div className="ar-client-summary-grid">
                <div className="ar-card-actions ar-card-actions--compact">
                  <div className="ar-unit-stack">
                    <div className="ar-unit-quick-actions">
                        <button
                          type="button"
                          className={`button small ar-whatsapp-phone-edit ar-whatsapp-image-button ${isCopyingBalanceImage ? "ar-whatsapp-image-button--copying" : ""}`}
                          onClick={() => void handleCopyBalanceImage()}
                          disabled={isTodayCollectionClosed || isCopyingBalanceImage}
                          title={balanceImageTitle}
                          aria-label={balanceImageTitle}
                        >
                          {isCopyingBalanceImage ? (
                            <>
                              <span className="ar-copy-spinner" aria-hidden="true" />
                              <span>Copiando...</span>
                            </>
                          ) : (
                            <>
                              <BalanceImageIcon />
                              <span>Compartir estado</span>
                            </>
                          )}
                        </button>
                        {!isRouteWorkflow && showStatementSuggestion ? (
                          <button
                            type="button"
                            className={`history-send-button ${whatsAppIsResolved ? "history-send-button--sent" : "history-send-button--pending"}`}
                            onClick={handleConfirmWhatsAppSent}
                            disabled={isTodayCollectionClosed || whatsAppIsResolved}
                            title={deliveryStatusTitle}
                            aria-label={deliveryStatusTitle}
                          >
                            <span aria-hidden="true">{whatsAppIsResolved ? "OK" : "..."}</span>
                            {whatsAppIsResolved ? "Enviado" : "Sugerido"}
                          </button>
                        ) : null}
                    </div>
                    <div className="ar-unit-heading">
                      <strong className="ar-unit-id">{row.unitId}</strong>
                      <span className={clientOperationalStatusTone(operationalStatus)}>
                        {clientOperationalStatusLabel(operationalStatus)}
                      </span>
                    </div>
                    {!isRouteWorkflow && groupedWhatsAppUnits.length > 0 ? (
                      <span
                        className="ar-whatsapp-group-badge"
                        title={`Mensaje conjunto: ${[row.unitId, ...groupedWhatsAppUnits].join(", ")}`}
                      >
                        +{groupedWhatsAppUnits.length} unidad{groupedWhatsAppUnits.length === 1 ? "" : "es"}
                      </span>
                    ) : null}
                    <span className="ar-unit-client-name" title={row.name}>{row.name}</span>
                    <div className="ar-unit-collection-meta">
                      <span className={`ar-last-payment-date ${lastPaymentIsToday ? "ar-last-payment-date--today" : ""}`}>
                        {lastPaymentLabel(row.lastPaymentDate, now)}
                      </span>
                      <span className={stateToneClass(row.state)}>{STATE_LABEL[row.state]}</span>
                    </div>
                  </div>
                </div>
                <div className="ar-client-summary-main">
                  {isRouteWorkflow ? (
                    <span className="debt-meta ar-rent-line amount-debt">
                      Total a gestionar: {formatCurrency(totalDue)}
                    </span>
                  ) : null}
                  {isRouteWorkflow ? (
                    <div className="ar-card-key-grid ar-card-key-grid--route">
                      <span className="ar-metric-chip ar-metric-chip--debt">
                        <small>Renta vencida</small>
                        <strong className="ar-overdue-chip-amount">{formatCurrency(row.overdueBalance)}</strong>
                        {overdueInstallmentsText(row.overdueBalance, row.rentAmount) ? (
                          <em className="ar-overdue-chip-installments">{overdueInstallmentsText(row.overdueBalance, row.rentAmount)}</em>
                        ) : null}
                      </span>
                      <span className="ar-metric-chip ar-metric-chip--debt"><small>Otros cargos</small>{formatCurrency(row.totalOtherCharges)}</span>
                      <span className="ar-metric-chip ar-metric-chip--late"><small>Atraso</small>{row.daysLate > 0 ? `${row.daysLate} dias` : "Sin atraso"}</span>
                    </div>
                  ) : (
                    <div className="ar-card-key-grid">
                      <span className="ar-metric-chip ar-metric-chip--debt">
                        <small>Renta vencida</small>
                        <strong className="ar-overdue-chip-amount">{formatCurrency(row.overdueBalance)}</strong>
                        {overdueInstallmentsText(row.overdueBalance, row.rentAmount) ? (
                          <em className="ar-overdue-chip-installments">{overdueInstallmentsText(row.overdueBalance, row.rentAmount)}</em>
                        ) : null}
                      </span>
                      <span className="ar-metric-chip ar-metric-chip--date"><small>Proximo</small>{dateKeyLabel(row.nextDueDate)}</span>
                      <span className="ar-metric-chip ar-metric-chip--late"><small>Atraso</small>{row.daysLate > 0 ? `${row.daysLate} dias` : "Sin atraso"}</span>
                      <span className="ar-metric-chip ar-metric-chip--debt"><small>Total general</small>{formatCurrency(totalDue)}</span>
                      <span className={`ar-metric-chip ar-metric-chip--plan ar-metric-chip--plan-${row.hasActiveClient ? row.plan : "none"}`}>
                        <small>Plan</small>
                        <strong className="ar-plan-chip-name">{planDetailLabel(row)}</strong>
                        {row.hasActiveClient && row.rentAmount > 0 ? (
                          <em className="ar-plan-chip-rent">Letra {formatCurrency(row.rentAmount)}</em>
                        ) : null}
                      </span>
                      <span className="ar-metric-chip ar-metric-chip--debt"><small>Otros cargos</small>{formatCurrency(row.totalOtherCharges)}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="ar-card-workflow">
            <div className="ar-card-management ar-cut-cell ar-cut-cell--stacked">
              <div className="ar-cut-stack">
                {visibleCutOptions.map((option) => (
                  <div key={option.key}>
                    {renderCutCell(option.key)}
                  </div>
                ))}
              </div>
            </div>
            <div className="ar-note-shell ar-support-note-cell">
              <span className="ar-note-title">Nota</span>
              {showContactTimeSupport ? (
                <div className={`ar-contact-time-note ar-contact-time-note--${contactMeta.tone}`}>
                  <span>{contactMeta.label}</span>
                  <label title={statusRecord?.contactTime ? `Editar hora ${statusRecord.contactTime}` : "Agregar hora de contacto"}>
                    <input
                      className="ar-contact-time-input"
                      type="text"
                      list={`contact-time-options-${row.id}`}
                      value={contactTimeDraft}
                      onChange={(event) => handleContactTimeDraftChange(event.target.value)}
                      onBlur={handleContactTimeDraftBlur}
                      disabled={isTodayCollectionClosed}
                      placeholder="8:30 AM"
                      maxLength={8}
                      aria-label={`Hora de contacto de ${row.unitId}`}
                    />
                    <datalist id={`contact-time-options-${row.id}`}>
                      {CONTACT_TIME_OPTIONS.map((time) => (
                        <option key={time} value={time}>{time}</option>
                      ))}
                    </datalist>
                  </label>
                </div>
              ) : null}
              <textarea
                className="ar-support-note-inline"
                value={statusRecord?.supportNote ?? ""}
                onChange={(event) => onSupportNoteChange(row.id, event.target.value)}
                onBlur={onPersistPendingChanges}
                placeholder="Escribe una nota rapida..."
                maxLength={300}
                rows={3}
                disabled={isTodayCollectionClosed}
              />
            </div>
          </div>
        </article>
        {isRouteModalOpen && typeof document !== "undefined" ? createPortal(
          <div className="modal-overlay ar-route-modal-overlay" onClick={closeRoutePreparationModal}>
            <div
              className="modal ar-route-preparation-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby={`route-modal-title-${row.id}`}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header ar-route-modal-header">
                <div>
                  <span className="ar-route-modal-kicker">Preparación de cobro</span>
                  <h2 id={`route-modal-title-${row.id}`}>{row.unitId} · {row.name}</h2>
                </div>
                <button type="button" className="modal-close" onClick={closeRoutePreparationModal} aria-label="Cerrar">×</button>
              </div>
              <div className="ar-route-modal-body">
                <div className={`ar-route-modal-readiness ${isModalRoutePreparationComplete ? "is-complete" : "needs-action"}`}>
                  <strong>{isModalRoutePreparationComplete ? "Lista para envío automático" : "Falta completar la ruta"}</strong>
                  <span>
                    {isModalRoutePreparationComplete
                      ? "Se enviará automáticamente a Ruta en calle al guardar."
                      : `Falta: ${modalMissingRouteRequirements.join(" y ")}.`}
                  </span>
                </div>
                <div className="ar-route-modal-grid">
                  <label className={!(Number(modalReleaseAmount) > 0) ? "is-required-missing" : undefined}>
                    <span>Libera con {!(Number(modalReleaseAmount) > 0) ? "· Requerido" : ""}</span>
                    <input
                      className="ar-route-release-input"
                      type="number"
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      value={modalReleaseAmount}
                      onChange={(event) => routePreparationDraft
                        ? setRoutePreparationDraft((current) => current ? { ...current, releaseAmount: event.target.value } : current)
                        : onRouteReleaseAmountChange(row.id, event.target.value)}
                      placeholder={row.overdueBalance > 0 ? row.overdueBalance.toFixed(2) : "0.00"}
                      disabled={isTodayCollectionClosed}
                      aria-label={`Saldo para liberar de ${row.unitId}`}
                    />
                  </label>
                  <label className={!modalRouteAssignment ? "is-required-missing" : undefined}>
                    <span>Ruta {!modalRouteAssignment ? "· Requerida" : ""}</span>
                    {customRouteEditorOpen || (!!modalRouteAssignment && !ROUTE_ASSIGNMENT_OPTIONS.includes(modalRouteAssignment)) ? (
                      <input
                        type="text"
                        value={modalRouteAssignment}
                        onChange={(event) => routePreparationDraft
                          ? setRoutePreparationDraft((current) => current ? { ...current, routeAssignment: event.target.value } : current)
                          : onRouteAssignmentChange(row.id, event.target.value)}
                        onBlur={(event) => {
                          const normalized = normalizeRouteAssignment(event.target.value);
                          if (event.target.value !== (normalized ?? "")) {
                            if (routePreparationDraft) setRoutePreparationDraft((current) => current ? { ...current, routeAssignment: normalized ?? "" } : current);
                            else onRouteAssignmentChange(row.id, normalized ?? "");
                          }
                          if (!normalized) setCustomRouteEditorOpen(false);
                        }}
                        placeholder="Escribe ruta"
                        maxLength={12}
                        disabled={isTodayCollectionClosed}
                      />
                    ) : (
                      <select
                        value={modalRouteAssignment}
                        onChange={(event) => {
                          if (event.target.value === "__custom") {
                            setCustomRouteEditorOpen(true);
                            if (routePreparationDraft) setRoutePreparationDraft((current) => current ? { ...current, routeAssignment: "" } : current);
                            else onRouteAssignmentChange(row.id, "");
                            return;
                          }
                          if (routePreparationDraft) setRoutePreparationDraft((current) => current ? { ...current, routeAssignment: event.target.value } : current);
                          else onRouteAssignmentChange(row.id, event.target.value);
                        }}
                        disabled={isTodayCollectionClosed}
                      >
                        <option value="">Sin ruta</option>
                        {ROUTE_ASSIGNMENT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                        <option value="__custom">Otra</option>
                      </select>
                    )}
                  </label>
                  <label>
                    <span>Tipo de gestión</span>
                    <select
                      value={modalManagementType}
                      onChange={(event) => routePreparationDraft
                        ? setRoutePreparationDraft((current) => current ? { ...current, managementType: event.target.value as FieldManagementType } : current)
                        : onRouteManagementTypeChange(row.id, event.target.value as FieldManagementType)}
                      disabled={isTodayCollectionClosed}
                    >
                      <option value="solo_cobrar">Solo cobrar</option>
                      <option value="cobrar_o_quitar">Cobrar o quitar</option>
                      <option value="desiste">Desiste</option>
                      <option value="quitar">Quitar</option>
                    </select>
                  </label>
                  <label>
                    <span>Urgencia</span>
                    <select
                      value={modalUrgency}
                      onChange={(event) => routePreparationDraft
                        ? setRoutePreparationDraft((current) => current ? { ...current, urgency: event.target.value as RouteUrgency } : current)
                        : onRouteUrgencyChange(row.id, event.target.value as RouteUrgency)}
                      disabled={isTodayCollectionClosed}
                    >
                      {ROUTE_URGENCY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                  <label className="ar-route-modal-comment">
                    <span>Comentario</span>
                    <textarea
                      value={modalComment}
                      onChange={(event) => routePreparationDraft
                        ? setRoutePreparationDraft((current) => current ? { ...current, comment: event.target.value } : current)
                        : onRouteManagementCommentChange(row.id, event.target.value)}
                      placeholder="Comentario para el cobrador..."
                      maxLength={25}
                      rows={3}
                      disabled={isTodayCollectionClosed}
                    />
                  </label>
                </div>
              </div>
              <div className="ar-route-modal-actions">
                <button type="button" className="button ghost" onClick={() => {
                  if (routePreparationDraft) closeRoutePreparationModal();
                  else {
                    closeRoutePreparationModal();
                    openRouteRemoval();
                  }
                }} disabled={isTodayCollectionClosed}>
                  {routePreparationDraft ? "Cancelar" : "Quitar de ruta"}
                </button>
                <button type="button" className="button primary" onClick={finishRoutePreparation} disabled={!isModalRoutePreparationComplete}>
                  Listo
                </button>
              </div>
            </div>
          </div>,
          document.body
        ) : null}
        {renderRouteRemovalModal()}
      </td>
    </tr>
  );
}

export const ReceivableTableRow = memo(ReceivableTableRowComponent, (previous, next) => (
  previous.otherChargesRetention === next.otherChargesRetention &&
  previous.collectionRequirement === next.collectionRequirement &&
  previous.dataOwnerUserId === next.dataOwnerUserId &&
  previous.historyPayments === next.historyPayments &&
  previous.isPaymentHistoryLoaded === next.isPaymentHistoryLoaded &&
  previous.row === next.row &&
  previous.riskSignals === next.riskSignals &&
  previous.statusRecord === next.statusRecord &&
  previous.operationalStatus === next.operationalStatus &&
  previous.onEditUnitStatus === next.onEditUnitStatus &&
  previous.tenureLabel === next.tenureLabel &&
  previous.clientTenureProfile === next.clientTenureProfile &&
  previous.paymentToday === next.paymentToday &&
  previous.weeklyRentSummary === next.weeklyRentSummary &&
  previous.paymentsTodayReady === next.paymentsTodayReady &&
  previous.todayDateKey === next.todayDateKey &&
  previous.isTodayCollectionClosed === next.isTodayCollectionClosed &&
  previous.workflowTab === next.workflowTab &&
  previous.collectionCutItems === next.collectionCutItems &&
  previous.visibleCutKey === next.visibleCutKey &&
  previous.whatsAppMessage === next.whatsAppMessage &&
  previous.whatsAppGroupRows === next.whatsAppGroupRows &&
  previous.statementGroupRows === next.statementGroupRows &&
  previous.onCollectionCutStatusChange === next.onCollectionCutStatusChange &&
  previous.onCollectionCutCommentChange === next.onCollectionCutCommentChange &&
  previous.onRouteTagChange === next.onRouteTagChange &&
  previous.onRouteManagementTypeChange === next.onRouteManagementTypeChange &&
  previous.onRouteManagementCommentChange === next.onRouteManagementCommentChange &&
  previous.onRouteAssignmentChange === next.onRouteAssignmentChange &&
  previous.onRouteUrgencyChange === next.onRouteUrgencyChange &&
  previous.onRouteReleaseAmountChange === next.onRouteReleaseAmountChange &&
  previous.onWhatsAppMessageSent === next.onWhatsAppMessageSent &&
  previous.onSupportNoteChange === next.onSupportNoteChange &&
  previous.onContactTimeChange === next.onContactTimeChange
  && previous.onPersistPendingChanges === next.onPersistPendingChanges
  && previous.dailyContactCloudAttempts === next.dailyContactCloudAttempts
  && previous.dailyContactSaveStates === next.dailyContactSaveStates
  && previous.contactShiftAccess === next.contactShiftAccess
  && previous.onDailyContactAttemptChange === next.onDailyContactAttemptChange
  && previous.onOperationalReviewChange === next.onOperationalReviewChange
  && previous.onOpenRoutePreparation === next.onOpenRoutePreparation
  && previous.onOpenRoute === next.onOpenRoute
  && previous.onNextUnit === next.onNextUnit
  && previous.unitNavigation === next.unitNavigation
));
