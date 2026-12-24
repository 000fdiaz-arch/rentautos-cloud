import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import PaymentHistoryPanel from "../../src/pages/payments/PaymentHistoryPanel";
import type { Payment } from "../../src/types";
import "../../src/styles.css";

const recent = { id: "recent-cache-only", receiptNumber: "REC-99999", receiptDeliveryStatus: "sent", amountReceived: 28, paymentMethod: "ACH Express" } as Payment;
function Harness() {
  const [payments, setPayments] = useState<Payment[]>([recent]);
  const [open, setOpen] = useState(true);
  const [owner, setOwner] = useState("00000000-0000-4000-8000-000000000002");
  const ref = useRef<HTMLElement>(null);
  return <main className="page-inner payments-page">
    <button onClick={() => setOpen(value => !value)}>Alternar historial</button>
    <button onClick={() => setOwner("00000000-0000-4000-8000-000000000003")}>Cambiar cuenta</button>
    <PaymentHistoryPanel historySectionRef={ref} isHistoryOpen={open} payments={payments} activeClients={[]}
      dataOwnerUserId={owner} operationalDateKey="2026-12-01" isPaymentHistoryLoaded={false}
      onPaymentsChange={async next => { (window as any).__savedPayments = next; setPayments(next); }}
      onRefreshPayments={async () => { throw new Error("Full history loader must never run"); }}
      isDateClosed={() => false} getGroupCode={unit => unit.slice(0, 1)} focusRequest={null}
      onPreviewPayment={payment => { (window as any).__preview = payment; }}
      onDeletePayment={payment => { (window as any).__deleted = payment; }} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
