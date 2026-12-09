import React from "react";
import { createRoot } from "react-dom/client";
import useNotifiedPayments from "../../src/pages/payments/useNotifiedPayments";
import useRouteReviewNotifications from "../../src/pages/payments/useRouteReviewNotifications";
import { reportRoutePayment, loadRoutePaymentReportForItem } from "../../src/cloud/routeReportCloudData";
import { initializeMirrorStorage } from "../../src/storage/mirrorStorage";
import type { Client } from "../../src/types";
import type { ActiveRouteItem } from "../../src/cloud/operationsCloudData";

await initializeMirrorStorage();
const owner = new URLSearchParams(location.search).has("local") ? undefined : "11111111-1111-4111-8111-111111111111";
const clients = ["manual", "route", "failure"].map(id => ({ id, unitId: id, name: id })) as Client[];
function Harness() {
  const route = useRouteReviewNotifications(owner);
  const hook = useNotifiedPayments(clients, clients, {
    dataOwnerUserId: owner,
    createRouteReview: async (clientId, amount) => {
      if (!owner || clientId !== "route") return null;
      const item = { clientId, unitId: "route", publishedAt: "2026-12-09T12:00:00Z" } as ActiveRouteItem;
      await reportRoutePayment(owner, item, 0, amount, "collected");
      const report = await loadRoutePaymentReportForItem(owner, clientId, item.publishedAt);
      if (!report) throw Error("Missing route report");
      route.upsertRouteReviewReport(report);
      return { routeReportId: report.id };
    }
  });
  return <main>
    <label>Unidad<input value={hook.notifiedForm.unitId} onChange={e => hook.setNotifiedForm(f => ({ ...f, unitId: e.target.value }))} /></label>
    <label>Monto<input value={hook.notifiedForm.amount} onChange={e => hook.setNotifiedForm(f => ({ ...f, amount: e.target.value }))} /></label>
    <button disabled={Boolean(hook.notifiedSavingId)} onClick={() => void hook.handleAddNotifiedPayment()}>Guardar aviso</button>
    <div data-testid="notices">{hook.notifiedPayments.map(row => <div key={row.id} data-testid={`notice-${row.clientId}`}>
      {row.clientId}:{row.amount}<button onClick={() => hook.handleStartEditNotified(row)}>Editar {row.clientId}</button>
      {hook.editingNotifiedId === row.id && <>
        <label>Monto editado<input value={hook.editingNotifiedForm.amount} onChange={e => hook.setEditingNotifiedForm(f => ({ ...f, amount: e.target.value }))} /></label>
        <button disabled={Boolean(hook.notifiedSavingId)} onClick={() => void hook.handleSaveEditNotified(row)}>Guardar edición</button>
      </>}
    </div>)}</div>
    <div data-testid="routes">{route.routeReviewReports.map(row => <div key={row.id}>{row.client_id}:{row.bank_amount}</div>)}</div>
    <div data-testid="ready">{String(route.routeReviewReady)}</div>
    <div role="alert">{hook.notifiedErrors.join("; ")}{route.routeReviewError}</div>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
