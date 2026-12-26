import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { supabase } from "../../lib/supabase";
import { OTHER_MANAGEMENT, updateManagementActivity, type ManagementGeneration, type ManagementSession } from "./managementActivityData";
import { createManagementSession, type ManagementSessionIdentity } from "./managementSession";
import { prepareManagementSession } from "./sundayReservationData";

type Consumer = { busy: boolean; editable: boolean; refresh: (force?: boolean) => Promise<void>;
  reservationRequired?: boolean; authorizeReservation?: () => { reservationId?: string } };
type Activity = { sessionId: string; clearBlocked: boolean; clearReason: string; ensure: () => Promise<ManagementSession>;
  renew: () => Promise<ManagementSession>;
  recoverDraft: () => Promise<ManagementSession>; generation: () => ManagementGeneration | null;
  isProtected: () => boolean; register: (consumer: Consumer) => void };
const Context = createContext<Activity | null>(null);
// Focus on a saved checkbox is not unfinished typing; pending writes are reported by the consumer.
export const MANAGEMENT_TEXT_INPUT_SELECTOR = "input:not([type='checkbox']):not([type='radio']),textarea,select,[contenteditable='true']";
export const useManagementActivity = () => useContext(Context);
export function useReportManagementActivity(activity: Activity | null, consumer: Consumer) {
  useLayoutEffect(() => { activity?.register(consumer); });
}
const errorText = (e: unknown) => typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : "No se pudo comprobar la gestión. Reintenta sin cerrar esta pantalla.";
type GuardProps = { owner: string; actor: string; portfolio: string; children: ReactNode; editable?: boolean };
export function ManagementActivityGuard(props: GuardProps) {
  const { owner, actor, portfolio, editable = true } = props;
  const key = JSON.stringify([owner, actor, portfolio, editable]);
  const pending = useRef<{ key: string; promise: Promise<ManagementSessionIdentity> } | null>(null);
  const [session, setSession] = useState({ key: "", id: "" });
  const [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    // Reuse the same acquisition during React StrictMode's effect replay.
    if (pending.current?.key !== key) pending.current = { key, promise: createManagementSession(owner, actor, portfolio) };
    setError("");
    void pending.current.promise.then(async identity => {
      if (!current) return;
      if (editable) await prepareManagementSession(owner, identity.id, portfolio, identity.epoch);
      if (current) setSession({ key, id: identity.id });
    }).catch(error => { if (current) setError(errorText(error)); });
    return () => { current = false; };
  }, [owner, actor, portfolio, editable, key, attempt]);
  if (session.key !== key) return error ? <section role="alert"><p>{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Reintentar preparación</button></section> : <p role="status">Preparando gestión…</p>;
  return <ActiveManagementActivityGuard key={key} {...props} session={session.id} />;
}

