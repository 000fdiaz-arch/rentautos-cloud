export function transientRoutePublicationError(error: unknown): boolean {
  const row = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = String(row.code ?? "");
  if (code === "42501" || code === "40001" || code.startsWith("22") || code.startsWith("23")) return false;
  return code === "57014" || code.startsWith("08") || ["ABORT_ERR", "ECONNRESET", "ETIMEDOUT"].includes(code)
    || /abort|timeout|timed out|network|fetch|connection|service unavailable|bad gateway/i.test(`${row.name ?? ""} ${row.message ?? ""} ${row.details ?? ""}`);
}

// Retry only the failed revision. Permission failures and obsolete preparations
// keep their explicit error and cannot be replayed by another unit's retry.
export function createRoutePublicationRetries(retry: (key: string) => void) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const failures = new Map<string, number>();
  const clear = (key: string) => {
    const timer = timers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(key); failures.delete(key);
  };
  return {
    failed(key: string, error: unknown) {
      if (!transientRoutePublicationError(error) || timers.has(key)) return;
      const count = failures.get(key) ?? 0;
      failures.set(key, count + 1);
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(count, 5));
      timers.set(key, setTimeout(() => { timers.delete(key); retry(key); }, delay));
    },
    confirmed: clear,
    resume() { for (const key of [...timers.keys()]) { clear(key); retry(key); } },
    clear() { for (const key of [...timers.keys()]) clear(key); failures.clear(); }
  };
}
