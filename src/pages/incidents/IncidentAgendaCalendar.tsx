import { useId } from "react";
import type { AgendaEntry } from "./incidentAgendaRules";
import { agendaCalendarDayLabel, agendaCalendarDays, agendaMonthLabel, shiftAgendaMonth, validAgendaMonth } from "./incidentAgendaCalendarRules";

type Props = {
  entries: AgendaEntry[];
  today: string;
  month: string;
  selectedDate: string | null;
  onMonthChange: (month: string) => void;
  onSelectDate: (date: string) => void;
};
const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export default function IncidentAgendaCalendar({ entries, today, month, selectedDate, onMonthChange, onSelectDate }: Props) {
  const id = useId();
  const days = agendaCalendarDays(month);
  const weeks = Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7));
  const byDate = new Map<string, AgendaEntry[]>();
  for (const entry of entries) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  const monthCount = entries.filter((entry) => entry.date.startsWith(month)).length;
  function selectDate(date: string) {
    if (!date.startsWith(month)) onMonthChange(date.slice(0, 7));
    onSelectDate(date);
  }

  return <section className="incident-agenda-calendar" aria-labelledby={`${id}-month`}>
    <header className="incident-agenda-calendar-head">
      <div><h3 id={`${id}-month`} aria-live="polite">{agendaMonthLabel(month)}</h3><p>{monthCount} {monthCount === 1 ? "evento" : "eventos"} este mes con los filtros actuales</p></div>
      <div className="incident-agenda-calendar-navigation">
        <button type="button" className="button ghost" aria-label="Mes anterior" disabled={shiftAgendaMonth(month, -1) === month} onClick={() => onMonthChange(shiftAgendaMonth(month, -1))}>←</button>
        <button type="button" className="button ghost" onClick={() => { onMonthChange(today.slice(0, 7)); onSelectDate(today); }}>Ir a hoy</button>
        <button type="button" className="button ghost" aria-label="Mes siguiente" disabled={shiftAgendaMonth(month, 1) === month} onClick={() => onMonthChange(shiftAgendaMonth(month, 1))}>→</button>
        <label>Mes del calendario<input type="month" value={month} min="0001-01" max="9999-12" onChange={(event) => { if (validAgendaMonth(event.target.value)) onMonthChange(event.target.value); }} /></label>
      </div>
    </header>
    <div className="incident-agenda-calendar-legend" aria-label="Tipos de eventos"><span className="is-manual">Citas y recordatorios</span><span className="is-trial">Juicios</span><span className="is-overdue">Vencidos</span><span className="is-completed">Completados</span><span className="is-cancelled">Cancelados</span></div>
    <table className="incident-agenda-calendar-grid" aria-label={`Calendario de ${agendaMonthLabel(month)}`}>
      <thead><tr>{WEEKDAYS.map((day) => <th scope="col" key={day}><abbr title={day}>{day.slice(0, 3)}</abbr></th>)}</tr></thead>
      <tbody>{weeks.map((week, index) => <tr key={index}>{week.map((day, column) => {
        if (!day.date) return <td key={`empty-${column}`} />;
        const events = byDate.get(day.date) ?? [];
        const isToday = day.date === today;
        return <td key={day.date} className={`${day.inMonth ? "" : "is-outside-month"}${selectedDate === day.date ? " is-selected" : ""}${isToday ? " is-today" : ""}`}>
          <button type="button" className="incident-agenda-calendar-day" data-agenda-date={day.date} aria-label={`${agendaCalendarDayLabel(day.date)}. ${events.length} ${events.length === 1 ? "evento" : "eventos"}${isToday ? ". Hoy" : ""}`} aria-pressed={selectedDate === day.date} aria-current={isToday ? "date" : undefined} onClick={() => selectDate(day.date)}>
            <span className="incident-agenda-calendar-day-head"><time dateTime={day.date}>{day.day}</time>{events.length > 0 && <span className="incident-agenda-calendar-count" aria-hidden="true">{events.length}</span>}</span>
            <span className="incident-agenda-calendar-events">{events.slice(0, 3).map((entry) => <span key={entry.id} className={`incident-agenda-calendar-event is-${entry.status === "completed" ? "completed" : entry.status === "cancelled" ? "cancelled" : entry.date < today ? "overdue" : entry.automatic ? "trial" : "manual"}`} title={`${entry.time || "Sin hora"} · ${entry.title} · ${entry.caseLabel}`}><span>{entry.time || "Sin hora"}</span><strong>{entry.title}</strong></span>)}{events.length > 3 && <span className="incident-agenda-calendar-more">+{events.length - 3} más</span>}</span>
          </button>
        </td>;
      })}</tr>)}</tbody>
    </table>
    <p className="incident-agenda-calendar-hint">Selecciona un día para ver sus eventos y gestionar los recordatorios.</p>
  </section>;
}
