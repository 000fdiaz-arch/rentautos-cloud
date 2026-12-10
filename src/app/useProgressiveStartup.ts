import { useEffect, useRef, useState } from "react";

type Status = { ready: boolean; error?: unknown };
export type StartupJob = (isCurrent: () => boolean) => Promise<void>;

// Jobs are shared across navigation: opening another screen joins its existing
// reads instead of restarting hydration or replacing data the user has edited.
export function useProgressiveStartup(scope: string, jobs: Record<string, StartupJob>, required: string[]) {
  const [state, setState] = useState<{ scope: string; status: Record<string, Status> }>({ scope: "", status: {} });
  const [attempt, setAttempt] = useState(0);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const runnerRef = useRef<{ ensure: (names: string[], retry: boolean) => void }>();
  const requiredKey = JSON.stringify(required);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    let timer = 0;
    let backgroundStarted = false;
    let requestVersion = 0;
    const currentJobs = jobsRef.current;
    const status: Record<string, Status> = {};
    const pending = new Map<string, Promise<void>>();
    const isCurrent = () => !cancelled;
    const publish = () => { if (!cancelled) setState({ scope, status: { ...status } }); };
    const start = (name: string, retry: boolean): Promise<void> => {
      if (cancelled || !currentJobs[name] || status[name]?.ready) return Promise.resolve();
      const existing = pending.get(name);
      if (existing) return existing;
      if (status[name]?.error && !retry) return Promise.resolve();
      status[name] = { ready: false };
      const promise = Promise.resolve().then(() => {
        if (!cancelled) return currentJobs[name](isCurrent);
      }).then(() => {
        status[name] = { ready: true };
      }, error => {
        status[name] = { ready: false, error };
      }).finally(() => {
        pending.delete(name);
        publish();
      });
      pending.set(name, promise);
      publish();
      return promise;
    };
    const ensure = (names: string[], retry: boolean) => {
      const version = ++requestVersion;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      void Promise.all(names.map(name => start(name, retry))).then(() => {
        if (cancelled || backgroundStarted || version !== requestVersion) return;
        // Let React commit the requested screen and the browser paint before
        // unrelated collections, histories and menu counters compete for work.
        frame = window.requestAnimationFrame(() => {
          timer = window.setTimeout(() => {
            if (cancelled || version !== requestVersion) return;
            backgroundStarted = true;
            Object.keys(currentJobs).forEach(name => { void start(name, retry); });
          }, 0);
        });
      });
    };
    runnerRef.current = { ensure };
    publish();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [scope]);

  useEffect(() => {
    runnerRef.current?.ensure(JSON.parse(requiredKey), attempt > 0);
  }, [scope, requiredKey, attempt]);

  const status = state.scope === scope ? state.status : {};
  const readyFor = (names: string[]) => names.every(name => !jobs[name] || status[name]?.ready);
  return {
    ready: readyFor(Object.keys(jobs)),
    pageReady: readyFor(required),
    readyFor,
    error: required.map(name => status[name]?.error).find(Boolean),
    backgroundError: Object.values(status).map(item => item.error).find(Boolean),
    retry: () => setAttempt(value => value + 1)
  };
}
