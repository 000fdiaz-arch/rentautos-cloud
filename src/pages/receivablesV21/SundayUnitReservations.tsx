import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { useManagementActivity } from "./ManagementActivityGuard";
import { advanceSundayReservation, readSundayReservations, sundayUnitKey, updateSundayReservation, type SundayReservation } from "./sundayReservationData";
import "./sundayReservations.css";

type Target = { clientId: string; unitId: string; busy: boolean } | null;
type API = {
  enabled: boolean; ready: boolean; working: boolean; advancing: boolean; message: string; target: Target;
  register: (target: Target) => void; owns: (unit: string) => boolean;
  forUnit: (unit: string) => SundayReservation | undefined;
  authorize: () => { reservationId?: string }; claim: () => Promise<void>; release: () => Promise<void>;
  advance: (client: string, token: string, candidates: string[], current: (clientId?: string, unit?: string) => boolean) => Promise<{ status: "moved" | "none" | "cancelled" | "error"; clientId?: string }>;
};
const Context = createContext<API | null>(null);
export const useSundayUnitReservation = () => useContext(Context);
const textError = (error: unknown) => (error as { message?: string })?.message || "No se pudo comprobar la reserva. Reintenta antes de continuar.";

export function SundayUnitReservations({ owner, actor, portfolio, children }: { owner: string; actor: string; portfolio: string; children: ReactNode }) {
  const activity = useManagementActivity();
  const enabled = Boolean(supabase && activity);
  const [state, setState] = useState<{ ready: boolean; working: boolean; advancing: boolean; message: string; rows: SundayReservation[] }>({ ready: false, working: false, advancing: false, message: "", rows: [] });
  const [target, setTarget] = useState<Target>(null);
  const targetRef = useRef(target); targetRef.current = target;
  const stateRef = useRef(state); stateRef.current = state;
  const held = useRef<SundayReservation | null>(null);
  const targetGeneration = useRef(0), claiming = useRef(false), pausedClient = useRef<string | null>(null);
  const sequence = useRef(0), mounted = useRef(false), reading = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const session = activity?.sessionId ?? "";
  const serial = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const task = queue.current.catch(() => undefined).then(async () => {
      ++sequence.current;
      try { return await operation(); } finally { ++sequence.current; }
    }); queue.current = task; return task;
  }, []);
  const refresh = useCallback(async () => {
    if (reading.current || !enabled) return;
    reading.current = true;
    const version = sequence.current;
    try {
      const rows = await readSundayReservations(owner);
      if (!mounted.current || version !== sequence.current) return;
      held.current = rows.find(row => row.actor_id === actor && row.session_id === session && row.validUntil > performance.now()) ?? null;
      setState(current => ({ ...current, rows, ready: true, message: "" }));
    } catch (error) {
      if (mounted.current && version === sequence.current) setState(current => ({ ...current, ready: false, message: textError(error) }));
    } finally { reading.current = false; }
  }, [enabled, owner, actor, session]);
  const releaseLease = useCallback((lease: SundayReservation) => serial(async () => {
    ++sequence.current;
    await updateSundayReservation(owner, session, portfolio, lease.client_id, "release", lease.lease_id);
    if (held.current?.lease_id === lease.lease_id) held.current = null;
    if (mounted.current) setState(current => ({ ...current, rows: current.rows.filter(row => row.lease_id !== lease.lease_id) }));
  }), [owner, session, portfolio, serial]);
  const register = useCallback((next: Target) => {
    if (targetRef.current?.clientId !== next?.clientId || targetRef.current?.unitId !== next?.unitId) {
      ++targetGeneration.current;
      pausedClient.current = null;
    }
    targetRef.current = next;
    setTarget(current => current?.clientId === next?.clientId && current?.unitId === next?.unitId && current?.busy === next?.busy ? current : next);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    mounted.current = true;
    void refresh();
    const poll = window.setInterval(() => void refresh(), 5_000);
    const renew = window.setInterval(() => {
      const lease = held.current;
      if (!lease) return;
      void serial(async () => {
        ++sequence.current;
        try {
          const response = await updateSundayReservation(owner, session, portfolio, lease.client_id, "renew", lease.lease_id);
          if (held.current?.lease_id !== lease.lease_id) return;
          held.current = response.granted ? response.reservation : null;
          if (mounted.current) setState(current => ({ ...current, ready: response.granted, message: response.granted ? "" : "La reserva venció o pasó a otro cobrador. Tus cambios pendientes se conservaron.", rows: [...current.rows.filter(row => row.unit_key !== lease.unit_key), ...(response.reservation ? [response.reservation] : [])] }));
        } catch (error) {
          if (mounted.current) setState(current => ({ ...current, ready: false, message: textError(error) }));
        }
      });
    }, 20_000);
    const expire = window.setInterval(() => {
      if (held.current && held.current.validUntil <= performance.now() && stateRef.current.ready) setState(current => ({ ...current, ready: false, message: "La reserva venció. Reintenta para continuar; tus cambios pendientes se conservaron." }));
    }, 1_000);
    const wake = () => void refresh();
    window.addEventListener("focus", wake); window.addEventListener("online", wake);
    const channel = supabase?.channel(`cxc-sunday-reservations:${owner}:${session}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cxc_sunday_unit_reservations", filter: `user_id=eq.${owner}` }, wake).subscribe(wake);
    return () => {
      mounted.current = false; ++sequence.current;
      window.clearInterval(poll); window.clearInterval(renew); window.clearInterval(expire);
      window.removeEventListener("focus", wake); window.removeEventListener("online", wake);
      if (channel) void supabase?.removeChannel(channel);
      const lease = held.current;
      if (lease) void releaseLease(lease).catch(() => undefined);
    };
  }, [enabled, owner, actor, session, portfolio, refresh, releaseLease, serial]);
  useEffect(() => {
    if (state.advancing || target && pausedClient.current === target.clientId) return;
    const lease = held.current;
    if (lease && (!target || sundayUnitKey(target.unitId) !== lease.unit_key)) void releaseLease(lease).catch(error => {
      if (mounted.current) setState(current => ({ ...current, ready: false, message: textError(error) }));
    });
  }, [target?.clientId, target?.unitId, state.rows, state.advancing, releaseLease]);
  const owns = useCallback((unit: string) => {
    if (!enabled) return true;
    const lease = held.current;
    return stateRef.current.ready && !stateRef.current.working && Boolean(lease && lease.unit_key === sundayUnitKey(unit) && lease.validUntil > performance.now());
  }, [enabled]);
  const claim = useCallback(async () => {
    const selected = targetRef.current;
    if (!enabled || !selected || claiming.current) return;
    const generation = targetGeneration.current;
    claiming.current = true;
    setState(current => ({ ...current, working: true, message: "" }));
    try {
      await serial(async () => {
        if (!mounted.current || generation !== targetGeneration.current) return;
        ++sequence.current;
        const response = await updateSundayReservation(owner, session, portfolio, selected.clientId, "claim");
        if (!mounted.current || generation !== targetGeneration.current) {
          if (response.granted && response.reservation) await updateSundayReservation(owner, session, portfolio, selected.clientId, "release", response.reservation.lease_id);
          return;
        }
        held.current = response.granted ? response.reservation : null;
        if (mounted.current) setState(current => ({ ...current, ready: true, message: "", rows: [...current.rows.filter(row => row.unit_key !== sundayUnitKey(selected.unitId)), ...(response.reservation ? [response.reservation] : [])] }));
      });
    } catch (error) {
      if (mounted.current) setState(current => ({ ...current, ready: false, message: textError(error) }));
    } finally {
      claiming.current = false;
      if (mounted.current) setState(current => ({ ...current, working: false }));
    }
  }, [enabled, owner, session, portfolio, serial]);
  useEffect(() => {
    if (!enabled || !target || !state.ready || state.working || state.message || pausedClient.current === target.clientId || owns(target.unitId)) return;
    if (state.rows.some(row => row.unit_key === sundayUnitKey(target.unitId) && row.validUntil > performance.now())) return;
    void claim();
  }, [enabled, target?.clientId, target?.unitId, state, owns, claim]);
  const release = useCallback(async () => {
    const lease = held.current;
    if (!lease || targetRef.current?.busy) return;
    pausedClient.current = targetRef.current?.clientId ?? null;
    setState(current => ({ ...current, working: true }));
    try { await releaseLease(lease); } catch (error) { if (mounted.current) setState(current => ({ ...current, ready: false, message: textError(error) })); }
    finally { if (mounted.current) setState(current => ({ ...current, working: false })); }
  }, [releaseLease]);
  const advance = useCallback(async (client: string, token: string, candidates: string[], current: (clientId?: string, unit?: string) => boolean) => {
    if (!enabled || targetRef.current?.clientId !== client || targetRef.current.busy || stateRef.current.working || !current()) return { status: "cancelled" as const };
    // Do not reclaim a finished unit while awaiting the handoff, retrying a lost
    // response, or remaining on the last unit. Navigation enables claiming again.
    pausedClient.current = client;
    setState(value => ({ ...value, working: true, advancing: true, message: "" }));
    try {
      return await serial(async () => {
        ++sequence.current;
        const response = await advanceSundayReservation(owner, session, portfolio, client, token, candidates);
        if (!mounted.current || targetRef.current?.clientId !== client || !current(response.reservation?.client_id, response.reservation?.unit_key)) {
          if (response.reservation) await updateSundayReservation(owner, session, portfolio, response.reservation.client_id, "release", response.reservation.lease_id);
          if (held.current?.lease_id === response.reservation?.lease_id || held.current?.lease_id === token) held.current = null;
          return { status: "cancelled" as const };
        }
        held.current = response.reservation;
        setState(value => ({ ...value, ready: true, rows: [...value.rows.filter(row => row.lease_id !== token && row.session_id !== session), ...(response.reservation ? [response.reservation] : [])] }));
        return { status: response.status, clientId: response.reservation?.client_id };
      });
    } catch (error) {
      if (mounted.current) setState(value => ({ ...value, ready: false, message: textError(error) }));
      return { status: "error" as const };
    } finally { if (mounted.current) setState(value => ({ ...value, working: false, advancing: false })); }
  }, [enabled, owner, session, portfolio, serial]);
  const api = useMemo<API>(() => ({ enabled, ready: state.ready, working: state.working, advancing: state.advancing, message: state.message, target,
    register, owns, forUnit: unit => state.rows.find(row => row.unit_key === sundayUnitKey(unit) && row.validUntil > performance.now()),
    authorize: () => {
      if (!enabled) return {};
      const selected = targetRef.current;
      if (!selected || !owns(selected.unitId)) throw Object.assign(Error("La gestión de este auto aún no está disponible. Tus cambios pendientes se conservaron."), { code: "CXC_RESERVATION_REQUIRED" });
      return { reservationId: held.current!.lease_id };
    }, claim, release, advance
  }), [enabled, state, target, register, owns, claim, release, advance]);
  return <Context.Provider value={api}>{children}</Context.Provider>;
}

export function SundayReservationPanel({ unit }: { unit: string }) {
  const reservation = useSundayUnitReservation();
  if (!reservation?.enabled || !reservation.target || reservation.owns(unit) || reservation.advancing) return null;
  const held = reservation.message ? undefined : reservation.forUnit(unit);
  if (!held && !reservation.message) return null;
  return <section className={`ar-sunday-reservation ${held ? "is-held" : ""}`} aria-label={`Estado de gestión de ${unit}`} data-cxc-reservation-controls>
    <div role="status" aria-live="polite"><strong>{held ? `${held.collector_name} está gestionando ${unit}` : "No se pudo habilitar la gestión"}</strong>
      <p>{held ? "Puedes consultar la ficha o pasar a otro auto. Se habilitará automáticamente cuando termine." : "Se reintentará automáticamente. Tus cambios pendientes se conservan."}</p>
    </div>
  </section>;
}
