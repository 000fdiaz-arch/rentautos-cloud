import { useEffect, useId, useRef, useState } from "react";
import { getMissingCollisionDocumentation } from "../../collisionDocumentation";
import { AGENDA_TYPES, agendaDateLabel, agendaNeedsNotice, matchesAgendaFilter, sameAgendaCase, type AgendaDraft, type AgendaFilter, type AgendaTarget, type IncidentAgendaRecord } from "./incidentAgendaRules";
import type { IncidentAgendaModel } from "./useIncidentAgenda";
import IncidentAgendaCalendar from "./IncidentAgendaCalendar";
import IncidentAgendaWeek from "./IncidentAgendaWeek";
import IncidentAgendaDay from "./IncidentAgendaDay";
import { agendaWeekStart } from "./incidentAgendaWeekRules";
import "./incidentAgenda.css";

type Props = {
  agenda: IncidentAgendaModel;
  readOnly: boolean;
  onOpen: (target: AgendaTarget) => void;
  scope?: AgendaTarget;
  createRequest?: { key: number; target?: AgendaTarget };
  openRequestKey?: number;
};
const FILTERS: { key: AgendaFilter; label: string }[] = [
  { key: "pending", label: "Pendientes" }, { key: "today", label: "Hoy" }, { key: "overdue", label: "Vencidos" },
  { key: "upcoming", label: "Próximos" }, { key: "completed", label: "Completados" }, { key: "cancelled", label: "Cancelados" }
];
const HISTORY_LABELS = { created: "Creado", updated: "Editado", rescheduled: "Reprogramado", completed: "Completado", cancelled: "Cancelado" };
type AgendaView = "list" | "calendar" | "week" | "day";

