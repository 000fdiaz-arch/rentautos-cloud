import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ReceivablesV21Page from "../src/pages/ReceivablesV21Page";
import ClientsPage from "../src/pages/ClientsPage";
import { buildManualPaymentTransaction } from "../src/pages/payments/manualPaymentWorkflow";
import { formatCurrency } from "../src/format";
import { ReceiptCardContent, resolvePaymentReceiptFormat, type ReceiptFormat } from "../src/components/PaymentReceipt";
import type { Client, Payment } from "../src/types";
import "../src/styles.css";
import "../src/components/installmentConcept.css";
import "./cuotas-piezas.css";

// Fictional local fixtures. Start with scripts/preview-piezas.mjs to disable cloud access.
const today = new Date();
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const lastMonday = new Date(today);
lastMonday.setDate(today.getDate() - (today.getDay() + 6) % 7);
const created = new Date(lastMonday);
created.setDate(created.getDate() - 19 * 7);
const baseClient: Client = {
  id: "local-preview-parts-a25", unitId: "A25", name: "Cliente de ejemplo A25",
  installmentConcept: "parts", frequency: "weekly", weeklyChargeDay: "monday", rentAmount: 50,
  installmentsAgreed: 20, installmentsIssued: 20, installmentsPaid: 8, installmentsRemaining: 12,
  balance: 600, advanceBalance: 0, savings: 0, otherCharges: [], status: "activo",
  createdAt: created.toISOString(), firstChargeDate: dateKey(created), lastChargeDate: dateKey(lastMonday)
};
const basePayment: Payment = {
  id: "local-preview-parts-payment", receiptNumber: "EJEMPLO-001245", clientId: baseClient.id,
  installmentConcept: "parts", clientName: baseClient.name, clientUnit: "A25",
  dateApplied: dateKey(today), createdAt: today.toISOString(), paymentMethod: "Efectivo",
  amountReceived: 50, appliedToRent: 50, centavosAhorro: 0, installmentsDeducted: 1,
  balanceBefore: 650, balanceAfter: 600, savingsBefore: 0, savingsAfter: 0,
  installmentsPaidAfter: 8, installmentsRemainingAfter: 12,
  rentAmount: 50, frequency: "weekly", weeklyChargeDay: "monday",
  otherChargesApplied: [], otherChargesDueAfter: [],
};

function PartsPreview() {
  const [tab, setTab] = useState<"clients" | "receivables" | "invoice">("receivables");
  const [clients, setClients] = useState<Client[]>(() => {
    try { return JSON.parse(localStorage.getItem("rentautos.preview.parts.clients.v1") ?? "null") ?? [baseClient]; }
    catch { return [baseClient]; }
  });
  const [isAdmin, setIsAdmin] = useState(true);
  const [payment, setPayment] = useState(basePayment);
  const [format, setFormat] = useState<ReceiptFormat>("history");
  const effectiveFormat = resolvePaymentReceiptFormat(payment, format);
  const showNewReceipt = () => {
    const client = clients.find(item => item.id === baseClient.id)!;
    const result = buildManualPaymentTransaction({ clients, payments: [basePayment], selectedClient: client,
      form: { clientId: client.id, dateApplied: dateKey(today), paymentMethod: "Efectivo", cashDeliveryStatus: "delivered", reference: "Ejemplo local", amountReceived: "50" },
      manualOtherChargesInput: {}, retentionByClient: {}, operationalDateKey: dateKey(today), overrideForcedOtherCharges: false,
      receiptNumber: "EJEMPLO-NUEVO", currentActor: "Administrador" });
    setPayment(result.payment);
    setTab("invoice");
  };
  return <main className="parts-preview">
    <header className="parts-preview-header">
      <div><span className="parts-preview-kicker">RENTAUTOS · VISTA LOCAL</span><h1>Cuotas de piezas</h1><p>Ejemplo A25 · Las mismas cuotas, identificadas por su concepto.</p></div>
      <span className="parts-preview-local">Datos de ejemplo</span>
    </header>
    <div className="parts-preview-controls">
      <nav aria-label="Vista de la propuesta">
        <button type="button" aria-pressed={tab === "clients"} onClick={() => setTab("clients")}>Clientes</button>
        <button type="button" aria-pressed={tab === "receivables"} onClick={() => setTab("receivables")}>Cuentas por cobrar</button>
        <button type="button" aria-pressed={tab === "invoice"} onClick={showNewReceipt}>Factura</button>
      </nav>
      <label>Rol de prueba<select aria-label="Rol de prueba" value={isAdmin ? "admin" : "editor"} onChange={event => setIsAdmin(event.target.value === "admin")}><option value="admin">Administrador</option><option value="editor">Editor</option></select></label>
    </div>
    {tab === "clients" ? <ClientsPage clients={clients} payments={[basePayment]} isAdmin={isAdmin} onClientsChange={next => {
      setClients(next); localStorage.setItem("rentautos.preview.parts.clients.v1", JSON.stringify(next));
    }} /> : tab === "receivables" ? <section className="cxc-v21-production parts-preview-workspace" aria-label="Cuentas por cobrar de ejemplo">
      <ReceivablesV21Page clients={clients} payments={[basePayment]} isPaymentHistoryLoaded
        readOnly routePermissions={{ isAdmin: true, currentUserId: "local-parts-preview", readOnly: true }}
        lateFeeSettings={{ active: false, dailyAmount: 0, chargeLabel: "Mora", selectedUnits: [] }} />
    </section> : <section className="parts-preview-invoice" aria-label="Factura de ejemplo">
      <div className="parts-preview-invoice-heading"><div><h2>Factura · A25</h2><p>Nuevo abono de {formatCurrency(payment.amountReceived)} · Saldo posterior al pago: {formatCurrency(payment.balanceAfter)}</p></div>
        <label>Formato<select aria-label="Formato" value={effectiveFormat} disabled={payment.installmentConcept === "parts"} onChange={event => setFormat(event.target.value as ReceiptFormat)}><option value="history">Historial</option><option value="standard">Estándar</option></select></label></div>
      <div className="receipt-page"><div className={effectiveFormat === "history" ? "receipt-card receipt-card--history receipt-card--image-export" : "receipt-card"}>
        <ReceiptCardContent payment={payment} format={effectiveFormat} />
      </div></div>
    </section>}
    <p className="parts-preview-footnote">Datos de ejemplo. Marca el concepto desde Clientes → Editar → Plan y Cobranza. El rol de prueba solo simula permisos en esta vista local.</p>
  </main>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><PartsPreview /></React.StrictMode>);
