import type { DailyContactShift } from "./receivablesTypes";

export type ContactShiftAccess = Record<DailyContactShift, { locked: boolean; reason: string }>;
export function contactShiftAccess(isAdmin: boolean, remaining: Record<DailyContactShift, number>, ready: boolean): ContactShiftAccess {
  const waiting = "Comprobando los checks de hoy de tu cartera.";
  const morning = remaining.morning > 0 ? `Completa los ${remaining.morning} checks pendientes de Mañana de tu cartera.` : "";
  const afternoon = remaining.afternoon > 0 ? `Completa los ${remaining.afternoon} checks pendientes de Tarde de tu cartera.` : "";
  return {
    morning: { locked: !isAdmin && !ready, reason: !isAdmin && !ready ? waiting : "" },
    afternoon: { locked: !isAdmin && (!ready || !!morning), reason: isAdmin ? "" : !ready ? waiting : morning },
    night: { locked: !isAdmin && (!ready || !!morning || !!afternoon), reason: isAdmin ? "" : !ready ? waiting : morning || afternoon }
  };
}
