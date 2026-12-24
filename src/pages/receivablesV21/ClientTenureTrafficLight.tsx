import type { ClientTenureProfile } from "./receivablesPriority";

const PROFILE_LABELS = {
  new: { color: "red", label: "Nuevo" },
  middle: { color: "amber", label: "Medio nuevo" },
  old: { color: "green", label: "Viejo" }
} as const;

export function ClientTenureTrafficLight({ profile, hasClient }: { profile?: ClientTenureProfile; hasClient: boolean }) {
  const signal = hasClient && profile ? PROFILE_LABELS[profile.level] : undefined;
  const label = signal?.label ?? (hasClient ? "Sin confirmar" : "Sin cliente");
  const age = hasClient && profile ? profile.ageLabel : "Antigüedad no disponible";
  return (
    <div className={`ar-client-tenure-signal ar-client-tenure-signal--${signal?.color ?? "neutral"}`} role="status" aria-label={`Tipo de cliente por antigüedad: ${label}. ${age}.`} aria-live="polite" aria-atomic="true" title="Antigüedad por cuotas generadas del plan. Rojo: nuevo, hasta 3 meses inclusive. Amarillo: medio nuevo, más de 3 y hasta 6 meses inclusive. Verde: viejo, más de 6 meses. No indica si está al día o tiene deuda.">
      <span className="ar-client-tenure-caption">Tipo de cliente</span>
      <span className="ar-client-tenure-lights" aria-hidden="true">
        {(["red", "amber", "green"] as const).map(color => <i key={color} className={`ar-client-tenure-light ar-client-tenure-light--${color} ${signal?.color === color ? "is-on" : ""}`} />)}
      </span>
      <strong className="ar-client-tenure-label">{label}</strong>
      <small className="ar-client-tenure-age">{age}</small>
    </div>
  );
}
