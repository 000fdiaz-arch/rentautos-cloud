import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  loadCloudClients,
  loadCloudActiveRoutePayments,
  loadCloudPendingCashPayments,
  loadCloudPayments,
  loadCloudPaymentsRecent,
  normalizeCloudClient,
  saveCloudClients,
  saveCloudPayments,
  syncCloudClientsDelta,
  syncCloudPaymentsDelta
} from "../cloudData";
import { getBusinessDateKey } from "../billing";
import type { AppPage } from "./appRoutes";
import { MIRROR_STARTUP_GROUPS, PAGE_STARTUP_REQUIREMENTS } from "./startupRequirements";
import { useProgressiveStartup, type StartupJob } from "./useProgressiveStartup";
import { disableCloudMirror, initializeCloudMirror } from "../cloudMirror";
import { supabase } from "../lib/supabase";
import { isSupabaseOnlyMode } from "../persistenceMode";
import { loadValidatedInitialPayments } from "../cloud/validatedPaymentsSnapshot";
import {
  loadClients,
  loadClientsFromIndexedDb,
  loadPayments,
  loadPaymentsFromIndexedDb,
  saveClients,
  savePayments
} from "../storage";
import type { Client, Payment } from "../types";
import {
  buildCloudErrorMessage,
  getCloudSaveErrorMessage,
  mergeById,
  repairDuplicateActiveUnits,
  type PendingCoreSyncSnapshot
} from "./appShellRules";
import {
  clearPendingCoreSync,
  loadPendingCoreSync,
  persistPendingCoreSync
} from "./pendingCoreSyncStorage";

const CORE_DATA_FALLBACK_POLL_MS = 30 * 60_000;
const INITIAL_PAYMENTS_LIMIT = 300;
const CLOUD_BOOT_BLOCK_MS = 10_000;
const PERF_LOGS_ENABLED = import.meta.env.VITE_PERF_LOGS === "1";


export type CoreSyncStatus = "idle" | "syncing" | "ok" | "error";

type UseCoreCloudSyncOptions = {
  enabled?: boolean;
  page: AppPage;
  userId?: string;
  ownerUserId?: string;
  isReadOnly: boolean;
  cloudMirrorHydrationKeys?: string[];
  clients: Client[];
  payments: Payment[];
  setClients: Dispatch<SetStateAction<Client[]>>;
  setPayments: Dispatch<SetStateAction<Payment[]>>;
  fullPaymentHistoryLoaded: boolean;
  setFullPaymentHistoryLoaded: Dispatch<SetStateAction<boolean>>;
  onSettingsReload: () => void;
};

async function measureAsync<T>(label: string, task: () => Promise<T>): Promise<T> {
  if (!PERF_LOGS_ENABLED) return task();
  const startedAt = performance.now();
  try {
    return await task();
  } finally {
    console.info(`[Rentautos perf] ${label}: ${Math.round(performance.now() - startedAt)}ms`);
  }
}

async function loadRecentAndPendingCloudPayments(ownerUserId: string): Promise<Payment[]> {
  const throughDate = getBusinessDateKey();
  const [snapshot, routePayments] = await Promise.all([
    loadValidatedInitialPayments(ownerUserId, throughDate, INITIAL_PAYMENTS_LIMIT),
    loadCloudActiveRoutePayments(ownerUserId, throughDate)
  ]);
  if (snapshot) return mergeById(mergeById(snapshot.recent, snapshot.pending), routePayments);
  const [recentPayments, pendingCashPayments] = await Promise.all([
    loadCloudPaymentsRecent(ownerUserId, INITIAL_PAYMENTS_LIMIT),
    loadCloudPendingCashPayments(ownerUserId, throughDate)
  ]);
  return mergeById(mergeById(recentPayments, pendingCashPayments), routePayments);
}

