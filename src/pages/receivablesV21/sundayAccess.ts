import { useEffect, useState } from "react";
import { getBusinessDateKey } from "../../billing";

export function isSundayDate(date: string): boolean {
  return new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
}

// Refresh at midnight in Panama, including when a suspended tab wakes up.
export function useCollectionBusinessDate(): string {
  const [date, setDate] = useState(() => getBusinessDateKey());
  useEffect(() => {
    let timer = 0;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const current = getBusinessDateKey(now);
      setDate(current);
      const nextMidnight = new Date(`${current}T00:00:00-05:00`).getTime() + 86_400_000;
      timer = window.setTimeout(refresh, Math.max(1, nextMidnight - now.getTime()));
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return date;
}