function ActiveManagementActivityGuard({ owner, actor, portfolio, children, session }: GuardProps & { session: string }) {
  const [state, setState] = useState({ ready: false, blocked: false, message: "", starting: false });
  const host = useRef<HTMLDivElement>(null), consumer = useRef<Consumer | null>(null), generation = useRef<ManagementGeneration | null>(null);
  const until = useRef(0), starting = useRef(false), mounted = useRef(true), queue = useRef<Promise<unknown>>(Promise.resolve());
  const acquisition = useRef<Promise<ManagementSession> | null>(null), releaseTimer = useRef(0);
  const statusQueued = useRef(false);
  const releasing = useRef(false);
  const excluded = (target: Element | null) => Boolean(target?.closest(".ar-clear-management,[data-cxc-clear-dialog],[data-cxc-draft-recovery],.ar-unit-search,[data-cxc-reservation-controls]"))
    || Boolean(consumer.current?.reservationRequired && target?.closest(".ar-collector-portfolio,.ar-contact-counters,.ar-ledger-unit-navigation,.ar-history-open,.ar-essential-unit"));
  const editing = () => {
    const active = document.activeElement;
    return Boolean(active && host.current?.contains(active) && !excluded(active) && active.matches(MANAGEMENT_TEXT_INPUT_SELECTOR))
      || Boolean(host.current?.querySelector("[role='dialog']:not([data-cxc-clear-dialog]):not([data-cxc-draft-recovery]),details.ar-optional-collection.is-optional[open]"));
  };
  const protectedNow = () => starting.current || Boolean(consumer.current?.busy) || editing();
  const serial = <T,>(operation: () => Promise<T>): Promise<T> => { const task = queue.current.catch(() => undefined).then(operation); queue.current = task; return task; };
  const send = (active: boolean | null) => serial(async () => {
    const result = await updateManagementActivity(owner, portfolio, session, active, generation.current);
    if (!generation.current) generation.current = result.generation;
    if (active === true) until.current = performance.now() + 100_000;
    if (active === false) until.current = 0;
    if (mounted.current) setState(v => ({ ...v, ready: true, blocked: result.blocked, message: "" }));
    return result;
  });
  const ensure = (recoverDraft = false, force = false): Promise<ManagementSession> => {
    let reservation: { reservationId?: string };
    try { reservation = consumer.current?.authorizeReservation?.() ?? {}; } catch (error) { return Promise.reject(error); }
    if (acquisition.current) return acquisition.current;
    if (!force && !recoverDraft && !releasing.current && until.current > performance.now()) return Promise.resolve({ owner, portfolio, session, generation: generation.current!, ...reservation });
    const wasProtected = protectedNow(); starting.current = true;
    setState(v => ({ ...v, starting: true }));
    const task = (async () => {
      const status = await send(null);
      if (generation.current && (generation.current.all !== status.generation.all || generation.current.scope !== status.generation.scope)) {
        if (wasProtected && !recoverDraft) throw Error("La gestión se reinició en otro equipo. Tus cambios permanecen en esta pantalla; no se han sobrescrito.");
        await consumer.current?.refresh(true); generation.current = status.generation;
      } else if (recoverDraft) {
        await consumer.current?.refresh(true); generation.current = status.generation;
      }
      await send(true);
      const current = consumer.current?.authorizeReservation?.() ?? {};
      if (current.reservationId !== reservation.reservationId) throw Error("La reserva cambió mientras se preparaba la gestión. Reintenta sin cerrar la pantalla.");
      return { owner, portfolio, session, generation: generation.current!, ...current };
    })().catch(e => { until.current = 0; if (mounted.current) setState(v => ({ ...v, message: errorText(e) })); throw e; })
      .finally(() => { starting.current = false; acquisition.current = null; if (mounted.current) setState(v => ({ ...v, starting: false })); scheduleRelease(); });
    acquisition.current = task; return task;
  };
  const refreshStatus = () => {
    if (statusQueued.current) return; statusQueued.current = true;
    void send(null).catch(e => { if (mounted.current) setState(v => ({ ...v, ready: false, message: errorText(e) })); }).finally(() => { statusQueued.current = false; });
  };
  const scheduleRelease = () => {
    window.clearTimeout(releaseTimer.current);
    releaseTimer.current = window.setTimeout(() => {
      if (protectedNow() || !until.current || releasing.current) return;
      // A new interaction must wait behind this release and reacquire before editing.
      releasing.current = true; until.current = 0;
      void send(false).then(() => { if (!protectedNow()) return consumer.current?.refresh(); })
        .catch(() => { until.current = 0; }).finally(() => { releasing.current = false; });
    }, 1200);
  };
  const controls = useRef({ ensure, send, refreshStatus, scheduleRelease, protectedNow });
  controls.current = { ensure, send, refreshStatus, scheduleRelease, protectedNow };
  const api = useMemo<Activity>(() => ({ sessionId: session,
    clearBlocked: !state.ready || state.blocked || Boolean(state.message),
    clearReason: state.blocked ? OTHER_MANAGEMENT : state.message || (!state.ready ? "Comprobando si hay gestiones en otros equipos…" : ""),
    ensure: () => controls.current.ensure(), isProtected: () => controls.current.protectedNow(),
    renew: () => controls.current.ensure(false, true),
    recoverDraft: () => controls.current.ensure(true), generation: () => generation.current,
    register: value => { consumer.current = value; controls.current.scheduleRelease(); }
  }), [session, state.ready, state.blocked, state.message]);
  useEffect(() => {
    if (consumer.current?.editable === false) { setState(v => ({ ...v, ready: true })); return; }
    mounted.current = true; controls.current.refreshStatus();
    const statusTimer = window.setInterval(() => controls.current.refreshStatus(), 15_000);
    const heartbeat = window.setInterval(() => {
      if (!controls.current.protectedNow()) { controls.current.scheduleRelease(); return; }
      void controls.current.send(true).catch(e => { until.current = 0; if (mounted.current) setState(v => ({ ...v, message: errorText(e) })); });
    }, 15_000);
    const wake = () => { controls.current.refreshStatus(); if (controls.current.protectedNow()) void controls.current.ensure().catch(() => undefined); };
    const blur = () => controls.current.scheduleRelease();
    window.addEventListener("online", wake); window.addEventListener("focus", wake); window.addEventListener("focusout", blur);
    document.addEventListener("toggle", blur, true);
    document.addEventListener("visibilitychange", wake);
    const channel = supabase?.channel(`cxc-management-activity:${owner}:${session}`).on("postgres_changes", {
      event: "*", schema: "public", table: "cxc_v21_management_activity_cloud", filter: `user_id=eq.${owner}`
    }, () => controls.current.refreshStatus()).subscribe();
    return () => { mounted.current = false; window.clearInterval(statusTimer); window.clearInterval(heartbeat); window.clearTimeout(releaseTimer.current);
      window.removeEventListener("online", wake); window.removeEventListener("focus", wake); window.removeEventListener("focusout", blur);document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("toggle", blur, true);
      if (channel) void supabase?.removeChannel(channel);
      void controls.current.send(false).catch(() => undefined);
    };
  }, [owner, actor, portfolio, session]);
  const intercept = (event: SyntheticEvent, replay: boolean) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || excluded(target) || consumer.current?.editable === false || !releasing.current && until.current > performance.now()) return;
    const control = target.closest<HTMLElement>("button,input,textarea,select,a,summary,[role='button'],[contenteditable='true']");
    if (!control) return;
    event.preventDefault();event.stopPropagation();
    void ensure().then(() => { if (!control.isConnected) return; control.focus(); if (replay) control.click(); }).catch(() => undefined);
  };
  return <Context.Provider value={api}><div ref={host} style={{ display: "contents" }}
    onPointerDownCapture={event => intercept(event, false)} onClickCapture={event => intercept(event, true)}
    onKeyDownCapture={event => { if (event.key !== "Tab" && event.key !== "Escape" && !(event.ctrlKey || event.metaKey)) intercept(event, false); }}
    onBeforeInputCapture={event => intercept(event, false)} onFocusCapture={event => { if (!excluded(event.target as Element) && consumer.current?.editable !== false) void ensure().catch(() => undefined); }}
    onBlurCapture={scheduleRelease}>
    {children}
    {state.starting || state.message ? <p role="status" style={{ position: "fixed", bottom: 42, right: 12, zIndex: 65, background: "white", padding: 8, maxWidth: "calc(100vw - 24px)" }}>{state.starting ? "Preparando gestión…" : state.message}</p> : null}
  </div></Context.Provider>;
}
