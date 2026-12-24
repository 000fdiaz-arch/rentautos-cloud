import { useId } from "react";
import { agendaDateLabel, validAgendaDate, type AgendaEntry } from "./incidentAgendaRules";
import { agendaCalendarDayLabel } from "./incidentAgendaCalendarRules";
import { agendaWeekDays, agendaWeekLabel, agendaWeekStart, shiftAgendaWeek } from "./incidentAgendaWeekRules";

type Props = {
  entries: AgendaEntry[];
  today: string;
  weekStart: string;
  selectedDate: string | null;
  onWeekChange: (date: string) => void;
  onSelectDate: (date: string) => void;
};

export default function IncidentAgendaWeek({ entries, today, weekStart, selectedDate, onWeekChange, onSelectDate }: Props) {
  const id = useId();
  const days = agendaWeekDays(weekStart);
  const byDate = new Map<string, AgendaEntry[]>();
  for (const entry of entries) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  const count = days.reduce((total, date) => total + (byDate.get(date)?.length ?? 0), 0);

  return <section className="incident-agenda-calendar incident-agenda-week" aria-labelledby={`${id}-week`}>
    <header className="incident-agenda-calendar-head">
      <div><span className="workflow-eyebrow">Semana de lunes a domingo</span><h3 id={`${id}-week`} aria-live="polite">{agendaWeekLabel(weekStart)}</h3><p>{count} {count === 1 ? "evento" : "eventos"} esta semana con los filtros actuales</p></div>
      <div className="incident-agenda-calendar-navigation">
        <button type="button" className="button ghost" aria-label="Semana anterior" disabled={shiftAgendaWeek(weekStart, -1) === weekStart} onClick={() => onWeekChange(shiftAgendaWeek(weekStart, -1))}>←</button>
        <button type="button" className="button ghost" onClick={() => { onWeekChange(agendaWeekStart(today)); onSelectDate(today); }}>Ir a esta semana</button>
        <button type="button" className="button ghost" aria-label="Semana siguiente" disabled={shiftAgendaWeek(weekStart, 1) === weekStart} onClick={() => onWeekChange(shiftAgendaWeek(weekStart, 1))}>→</button>
        <label>Fecha de la semana<input type="date" value={weekStart} min="0001-01-01" max="9999-12-31" onChange={(event) => { if (validAgendaDate(event.target.value) && agendaWeekStart(event.target.value)) onWeekChange(agendaWeekStart(event.target.value)); }} /></label>
      </div>
    </header>
    <div className="incident-agenda-calendar-legend" aria-label="Tipos de eventos"><span className="is-manual">Citas y recordatorios</span><span className="is-trial">Juicios</span><span className="is-overdue">Vencidos</span><span className="is-completed">Completados</span><span className="is-cancelled">Cancelados</span></div>
    <div className="incident-agenda-week-grid" role="group" aria-label={`Semana del ${agendaWeekLabel(weekStart)}`}>
      {days.map((date) => {
        const events = byDate.get(date) ?? [];
        const weekday = new Intl.DateTimeFormat("es-PA", { timeZone: "UTC", weekday: "long" }).format(new Date(`${date}T12:00:00Z`));
        return <button type="button" key={date} data-agenda-week-date={date} className={`incident-agenda-week-day${date === today ? " is-today" : ""}`} aria-label={`${agendaCalendarDayLabel(date)}. ${events.length} ${events.length === 1 ? "evento" : "eventos"}${date === today ? ". Hoy" : ""}`} aria-pressed={date === selectedDate} aria-current={date === today ? "date" : undefined} onClick={() => onSelectDate(date)}>
          <span className="incident-agenda-week-day-head"><strong>{weekday}</strong><span className="incident-agenda-calendar-count">{events.length}</span></span>
          <time dateTime={date}>{agendaDateLabel(date)}{date === today ? " · Hoy" : ""}</time>
          <span className="incident-agenda-week-events">{events.slice(0, 4).map((entry) => <span key={entry.id} className={`incident-agenda-calendar-event is-${entry.status === "completed" ? "completed" : entry.status === "cancelled" ? "cancelled" : entry.date < today ? "overdue" : entry.automatic ? "trial" : "manual"}`} title={`${entry.time || "Sin hora"} · ${entry.title} · ${entry.caseLabel}`}><span>{entry.time || "Sin hora"} · {entry.type}</span><strong>{entry.title}</strong><small>{entry.caseLabel}</small></span>)}{events.length > 4 && <span className="incident-agenda-calendar-more">+{events.length - 4} más</span>}{!events.length && <span className="incident-agenda-week-empty">Sin eventos</span>}</span>
        </button>;
      })}
    </div>
    <p className="incident-agenda-calendar-hint">Selecciona un día de la semana para ver todos sus eventos y gestionar los recordatorios.</p>
  </section>;
}
