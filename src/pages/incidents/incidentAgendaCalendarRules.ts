import { validAgendaDate } from "./incidentAgendaRules";

export function validAgendaMonth(month: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number(month.slice(0, 4)) >= 1 && validAgendaDate(`${month}-01`);
}

export function shiftAgendaMonth(month: string, offset: number): string {
  if (!validAgendaMonth(month)) return month;
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return month;
  return date.toISOString().slice(0, 7);
}

export function agendaMonthLabel(month: string): string {
  if (!validAgendaMonth(month)) return "Mes no válido";
  const label = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01T12:00:00Z`));
  return label.charAt(0).toLocaleUpperCase("es") + label.slice(1);
}

export function agendaCalendarDayLabel(date: string): string {
  return new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T12:00:00Z`));
}

// Monday-first, complete weeks; UTC arithmetic keeps date-only appointments fixed.
export function agendaCalendarDays(month: string): { date: string; day: number; inMonth: boolean }[] {
  if (!validAgendaMonth(month)) return [];
  const first = new Date(`${month}-01T12:00:00Z`);
  const offset = (first.getUTCDay() + 6) % 7;
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const length = Math.ceil((offset + last.getUTCDate()) / 7) * 7;
  return Array.from({ length }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(1 - offset + index);
    const key = date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : "";
    return { date: key, day: date.getUTCDate(), inMonth: key.startsWith(month) };
  });
}
