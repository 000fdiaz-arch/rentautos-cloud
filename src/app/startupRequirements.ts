import type { AppPage } from "./appRoutes";

export const MIRROR_STARTUP_GROUPS = {
  banks: ["cobrapp.settings.bank_rules.v1"],
  billing: ["cobrapp.settings.late_fee_settings.v1", "cobrapp.settings.other_charges_retention.v1"],
  notices: ["cobrapp.module2.notified.v1"],
  cashDays: ["cobrapp.module2.cash_closings.v1"],
  reconciliation: [
    "cobrapp.module2.pending_bank.v1", "cobrapp.module2.pending_card.v1",
    "cobrapp.module2.late_fee_ledger.v1",
    "cobrapp.module2.cash_closing_audit.v1", "cobrapp.payments.seq.v1"
  ]
};

// Only these snapshots are read by the shell. The pages own their remaining
// data (fleet, leads, route management, collection closures, charge runs, etc.).
export const PAGE_STARTUP_REQUIREMENTS: Record<AppPage, string[]> = {
  clients: ["clients", "payments", "banks", "cashDays"],
  payments: ["clients", "payments", "banks", "billing", "notices", "cashDays", "reconciliation"],
  receivables: ["clients", "payments", "billing", "notices"],
  route_search: ["clients", "payments", "notices"],
  incidents: ["clients", "payments"],
  control_units: ["clients", "banks"],
  leads: [],
  settings: ["clients", "payments", "banks", "billing", "notices", "cashDays", "reconciliation"]
};
