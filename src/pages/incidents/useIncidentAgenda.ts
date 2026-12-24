import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCollisionCases, loadInsuranceClaims, loadPendingIncidents, type CollisionCaseRecord } from "../../cloudData";
import { dedupeLoad } from "../../cloud/cloudClient";
import { incidentAgendaError, loadIncidentAgenda, saveIncidentAgendaItem } from "../../cloud/incidentAgendaCloudData";
import { supabase } from "../../lib/supabase";
import { agendaCaseOptions, agendaNeedsNotice, agendaToday, buildAgendaEntries, type AgendaCaseOption, type AgendaDraft, type AgendaStatus, type IncidentAgendaRecord } from "./incidentAgendaRules";

export function useIncidentAgendaRecords(owner?: string | null, enabled = true) {
  const [records, setRecords] = useState<IncidentAgendaRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [today, setToday] = useState(agendaToday);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const current = ++generation.current;
    setToday(agendaToday());
    if (!owner || !enabled) { setRecords([]); setLoading(false); setError(""); return; }
    try {
      const next = await dedupeLoad(`incident-agenda:${owner}`, () => loadIncidentAgenda(owner));
      if (current !== generation.current) return;
      setRecords(next); setError("");
    } catch (failure) {
      if (current === generation.current) setError(incidentAgendaError(failure));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [owner, enabled]);
  useEffect(() => {
    setRecords([]); setLoading(true); void reload();
    if (!owner || !enabled) return;
    const onFocus = () => { void reload(); };
    const interval = window.setInterval(onFocus, 60_000);
    window.addEventListener("focus", onFocus);
    window.addEventListener("cobrapp:incident-agenda-updated", onFocus);
    const channel = supabase?.channel(`incident-agenda-${owner}-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "incident_agenda_cloud", filter: `user_id=eq.${owner}` }, onFocus).subscribe();
    return () => {
      generation.current++;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("cobrapp:incident-agenda-updated", onFocus);
      if (channel) void supabase?.removeChannel(channel);
    };
  }, [owner, enabled, reload]);
  const noticeCount = records.filter((item) => agendaNeedsNotice(item, today)).length;
  return { records, setRecords, loading, error, today, reload, noticeCount };
}

export function useIncidentAgenda(owner?: string | null, refreshKey = 0) {
  const base = useIncidentAgendaRecords(owner);
  const [collisions, setCollisions] = useState<CollisionCaseRecord[]>([]);
  const [options, setOptions] = useState<AgendaCaseOption[]>([]);
  const [casesLoading, setCasesLoading] = useState(true);
  const [casesError, setCasesError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const generation = useRef(0);
  const reloadCases = useCallback(async () => {
    const current = ++generation.current;
    if (!owner) { setCollisions([]); setOptions([]); setCasesLoading(false); return; }
    try {
      const [nextCollisions, claims, pending] = await Promise.all([loadCollisionCases(owner), loadInsuranceClaims(owner), loadPendingIncidents(owner, true)]);
      if (current !== generation.current) return;
      setCollisions(nextCollisions); setOptions(agendaCaseOptions(nextCollisions, claims, pending)); setCasesError("");
    } catch {
      if (current === generation.current) setCasesError("No se pudieron actualizar los juicios y expedientes vinculados. Actualiza la agenda.");
    } finally { if (current === generation.current) setCasesLoading(false); }
  }, [owner]);
  useEffect(() => {
    setCollisions([]); setOptions([]); setCasesLoading(true);
    if (!owner) return;
    const onFocus = () => { void reloadCases(); };
    window.addEventListener("focus", onFocus);
    const interval = window.setInterval(onFocus, 60_000);
    const channel = supabase?.channel(`incident-agenda-cases-${owner}-${crypto.randomUUID()}`);
    for (const table of ["collision_cases_cloud", "insurance_claims_cloud", "pending_incidents_cloud"]) {
      channel?.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${owner}` }, onFocus);
    }
    channel?.subscribe();
    return () => { generation.current++; window.removeEventListener("focus", onFocus); window.clearInterval(interval); if (channel) void supabase?.removeChannel(channel); };
  }, [owner, reloadCases]);
  useEffect(() => { void reloadCases(); }, [refreshKey, reloadCases]);
  const entries = useMemo(() => buildAgendaEntries(base.records, collisions, options), [base.records, collisions, options]);
  async function save(draft: AgendaDraft, existing?: IncidentAgendaRecord, status: AgendaStatus = "pending") {
    if (!owner || savingRef.current) throw new Error("Espera a que termine el guardado actual.");
    savingRef.current = true; setSaving(true);
    try {
      const saved = await saveIncidentAgendaItem(owner, draft, existing, status);
      if (ownerRef.current === owner) base.setRecords((items) => [...items.filter((item) => item.id !== saved.id), saved]);
      return saved;
    } catch (failure) { throw new Error(incidentAgendaError(failure)); }
    finally { savingRef.current = false; setSaving(false); }
  }
  return { ...base, entries, options, collisions, casesLoading, casesError, saving, save, reloadAll: async () => { await Promise.all([base.reload(), reloadCases()]); } };
}
export type IncidentAgendaModel = ReturnType<typeof useIncidentAgenda>;
