import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { createRouteClock } from "../lib/routeClock";

const clock = createRouteClock();
let pending: Promise<void> | undefined;
async function synchronize(): Promise<void> {
  if (!supabase) return;
  if (pending) return pending;
  pending = (async () => {
    const started = performance.now();
    const { data, error } = await supabase.rpc("read_route_server_time").abortSignal(AbortSignal.timeout(10_000));
    if (error) throw error;
    if (!clock.synchronize(data, started)) throw new Error("No se pudo sincronizar la hora de Ruta.");
  })().finally(() => { pending = undefined; });
  return pending;
}

export function useRouteClock(): { elapsedNow: number; refreshRouteClock: () => void } {
  const [elapsedNow, setElapsedNow] = useState(() => clock.now());
  const refreshRouteClock = () => { setElapsedNow(clock.now()); };
  useEffect(() => {
    let active = true;
    let nextSync = 0;
    let syncing = false;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      setElapsedNow(clock.now());
      if (syncing || performance.now() < nextSync) return;
      syncing = true;
      void synchronize().then(() => {
        nextSync = performance.now() + 60_000;
      }).catch(() => {
        nextSync = performance.now() + 5_000;
      }).finally(() => {
        syncing = false;
        if (active) setElapsedNow(clock.now());
      });
    };
    const resume = () => { nextSync = 0; tick(); };
    tick();
    const timer = window.setInterval(tick, 1_000);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  return { elapsedNow, refreshRouteClock };
}
