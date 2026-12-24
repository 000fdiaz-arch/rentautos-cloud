import React from "react";
import { createRoot } from "react-dom/client";
import ClientsPage from "../../src/pages/ClientsPage";
import type { Client } from "../../src/types";
import "../../src/styles.css";

const client: Client = {
  id: "readonly-charges", unitId: "T22", name: "Cliente de consulta", cedula: "8-123-456",
  rentAmount: 25, frequency: "daily", status: "activo", balance: 50,
  installmentsAgreed: 100, installmentsIssued: 20, installmentsPaid: 18, installmentsRemaining: 80,
  savings: 0, advanceBalance: 0, createdAt: "2026-01-01", firstChargeDate: "2026-01-02",
  otherCharges: [
    { id: "newer", label: "Mantenimiento", amount: 60.25, createdAt: "2026-12-09" },
    { id: "older", label: "Reparación", amount: 40.50, createdAt: "2026-12-01" },
    { label: "Cargo sin fecha", amount: 10 }
  ]
};
const empty: Client = { ...client, id: "no-charges", unitId: "T23", name: "Cliente sin cargos", otherCharges: [] };
const state = { saves: 0 };
Object.assign(window, { chargesTestState: state });
createRoot(document.getElementById("root")!).render(
  <ClientsPage clients={[client, empty]} readOnly={!new URLSearchParams(location.search).has("editable")}
    onClientsChange={() => { state.saves++; }} />
);
