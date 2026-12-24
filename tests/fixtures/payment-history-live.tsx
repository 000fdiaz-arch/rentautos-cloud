import React, { useRef } from "react";
import { createRoot } from "react-dom/client";
import PaymentHistoryPanel from "../../src/pages/payments/PaymentHistoryPanel";
import type { Client } from "../../src/types";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
const clientRefs = params.get("clients") ? JSON.parse(params.get("clients")!) as { id: string; unit: string }[]
  : params.get("clientId") ? [{ id: params.get("clientId")!, unit: "D04" }] : [];
const filterClients = clientRefs.map(client => ({ id: client.id, unitId: client.unit, name: "Cliente para validar el filtro" } as Client));
function Harness() {
  const ref = useRef<HTMLElement>(null);
  return <main className="page-inner payments-page"><PaymentHistoryPanel
    historySectionRef={ref} isHistoryOpen activeClients={filterClients} payments={[]}
    dataOwnerUserId={params.get("owner")} operationalDateKey={params.get("date")!}
    isPaymentHistoryLoaded={false} readOnly
    onPaymentsChange={() => { throw new Error("Live validation must never save financial data"); }}
    onRefreshPayments={async () => { throw new Error("Full history must never load"); }}
    isDateClosed={() => true} getGroupCode={unit => unit.slice(0, 1)}
    focusRequest={null} onPreviewPayment={() => undefined} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