export default function IncidentAgendaPanel({ agenda, readOnly, onOpen, scope, createRequest, openRequestKey }: Props) {
  const id = useId();
  const [filter, setFilter] = useState<AgendaFilter>("pending");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<AgendaDraft | null>(null);
  const [editing, setEditing] = useState<IncidentAgendaRecord>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  const { today } = agenda;
  const [view, setView] = useState<AgendaView>("list");
  const [calendarMonth, setCalendarMonth] = useState(() => today.slice(0, 7));
  const [weekStart, setWeekStart] = useState(() => agendaWeekStart(today));
  const [selectedDate, setSelectedDate] = useState<string | null>(today);
  const entries = agenda.entries.filter((entry) => !scope || sameAgendaCase(entry.target, scope, agenda.options));
  const visible = entries.filter((entry) => matchesAgendaFilter(entry, filter, today) && `${entry.title} ${entry.caseLabel} ${entry.responsible} ${entry.location} ${entry.notes}`.toLocaleLowerCase("es").includes(query.trim().toLocaleLowerCase("es")));
  const displayed = view === "list" ? visible : visible.filter((entry) => entry.date === selectedDate);
  const notices = entries.filter((entry) => entry.record && agendaNeedsNotice(entry.record, today));
  const missingTrialDate = agenda.collisions.filter((item) => !item.trialDate && !["ABSUELTO", "CULPABLE", "CIERRE ADMINISTRATIVO"].includes(item.status) && (!scope || sameAgendaCase({ kind: "judicial", id: item.id }, scope, agenda.options)));

  function startNew(target = scope, date = today) {
    if (readOnly) return;
    setEditing(undefined); setError(""); setMessage("");
    setDraft({ id: crypto.randomUUID(), title: "", type: "Cita con aseguradora", date, time: "", responsible: "", location: "", notes: "", reminderDays: 0, targetKind: target?.kind ?? null, targetId: target?.id ?? null });
  }
  useEffect(() => { if (createRequest) startNew(createRequest.target); }, [createRequest?.key]);
  useEffect(() => { if (openRequestKey) { setFilter("pending"); setQuery(""); setView("list"); } }, [openRequestKey]);
  useEffect(() => { if (draft) titleRef.current?.focus(); }, [Boolean(draft)]);
  function patch(patch: Partial<AgendaDraft>) { setDraft((value) => value ? { ...value, ...patch } : value); }
  function switchView(next: AgendaView) {
    if (next === "day") {
      setSelectedDate(selectedDate ?? (view === "calendar" ? `${calendarMonth}-01` : view === "week" ? weekStart : today));
    } else if (next === "week") {
      const anchor = selectedDate ?? (view === "calendar" ? `${calendarMonth}-01` : weekStart);
      setWeekStart(agendaWeekStart(anchor)); setSelectedDate(anchor);
    } else if (next === "calendar" && (selectedDate || view === "week")) {
      const anchor = selectedDate ?? weekStart;
      setCalendarMonth(anchor.slice(0, 7)); setSelectedDate(anchor);
    }
    setView(next);
  }
  async function saveDraft(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || readOnly || agenda.saving) return;
    setError(""); setMessage("");
    try {
      await agenda.save(draft, editing);
      if (view !== "list") { setCalendarMonth(draft.date.slice(0, 7)); setWeekStart(agendaWeekStart(draft.date)); setSelectedDate(draft.date); }
      setDraft(null); setEditing(undefined); setFilter("pending");
      setMessage(editing ? "Recordatorio actualizado. El cambio quedó registrado en el historial." : "Cita o recordatorio guardado en la agenda.");
    } catch (failure) { setError((failure as Error).message); }
  }
  async function changeStatus(item: IncidentAgendaRecord, status: "completed" | "cancelled") {
    if (readOnly || agenda.saving) return;
    if (status === "cancelled" && !window.confirm(`¿Cancelar “${item.title}”? Se conservará en el historial.`)) return;
    setError(""); setMessage("");
    try { await agenda.save(item, item, status); setMessage(status === "completed" ? "Recordatorio completado." : "Recordatorio cancelado. Su historial se conserva."); }
    catch (failure) { setError((failure as Error).message); }
  }

  return <section className={`incident-agenda${scope ? " incident-agenda--case" : ""}`} aria-labelledby={`${id}-title`}>
    <header className="incident-agenda-head">
      <div><span className="workflow-eyebrow">{scope ? "Agenda del expediente" : "Citas, recordatorios y juicios"}</span><h2 id={`${id}-title`}>{scope ? "Citas y recordatorios del expediente" : "Agenda de siniestros"}</h2><p>Fechas y horas de Panamá. Los juicios se actualizan desde su expediente.</p></div>
      <div className="incident-agenda-actions"><button type="button" className="button ghost" onClick={() => void agenda.reloadAll()} disabled={agenda.saving}>Actualizar</button>{!readOnly && <button type="button" className="button primary" disabled={agenda.loading || agenda.casesLoading} onClick={() => startNew(scope, view === "list" ? today : selectedDate ?? (view === "calendar" ? `${calendarMonth}-01` : weekStart))}>+ Agendar</button>}</div>
    </header>
    {(agenda.loading || agenda.casesLoading) && <p role="status">Cargando agenda…</p>}
    {(agenda.error || agenda.casesError || error) && <div className="incident-agenda-error" role="alert">{error || agenda.error || agenda.casesError}</div>}
    {message && <p className="incident-agenda-success" role="status">{message}</p>}
    {notices.length > 0 && <div className="incident-agenda-notice" role="status"><strong>{notices.length} {notices.length === 1 ? "recordatorio requiere atención" : "recordatorios requieren atención"}</strong><span>Incluye pendientes vencidos, de hoy y avisos anticipados. Permanecen visibles hasta completar o reprogramar.</span></div>}
    {draft && !readOnly && <form className="incident-agenda-form" onSubmit={(event) => void saveDraft(event)} aria-label={editing ? "Editar o reprogramar recordatorio" : "Nueva cita o recordatorio"}>
      <h3>{editing ? "Editar o reprogramar" : "Nueva cita o recordatorio"}</h3>
      <fieldset disabled={agenda.saving}>
        <label className="agenda-wide">Título<input ref={titleRef} value={draft.title} maxLength={180} required placeholder="Ej. Inspección con la aseguradora" onChange={(event) => patch({ title: event.target.value })} /></label>
        <label>Tipo<select value={draft.type} onChange={(event) => patch({ type: event.target.value as AgendaDraft["type"] })}>{AGENDA_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
        <label>Fecha<input type="date" value={draft.date} required onChange={(event) => patch({ date: event.target.value })} /></label>
        <label>Hora (opcional)<input type="time" value={draft.time} onChange={(event) => patch({ time: event.target.value })} /></label>
        <label>Avisar<select value={draft.reminderDays} onChange={(event) => patch({ reminderDays: Number(event.target.value) })}><option value={0}>El mismo día</option><option value={1}>1 día antes</option><option value={2}>2 días antes</option></select></label>
        <label>Responsable<input value={draft.responsible} maxLength={160} onChange={(event) => patch({ responsible: event.target.value })} /></label>
        <label>Lugar / contacto<input value={draft.location} maxLength={250} onChange={(event) => patch({ location: event.target.value })} /></label>
        <label className="agenda-wide">Expediente vinculado<select value={draft.targetKind ? `${draft.targetKind}:${draft.targetId}` : ""} onChange={(event) => { const option = agenda.options.find((item) => `${item.kind}:${item.id}` === event.target.value); patch({ targetKind: option?.kind ?? null, targetId: option?.id ?? null }); }}><option value="">Gestión general (sin expediente)</option>{draft.targetKind && !agenda.options.some((item) => item.kind === draft.targetKind && item.id === draft.targetId) && <option value={`${draft.targetKind}:${draft.targetId}`}>Expediente vinculado</option>}{agenda.options.filter((item) => item.creatable !== false || (item.kind === draft.targetKind && item.id === draft.targetId)).map((item) => <option value={`${item.kind}:${item.id}`} key={`${item.kind}:${item.id}`}>{item.label}</option>)}</select></label>
        <label className="agenda-wide">Notas<textarea value={draft.notes} maxLength={4000} rows={3} onChange={(event) => patch({ notes: event.target.value })} /></label>
      </fieldset>
      <div className="incident-agenda-actions"><button type="button" className="button ghost" disabled={agenda.saving} onClick={() => { setDraft(null); setError(""); }}>Cerrar formulario</button><button type="submit" className="button primary" disabled={agenda.saving}>{agenda.saving ? "Guardando…" : "Guardar recordatorio"}</button></div>
    </form>}
    <div className="incident-agenda-view-switch" role="group" aria-label="Vista de la agenda"><button type="button" aria-pressed={view === "list"} onClick={() => switchView("list")}>Lista de pendientes</button><button type="button" aria-pressed={view === "calendar"} onClick={() => switchView("calendar")}>Calendario mensual</button><button type="button" aria-pressed={view === "week"} onClick={() => switchView("week")}>Vista semanal</button><button type="button" aria-pressed={view === "day"} onClick={() => switchView("day")}>Vista diaria</button></div>
    <div className="incident-agenda-tools"><div className="incident-agenda-filters" role="group" aria-label="Filtrar agenda">{FILTERS.map((item) => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => { setFilter(item.key); if (item.key === "today") { setCalendarMonth(today.slice(0, 7)); setWeekStart(agendaWeekStart(today)); setSelectedDate(today); } }}>{item.label} <b>{entries.filter((entry) => matchesAgendaFilter(entry, item.key, today)).length}</b></button>)}</div><label>Buscar en agenda<input type="search" value={query} placeholder="Unidad, reclamo, responsable…" onChange={(event) => setQuery(event.target.value)} /></label></div>
    {view === "day" && selectedDate && <IncidentAgendaDay date={selectedDate} today={today} count={displayed.length} onDateChange={(date) => { setSelectedDate(date); setCalendarMonth(date.slice(0, 7)); setWeekStart(agendaWeekStart(date)); }} onCreate={readOnly ? undefined : () => startNew(scope, selectedDate)} createDisabled={agenda.loading || agenda.casesLoading || agenda.saving} />}
    {(view === "calendar" || view === "week") && <>
      {view === "calendar" ? <IncidentAgendaCalendar entries={visible} today={today} month={calendarMonth} selectedDate={selectedDate} onMonthChange={(month) => { setCalendarMonth(month); setSelectedDate(null); }} onSelectDate={setSelectedDate} /> : <IncidentAgendaWeek entries={visible} today={today} weekStart={weekStart} selectedDate={selectedDate} onWeekChange={(start) => { setWeekStart(start); setSelectedDate(null); }} onSelectDate={setSelectedDate} />}
      {selectedDate ? <header className="incident-agenda-day-head"><div><h3>Agenda del {agendaDateLabel(selectedDate)}</h3><p role="status">{displayed.length} {displayed.length === 1 ? "evento" : "eventos"} con los filtros actuales</p></div>{!readOnly && <button type="button" className="button primary" disabled={agenda.loading || agenda.casesLoading || agenda.saving} onClick={() => startNew(scope, selectedDate)}>+ Agendar para este día</button>}</header> : <p className="incident-agenda-empty">{view === "week" ? "Selecciona un día de la semana para ver sus eventos." : "Selecciona un día del calendario para ver sus eventos."}</p>}
    </>}
    {(view === "list" || selectedDate) && <ol className="incident-agenda-list">{displayed.map((entry) => {
      const overdue = entry.status === "pending" && entry.date < today;
      const collision = entry.automatic ? agenda.collisions.find((item) => item.id === entry.target?.id) : undefined;
      const preparation = [...(entry.preparation ?? []), ...(collision ? getMissingCollisionDocumentation(collision).map((requirement) => requirement.label) : [])];
      return <li key={entry.id} className={`incident-agenda-item${overdue ? " is-overdue" : entry.date === today && entry.status === "pending" ? " is-today" : ""}`}>
        <div className="incident-agenda-date"><time dateTime={entry.date}>{agendaDateLabel(entry.date)}</time><strong>{entry.time || "Sin hora"}</strong><span>{entry.status === "completed" ? "Completado" : entry.status === "cancelled" ? "Cancelado" : overdue ? "Vencido" : entry.date === today ? "Hoy" : "Próximo"}</span></div>
        <div className="incident-agenda-detail"><small>{entry.type}{entry.automatic ? " · Automático" : entry.record && agendaNeedsNotice(entry.record, today) ? " · Aviso activo" : ""}</small><h3>{entry.title}</h3><p>{entry.caseLabel}</p>{entry.responsible && <p><b>Responsable:</b> {entry.responsible}</p>}{entry.location && <p><b>Lugar / contacto:</b> {entry.location}</p>}{entry.notes && <p className="incident-agenda-notes">{entry.notes}</p>}
          {entry.automatic && <p className={`incident-agenda-readiness${preparation.length ? "" : " is-ready"}`}>{preparation.length ? `Por preparar: ${preparation.join(" · ")}` : "✓ Listo para juicio"}</p>}
          {entry.record && <details><summary>Historial ({entry.record.history.length})</summary><ul className="incident-agenda-history">{[...entry.record.history].reverse().map((event, index) => <li key={`${event.at}-${index}`}><strong>{HISTORY_LABELS[event.action]}</strong> · {new Date(event.at).toLocaleString("es-PA", { timeZone: "America/Panama" })}<span>{event.action === "rescheduled" ? `${agendaDateLabel(event.previousDate || "")} ${event.previousTime || ""} → ` : ""}{agendaDateLabel(event.date)} {event.time}</span></li>)}</ul></details>}
        </div>
        <div className="incident-agenda-item-actions">{entry.target && <button type="button" className="button ghost" onClick={() => onOpen(entry.target!)}>{entry.automatic ? "Ver juicio" : "Ver expediente"}</button>}{entry.record && entry.status === "pending" && !readOnly && <><button type="button" className="button primary" disabled={agenda.saving} onClick={() => void changeStatus(entry.record!, "completed")}>Completar</button><button type="button" className="button ghost" disabled={agenda.saving} onClick={() => { setDraft({ ...entry.record! }); setEditing(entry.record); setError(""); setMessage(""); }}>Editar / Reprogramar</button><button type="button" className="button ghost" disabled={agenda.saving} onClick={() => void changeStatus(entry.record!, "cancelled")}>Cancelar</button></>}</div>
      </li>;
    })}</ol>}
    {!agenda.loading && !agenda.casesLoading && !displayed.length && (view === "list" || selectedDate) && <p className="incident-agenda-empty">{view !== "list" ? "No hay eventos este día con los filtros actuales." : "No hay elementos para este filtro."}</p>}
    {missingTrialDate.length > 0 && <details className="incident-agenda-missing"><summary>{missingTrialDate.length} {missingTrialDate.length === 1 ? "juicio sin fecha" : "juicios sin fecha"}</summary>{missingTrialDate.map((item) => <button type="button" className="button ghost" key={item.id} onClick={() => onOpen({ kind: "judicial", id: item.id })}>{item.unit} · {item.driver} · Ver expediente</button>)}</details>}
  </section>;
}
