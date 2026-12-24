import { agendaDateLabel, validAgendaDate } from "./incidentAgendaRules";

function supportedDate(date: Date): string {
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : "";
}

export function agendaWeekStart(date: string): string {
  if (!validAgendaDate(date) || Number(date.slice(0, 4)) < 1) return "";
  const first = new Date(`${date}T12:00:00Z`);
  first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
  return supportedDate(first);
}

export function shiftAgendaWeek(date: string, offset: number): string {
  const start = agendaWeekStart(date);
  if (!start) return date;
  const next = new Date(`${start}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + offset * 7);
  return supportedDate(next) || start;
}

export function agendaWeekDays(date: string): string[] {
  const start = agendaWeekStart(date);
  if (!start) return [];
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(`${start}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + index);
    return supportedDate(day);
  }).filter(Boolean);
}

export function agendaWeekLabel(date: string): string {
  const days = agendaWeekDays(date);
  return days.length ? `${agendaDateLabel(days[0])} – ${agendaDateLabel(days[days.length - 1])}` : "Semana no válida";
}
