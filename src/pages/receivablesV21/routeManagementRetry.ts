import { createRoutePublicationRetries, transientRoutePublicationError } from "./routePublicationRetry";

export type RouteManagementRetryTarget = { owner: string; epoch: number; revisions: Array<[string, string]> };

// Retain only explicitly submitted route revisions. The caller checks current
// ownership, generation and local edits before reusing the protected save queue.
export function createRouteManagementRetries(retry: (target: RouteManagementRetryTarget) => boolean) {
  const pending = new Map<string, RouteManagementRetryTarget>();
  const keyFor = (target: RouteManagementRetryTarget) => JSON.stringify([target.owner, target.epoch, target.revisions]);
  const scheduler = createRoutePublicationRetries(key => {
    const target = pending.get(key); pending.delete(key);
    if (!target || !retry(target)) scheduler.confirmed(key);
  });
  const confirmed = (target: RouteManagementRetryTarget) => { const key = keyFor(target); pending.delete(key); scheduler.confirmed(key); };
  return {
    failed(target: RouteManagementRetryTarget, error: unknown) {
      if (!transientRoutePublicationError(error)) { confirmed(target); return; }
      pending.set(keyFor(target), target); scheduler.failed(keyFor(target), error);
    },
    confirmed,
    resume: () => scheduler.resume(),
    clear() { pending.clear(); scheduler.clear(); },
  };
}
