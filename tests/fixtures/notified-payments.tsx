import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import NotifiedPaymentsPanel from "../../src/pages/payments/NotifiedPaymentsPanel";
import useNotifiedPayments from "../../src/pages/payments/useNotifiedPayments";
import type { NotifiedPayment } from "../../src/pages/payments/paymentTypes";
import type { Client } from "../../src/types";
import "../../src/styles.css";

const testWindow = window as typeof window & { operations: string[]; failNotice?: string; failRoute?: string };
testWindow.operations = [];
const notice = (id: string, extra: Partial<NotifiedPayment> = {}): NotifiedPayment => ({
  id, clientId: id, amount: 35, createdAt: "2026-12-08T15:30:15-05:00", paymentMethod: "bank", ...extra
});
const clients = ["manual", "portal", "route", "linked", "failure", "confirmed"]
  .map(id => ({ id, unitId: id, name: `Cliente ${id}` })) as Client[];
const pause = () => new Promise(resolve => setTimeout(resolve, 75));
function Harness() {
  const [routeReviewRows, setRouteRows] = useState([
    notice("route", { source: "route-review", routeReportId: "route-1", routeDeclaredBy: "delta1", routeAssignment: "PTY" }),
    notice("linked", { source: "route-review", routeReportId: "route-2", routeDeclaredBy: "delta2", routeAssignment: "WC" }),
    notice("confirmed", { source: "route-review", routeReportId: "route-confirmed", routeBankConfirmedAt: "2026-12-09T10:00:00Z", routeDeclaredBy: "delta3", routeAssignment: "PTY", createdAt: "2026-12-09T10:00:00-05:00" })
  ]);
  const hook = useNotifiedPayments(clients, clients, {
    cancelRouteReview: async id => {
      await pause();
      if (testWindow.failRoute === id) throw { message: "El aviso ya tiene un pago aplicado o recibo vinculado." };
      testWindow.operations.push(`route:${id}`);
      setRouteRows(current => current.filter(row => row.routeReportId !== id));
    },
    deleteCloudNotice: async id => {
      await pause();
      if (testWindow.failNotice === id) throw new Error("Fallo simulado al eliminar");
      testWindow.operations.push(`notice:${id}`);
    }
  });
  return <main className="payments-page" style={{ padding: 16 }}>
    <NotifiedPaymentsPanel {...hook} notifiedSectionRef={useRef<HTMLElement>(null)} isNotifiedOpen
      clients={clients} routeReviewRows={routeReviewRows} routeReviewError="" />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