export function useCoreCloudSync({
  enabled = true,
  page,
  userId,
  ownerUserId,
  isReadOnly,
  cloudMirrorHydrationKeys,
  clients,
  payments,
  setClients,
  setPayments,
  fullPaymentHistoryLoaded,
  setFullPaymentHistoryLoaded,
  onSettingsReload
}: UseCoreCloudSyncOptions) {
  const [cloudBootTimedOut, setCloudBootTimedOut] = useState(false);
  const [syncStatus, setSyncStatus] = useState<CoreSyncStatus>("idle");
  const [syncErrorMessage, setSyncErrorMessage] = useState("");
  const [lastSyncAt, setLastSyncAt] = useState("");
  const pendingCoreSyncRef = useRef<PendingCoreSyncSnapshot | null>(null);
  const coreSyncRetryTimerRef = useRef<number | null>(null);
  const coreSyncInFlightRef = useRef(false);

  useEffect(() => {
    if (enabled) return;
    void savePendingSnapshot(null);
    setCloudBootTimedOut(false);
    setSyncStatus("ok");
    setSyncErrorMessage("");
  }, [enabled]);

  async function savePendingSnapshot(snapshot: PendingCoreSyncSnapshot | null): Promise<boolean> {
    pendingCoreSyncRef.current = snapshot;
    try {
      if (snapshot) await persistPendingCoreSync(snapshot);
      else await clearPendingCoreSync();
      return true;
    } catch (error) {
      console.error("No se pudo persistir la sincronizacion pendiente en IndexedDB.", error);
      setSyncStatus("error");
      setSyncErrorMessage("Hay cambios pendientes en memoria. Se reintentara la sincronizacion automaticamente.");
      return false;
    }
  }

  function scheduleRetry(delayMs = 4000): void {
    if (coreSyncRetryTimerRef.current !== null) window.clearTimeout(coreSyncRetryTimerRef.current);
    coreSyncRetryTimerRef.current = window.setTimeout(() => {
      coreSyncRetryTimerRef.current = null;
      void flushPendingCoreSync();
    }, delayMs);
  }

  async function flushPendingCoreSync(): Promise<boolean> {
    if (!enabled) return true;
    if (!ownerUserId || !coreReady) return false;
    const snapshot = pendingCoreSyncRef.current;
    if (!snapshot) return true;
    if (coreSyncInFlightRef.current) return false;

    coreSyncInFlightRef.current = true;
    try {
      setSyncStatus("syncing");
      if (snapshot.paymentsComplete) await saveCloudPayments(ownerUserId, snapshot.payments);
      else await syncCloudPaymentsDelta(ownerUserId, [], snapshot.payments);
      await saveCloudClients(ownerUserId, snapshot.clients);
      if (pendingCoreSyncRef.current?.token === snapshot.token) await savePendingSnapshot(null);
      setSyncStatus("ok");
      setSyncErrorMessage("");
      setLastSyncAt(new Date().toLocaleTimeString());
      return true;
    } catch (error) {
      console.error("No se pudo sincronizar clientes/pagos pendientes en cloud.", error);
      setSyncStatus("error");
      setSyncErrorMessage(getCloudSaveErrorMessage(error));
      scheduleRetry(5000);
      return false;
    } finally {
      coreSyncInFlightRef.current = false;
    }
  }

  async function queueCoreSync(nextClients: Client[], nextPayments: Payment[]): Promise<void> {
    if (!enabled) return;
    if (!ownerUserId) return;
    await savePendingSnapshot({
      userId: ownerUserId,
      token: Date.now() + Math.random(),
      clients: nextClients,
      payments: nextPayments,
      paymentsComplete: fullPaymentHistoryLoaded
    });
    scheduleRetry(5000);
  }

  async function syncCoreDeltaOrQueue(
    previousClients: Client[],
    nextClients: Client[],
    previousPayments: Payment[],
    nextPayments: Payment[]
  ): Promise<void> {
    if (!enabled) return;
    if (!ownerUserId) return;
    try {
      setSyncStatus("syncing");
      await syncCloudPaymentsDelta(ownerUserId, previousPayments, nextPayments);
      await syncCloudClientsDelta(ownerUserId, previousClients, nextClients);
      setSyncStatus("ok");
      setSyncErrorMessage("");
      setLastSyncAt(new Date().toLocaleTimeString());
    } catch (error) {
      if (isSupabaseOnlyMode) {
        setSyncStatus("error");
        setSyncErrorMessage(buildCloudErrorMessage(
          "No se pudo guardar en Supabase. Refresca y vuelve a intentar.",
          error,
          { includeRawFallback: true }
        ));
        throw error;
      }
      console.error("No se pudo sincronizar delta en cloud. Se encola snapshot completo.", error);
      await queueCoreSync(nextClients, nextPayments);
    }
  }

  function saveCoreCache(nextClients: Client[], nextPayments: Payment[]): void {
    if (isSupabaseOnlyMode) return;
    saveClients(nextClients);
    savePayments(nextPayments);
  }

  function applyRemoteRow(payload: unknown, table: "clients_cloud" | "payments_cloud"): void {
    if (pendingCoreSyncRef.current) {
      setSyncStatus("syncing");
      void flushPendingCoreSync();
      return;
    }
    const event = payload && typeof payload === "object"
      ? payload as { eventType?: unknown; new?: unknown; old?: unknown }
      : null;
    const eventType = typeof event?.eventType === "string" ? event.eventType : "";
    const row = (eventType === "DELETE" ? event?.old : event?.new) as { id?: unknown; data?: unknown } | undefined;
    const id = typeof row?.id === "string" ? row.id : "";
    if (!id) return;

    if (table === "clients_cloud") {
      setClients((current) => {
        const next = eventType === "DELETE"
          ? current.filter((client) => client.id !== id)
          : (() => {
              if (!row?.data || typeof row.data !== "object") return current;
              const incoming = normalizeCloudClient(row.data as Client);
              return current.some((client) => client.id === incoming.id)
                ? current.map((client) => client.id === incoming.id ? incoming : client)
                : [incoming, ...current];
            })();
        if (next !== current && !isSupabaseOnlyMode) saveClients(next);
        return next;
      });
    } else {
      setPayments((current) => {
        const next = eventType === "DELETE"
          ? current.filter((payment) => payment.id !== id)
          : (() => {
              if (!row?.data || typeof row.data !== "object") return current;
              const incoming = row.data as Payment;
              return current.some((payment) => payment.id === incoming.id)
                ? current.map((payment) => payment.id === incoming.id ? incoming : payment)
                : [incoming, ...current];
            })();
        if (next !== current && !isSupabaseOnlyMode) savePayments(next);
        return next;
      });
    }
    setSyncStatus("ok");
    setSyncErrorMessage("");
    setLastSyncAt(new Date().toLocaleTimeString());
  }


  useEffect(() => {
    if (!enabled) return;
    if (isSupabaseOnlyMode) return;
    let cancelled = false;
    void Promise.all([loadClientsFromIndexedDb(), loadPaymentsFromIndexedDb()]).then(([indexedClients, indexedPayments]) => {
      if (cancelled) return;
      if (indexedClients.length > 0) setClients((current) => current.length > 0 ? current : indexedClients);
      if (indexedPayments.length > 0) setPayments((current) => current.length > 0 ? current : indexedPayments);
    }).catch((error) => console.error("No se pudo hidratar cache local desde IndexedDB.", error));
    return () => { cancelled = true; };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      void savePendingSnapshot(null);
      return;
    }
    if (isSupabaseOnlyMode) {
      void savePendingSnapshot(null);
      return;
    }
    let cancelled = false;
    void loadPendingCoreSync(ownerUserId).then((snapshot) => {
      if (cancelled || !snapshot) return;
      pendingCoreSyncRef.current = snapshot;
      setClients(snapshot.clients);
      setPayments(snapshot.payments);
      setSyncStatus("error");
      setSyncErrorMessage("Hay cambios pendientes por sincronizar. Se reintentara automaticamente.");
    }).catch((error) => {
      console.error("No se pudo cargar la sincronizacion pendiente desde IndexedDB.", error);
    });
    return () => { cancelled = true; };
  }, [enabled, ownerUserId]);

  const startupJobs: Record<string, StartupJob> = {};
  if (enabled && ownerUserId) {
    startupJobs.clients = async isCurrent => {
      const cloudClients = await measureAsync("load clients", () => loadCloudClients(ownerUserId));
      if (!isCurrent()) return;
      const local = isSupabaseOnlyMode ? [] : loadClients();
      const next = isSupabaseOnlyMode ? cloudClients
        : mergeById(clients.length > 0 ? clients : local, cloudClients);
      const repaired = isReadOnly ? { clients: next, changed: false } : repairDuplicateActiveUnits(next);
      if (repaired.changed) await saveCloudClients(ownerUserId, repaired.clients);
      if (!isCurrent()) return;
      setClients(repaired.clients);
      if (!isSupabaseOnlyMode) saveClients(repaired.clients);
    };
    startupJobs.payments = async isCurrent => {
      const cloudPayments = await measureAsync("load recent and pending payments", () => loadRecentAndPendingCloudPayments(ownerUserId));
      if (!isCurrent()) return;
      const local = isSupabaseOnlyMode ? [] : loadPayments();
      const next = isSupabaseOnlyMode ? cloudPayments
        : mergeById(payments.length > 0 ? payments : local, cloudPayments);
      setPayments(next);
      setFullPaymentHistoryLoaded(false);
      if (!isSupabaseOnlyMode) savePayments(next);
    };
    for (const [name, keys] of Object.entries(MIRROR_STARTUP_GROUPS)) {
      const allowed = keys.filter(key => !cloudMirrorHydrationKeys || cloudMirrorHydrationKeys.includes(key));
      if (!allowed.length) continue;
      startupJobs[name] = async isCurrent => {
        await measureAsync("cloud mirror " + name, () => initializeCloudMirror(ownerUserId, {
          hydrateKeys: allowed,
          isCurrent
        }));
        if (isCurrent()) onSettingsReload();
      };
    }
  }
  const startupScope = JSON.stringify([enabled, ownerUserId, isReadOnly, cloudMirrorHydrationKeys]);
  const startup = useProgressiveStartup(startupScope, startupJobs, PAGE_STARTUP_REQUIREMENTS[page]);
  const cloudReady = startup.ready;
  const coreReady = startup.readyFor(["clients", "payments"]);
  const clientsReady = startup.readyFor(["clients"]);
  const pageReady = startup.pageReady;
  const pageLoadError = startup.error
    ? buildCloudErrorMessage("No se pudieron cargar los datos de esta pantalla.", startup.error, { includeRawFallback: true })
    : "";

  useEffect(() => {
    if (startup.backgroundError) {
      setSyncStatus("error");
      setSyncErrorMessage(buildCloudErrorMessage("Fallo la sincronizacion inicial con nube.", startup.backgroundError, { includeRawFallback: true }));
    } else if (cloudReady) {
      setSyncStatus("ok");
      setSyncErrorMessage("");
      setLastSyncAt(new Date().toLocaleTimeString());
    } else {
      setSyncStatus("syncing");
      setSyncErrorMessage("");
    }
  }, [cloudReady, startup.backgroundError, startupScope]);

  useEffect(() => () => disableCloudMirror(), [startupScope]);

  useEffect(() => {
    if (!enabled) return;
    if (!userId || pageReady) {
      setCloudBootTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setCloudBootTimedOut(true), CLOUD_BOOT_BLOCK_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, pageReady, userId, page]);


  useEffect(() => {
    if (!enabled) return;
    if (!ownerUserId || !coreReady || !supabase) return;
    const client = supabase;
    let cancelled = false;
    let realtimeHealthy = false;
    let hasConnected = false;
    const reload = async () => {
      if (pendingCoreSyncRef.current) {
        void flushPendingCoreSync();
        return;
      }
      try {
        const [cloudClients, cloudPayments] = await Promise.all([
          loadCloudClients(ownerUserId),
          loadRecentAndPendingCloudPayments(ownerUserId)
        ]);
        if (cancelled) return;
        const repaired = isReadOnly
          ? { clients: cloudClients, changed: false }
          : repairDuplicateActiveUnits(cloudClients);
        if (repaired.changed) await saveCloudClients(ownerUserId, repaired.clients);
        setClients(repaired.clients);
        setPayments((current) => mergeById(current, cloudPayments));
        saveCoreCache(repaired.clients, cloudPayments);
        setLastSyncAt(new Date().toLocaleTimeString());
      } catch (error) {
        console.error("No se pudo refrescar clientes/pagos desde nube.", error);
      }
    };
    const channel = client
      .channel(`clients-core-live-${ownerUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "clients_cloud", filter: `user_id=eq.${ownerUserId}` }, (payload) => applyRemoteRow(payload, "clients_cloud"))
      .on("postgres_changes", { event: "*", schema: "public", table: "payments_cloud", filter: `user_id=eq.${ownerUserId}` }, (payload) => applyRemoteRow(payload, "payments_cloud"))
      .subscribe((status) => {
        const wasHealthy = realtimeHealthy;
        realtimeHealthy = status === "SUBSCRIBED";
        if (!realtimeHealthy) return;

        // The initial cloud load already produced a current snapshot. Reload only
        // after a real disconnect so healthy tabs do not repeatedly download the
        // full client list and recent payments every fallback interval.
        if (hasConnected && !wasHealthy && !document.hidden) void reload();
        hasConnected = true;
      });
    const fallbackTimer = window.setInterval(() => {
      if (!document.hidden && !realtimeHealthy) void reload();
    }, CORE_DATA_FALLBACK_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [enabled, ownerUserId, coreReady]);

  useEffect(() => {
    if (!enabled) return;
    const handleOnline = () => { void flushPendingCoreSync(); };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
      if (coreSyncRetryTimerRef.current !== null) window.clearTimeout(coreSyncRetryTimerRef.current);
    };
  }, [enabled, ownerUserId, cloudReady]);

  useEffect(() => {
    if (!enabled) return;
    if (!ownerUserId || !cloudReady) return;
    let timer: number | null = null;
    const handlePing = () => {
      setSyncStatus("syncing");
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setSyncStatus("ok");
        setSyncErrorMessage("");
        setLastSyncAt(new Date().toLocaleTimeString());
      }, 250);
    };
    window.addEventListener("cobrapp:cloud-sync-ping", handlePing);
    return () => {
      window.removeEventListener("cobrapp:cloud-sync-ping", handlePing);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled, ownerUserId, cloudReady]);

  async function refreshPaymentsFromSource(): Promise<void> {
    if (!enabled) return;
    if (pendingCoreSyncRef.current && !(await flushPendingCoreSync())) {
      throw new Error("No se pudieron sincronizar los cambios pendientes.");
    }
    setSyncStatus("syncing");
    try {
      let refreshedPayments: Payment[];
      let usedRecentFallback = false;
      if (ownerUserId) {
        try {
          refreshedPayments = await measureAsync("manual payments refresh", () => loadCloudPayments(ownerUserId));
          setFullPaymentHistoryLoaded(true);
        } catch (error) {
          console.error("No se pudo cargar historial completo; se intentara cargar pagos recientes.", error);
          refreshedPayments = await loadRecentAndPendingCloudPayments(ownerUserId);
          usedRecentFallback = true;
          setFullPaymentHistoryLoaded(false);
        }
      } else {
        const indexed = await loadPaymentsFromIndexedDb();
        refreshedPayments = indexed.length > 0 ? indexed : loadPayments();
        setFullPaymentHistoryLoaded(true);
      }
      setPayments(refreshedPayments);
      if (!isSupabaseOnlyMode) savePayments(refreshedPayments);
      setSyncStatus("ok");
      setSyncErrorMessage(usedRecentFallback ? "No se pudo cargar el historial completo; se cargaron pagos recientes." : "");
      setLastSyncAt(new Date().toLocaleTimeString());
    } catch (error) {
      setSyncStatus("error");
      setSyncErrorMessage(buildCloudErrorMessage("Fallo la actualizacion manual de pagos.", error, { includeRawFallback: true }));
      throw error;
    }
  }

  return {
    cloudReady,
    cloudBootTimedOut,
    pageReady,
    pageLoadError,
    clientsReady,
    retryPageLoad: startup.retry,
    syncStatus,
    syncErrorMessage,
    lastSyncAt,
    setSyncStatus,
    setSyncErrorMessage,
    setLastSyncAt,
    flushPendingCoreSync,
    syncCoreDeltaOrQueue,
    refreshPaymentsFromSource
  };
}
