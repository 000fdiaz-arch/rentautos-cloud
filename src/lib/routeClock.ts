// A monotonic clock anchored to PostgreSQL. Device time and later clock changes
// never participate in the route duration.
export function createRouteClock(monotonicNow: () => number = () => performance.now()) {
  let anchor: { epoch: number; monotonic: number } | undefined;
  return {
    now: () => anchor ? anchor.epoch + monotonicNow() - anchor.monotonic : Number.NaN,
    synchronize(value: unknown, started: number, received = monotonicNow()) {
      const epoch = typeof value === "string" ? Date.parse(value) : Number.NaN;
      if (!Number.isFinite(epoch) || received < started || received - started > 10_000) return false;
      anchor = { epoch: epoch + (received - started) / 2, monotonic: received };
      return true;
    }
  };
}
