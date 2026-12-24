import { validAgendaDate } from "./incidentAgendaRules";

export function shiftAgendaDay(date: string, offset: number): string {
  if (!validAgendaDate(date) || Number(date.slice(0, 4)) < 1 || !Number.isInteger(offset)) return date;
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + offset);
  if (!Number.isFinite(next.getTime()) || next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return date;
  return next.toISOString().slice(0, 10);
}
