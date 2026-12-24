import { createContext, useContext, useLayoutEffect, useRef } from "react";
import type { NavigationCompletion, NavigationEntry } from "./navigationCloudData";

export type NavigationConsumer = { canApply: (rows: NavigationEntry[]) => boolean; canComplete?: () => boolean; apply: (rows: NavigationEntry[]) => void; completion?: () => NavigationCompletion | null; completed?: (id: string) => void };
export const NavigationLiveContext = createContext<{
  register: (key: string, consumer: NavigationConsumer) => () => void;
  resume: () => void;
} | null>(null);

export function useLiveNavigation(key: string, consumer: NavigationConsumer): void {
  const context = useContext(NavigationLiveContext);
  const latest = useRef(consumer); latest.current = consumer;
  useLayoutEffect(() => context?.register(key, {
    canApply: rows => latest.current.canApply(rows), apply: rows => latest.current.apply(rows), completion: () => latest.current.completion?.() ?? null,
    canComplete: () => latest.current.canComplete?.() ?? latest.current.canApply([]),
    completed: id => latest.current.completed?.(id)
  }), [context, key]);
  // Reconsider a deferred update after a save, validation, or dialog closes.
  useLayoutEffect(() => { context?.resume(); });
}
