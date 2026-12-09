import { agendaCalendarDayLabel } from "./incidentAgendaCalendarRules";
import { shiftAgendaDay } from "./incidentAgendaDayRules";
import { validAgendaDate } from "./incidentAgendaRules";

type Props = {
  date: string;
  today: string;
  count: number;
  onDateChange: (date: string) => void;
  onCreate?: () => void;
  createDisabled: boolean;
};

export default function IncidentAgendaDay({ date, today, count, onDateChange, onCreate, createDisabled }: Props) {
  return <div className="incident-agenda-daily">
    <header className="incident-agenda-calendar-head">
      <div><span className="workflow-eyebrow">Agenda del día{date === today ? " · Hoy" : ""}</span><h3 aria-live="polite">{agendaCalendarDayLabel(date)}</h3><p role="status">{count} {count === 1 ? "evento" : "eventos"} este día con los filtros actuales</p></div>
      <nav className="incident-agenda-calendar-navigation" aria-label="Navegación diaria">
        <button type="button" className="button ghost" aria-label="Día anterior" disabled={shiftAgendaDay(date, -1) === date} onClick={() => onDateChange(shiftAgendaDay(date, -1))}>←</button>
        <button type="button" className="button ghost" onClick={() => onDateChange(today)}>Ir a hoy</button>
        <button type="button" className="button ghost" aria-label="Día siguiente" disabled={shiftAgendaDay(date, 1) === date} onClick={() => onDateChange(shiftAgendaDay(date, 1))}>→</button>
        <label>Fecha del día<input type="date" value={date} min="0001-01-01" max="9999-12-31" onChange={(event) => { if (validAgendaDate(event.target.value) && Number(event.target.value.slice(0, 4)) >= 1) onDateChange(event.target.value); }} /></label>
      </nav>
    </header>
    {onCreate && <div className="incident-agenda-actions"><button type="button" className="button primary" disabled={createDisabled} onClick={onCreate}>+ Agendar para este día</button></div>}
  </div>;
}
