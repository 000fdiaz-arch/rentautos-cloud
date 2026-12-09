import type { CollisionCaseRecord, InsuranceClaimRecord, PendingIncidentRecord } from "../../cloudData";

export const AGENDA_TYPES = ["Cita con aseguradora", "Inspección", "Entrega de documentos", "Llamada", "Taller", "Otro"] as const;
export type AgendaType = typeof AGENDA_TYPES[number];
export type AgendaTarget = { kind: "insurance" | "judicial" | "pending"; id: string };
export type AgendaStatus = "pending" | "completed" | "cancelled";
export type AgendaHistory = {
  action: "created" | "updated" | "rescheduled" | "completed" | "cancelled";
  at: string; by: string; date: string; time: string; previousDate?: string; previousTime?: string;
};
export type IncidentAgendaRecord = {
  id: string; title: string; type: AgendaType; date: string; time: string;
  responsible: string; location: string; notes: string; reminderDays: number;
  targetKind: AgendaTarget["kind"] | null; targetId: string | null;
  status: AgendaStatus; version: number; createdAt: string; updatedAt: string; history: AgendaHistory[];
};
export type AgendaDraft = Pick<IncidentAgendaRecord, "title" | "type" | "date" | "time" | "responsible" | "location" | "notes" | "reminderDays" | "targetKind" | "targetId"> & { id?: string };
export type AgendaCaseOption = AgendaTarget & { label: string; unit: string; related?: AgendaTarget; creatable?: boolean };
export type AgendaEntry = {
  id: string; title: string; type: string; date: string; time: string; status: AgendaStatus;
  responsible: string; location: string; notes: string; target: AgendaTarget | null;
  caseLabel: string; automatic: boolean; record?: IncidentAgendaRecord; preparation?: string[];
};
export type AgendaFilter = "pending" | "today" | "overdue" | "upcoming" | "completed" | "cancelled";

export function agendaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function validAgendaDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function agendaDateLabel(date: string): string {
  return validAgendaDate(date) ? new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${date}T12:00:00Z`)) : "Sin fecha";
}

export function agendaReminderDate(record: Pick<IncidentAgendaRecord, "date" | "reminderDays">): string {
  if (!validAgendaDate(record.date)) return "";
  const date = new Date(`${record.date}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - record.reminderDays);
  return date.toISOString().slice(0, 10);
}

export function agendaNeedsNotice(record: IncidentAgendaRecord, today = agendaToday()): boolean {
  return record.status === "pending" && validAgendaDate(record.date) && agendaReminderDate(record) <= today;
}

export function matchesAgendaFilter(entry: AgendaEntry, filter: AgendaFilter, today = agendaToday()): boolean {
  if (filter === "completed" || filter === "cancelled") return entry.status === filter;
  if (entry.status !== "pending") return false;
  if (filter === "today") return entry.date === today;
  if (filter === "overdue") return entry.date < today;
  if (filter === "upcoming") return entry.date > today;
  return true;
}

export function agendaCaseOptions(collisions: CollisionCaseRecord[], claims: InsuranceClaimRecord[], pending: PendingIncidentRecord[]): AgendaCaseOption[] {
  return [
    ...claims.map((item): AgendaCaseOption => {
      const judicialId = item.judicialCaseId || collisions.find((collision) => collision.insuranceClaim?.insuranceClaimId === item.id || (Boolean(item.claimNumber?.trim()) && collision.insuranceClaim?.claimNumber?.trim().toUpperCase() === item.claimNumber.trim().toUpperCase() && collision.unit.trim().toUpperCase() === item.unit.trim().toUpperCase() && collision.incidentDate === item.incidentDate))?.id;
      return { kind: "insurance", id: item.id, unit: item.unit, label: `${item.unit} · Seguro ${item.claimNumber || "sin número"} · ${item.insurer || ""} · ${item.driver || ""}`, related: judicialId ? { kind: "judicial", id: judicialId } : undefined };
    }),
    ...collisions.map((item): AgendaCaseOption => ({ kind: "judicial", id: item.id, unit: item.unit, label: `${item.unit} · Juicio · ${item.driver} · ${item.court}` })),
    ...pending.map((item): AgendaCaseOption => ({ kind: "pending", id: item.id, unit: item.unit, label: `${item.unit} · ${item.status === "ROUTED" ? "Destino definido" : "Destino pendiente"} · ${item.driver}`, creatable: item.status !== "ROUTED", related: item.status === "ROUTED" && item.resolvedDestination && item.resolvedTargetId ? { kind: item.resolvedDestination, id: item.resolvedTargetId } : undefined }))
  ].sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true }));
}

export function sameAgendaCase(target: AgendaTarget | null, scope: AgendaTarget, options: AgendaCaseOption[]): boolean {
  if (!target) return false;
  const key = (item: AgendaTarget) => `${item.kind}:${item.id}`;
  const visited = new Set<string>();
  const queue = [key(target)];
  while (queue.length) {
    const current = queue.shift()!;
    if (current === key(scope)) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const option of options) {
      if (!option.related) continue;
      if (key(option) === current) queue.push(key(option.related));
      if (key(option.related) === current) queue.push(key(option));
    }
  }
  return false;
}

export function buildAgendaEntries(records: IncidentAgendaRecord[], collisions: CollisionCaseRecord[], options: AgendaCaseOption[]): AgendaEntry[] {
  const entries: AgendaEntry[] = records.map((record) => {
    const target = record.targetKind && record.targetId ? { kind: record.targetKind, id: record.targetId } : null;
    return { ...record, target, caseLabel: target ? options.find((option) => option.kind === target.kind && option.id === target.id)?.label ?? "Expediente vinculado no disponible" : "Gestión general", automatic: false, record };
  });
  for (const item of collisions) {
    if (!validAgendaDate(item.trialDate) || ["ABSUELTO", "CULPABLE", "CIERRE ADMINISTRATIVO"].includes(item.status)) continue;
    const preparation: string[] = [];
    if (typeof item.clientWillAttend !== "boolean") preparation.push("Confirmar asistencia del cliente");
    if (typeof item.legalAssistanceRequested !== "boolean") preparation.push("Definir asistencia legal");
    if (!item.vehicleInspectedAt && !item.expenseInvoice) preparation.push("Revisar el vehículo");
    if (!item.expenseInvoice) preparation.push("Registrar saldo de colisión");
    entries.push({ id: `trial:${item.id}`, title: `Juicio · ${item.unit || "Sin unidad"}`, type: "Juicio", date: item.trialDate, time: /^\d{2}:\d{2}$/.test(item.placeTime) ? item.placeTime : "", status: "pending", responsible: "", location: item.court, notes: "La fecha y el resultado se gestionan desde el expediente judicial.", target: { kind: "judicial", id: item.id }, caseLabel: options.find((option) => option.kind === "judicial" && option.id === item.id)?.label ?? item.unit, automatic: true, preparation });
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date) || (a.time || "23:59").localeCompare(b.time || "23:59") || a.title.localeCompare(b.title, "es"));
}
