export type FleetVehicleDocumentKind = "registro" | "revisado" | "seguro" | "panapass";

export function classifyFleetVehicleDocumentContent(value: string): FleetVehicleDocumentKind | null {
  const text = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9\s]/g, " ").replace(/\s+/g, " ");
  const registration = text.match(/REG[1I]STRO\s*UN[1I]C[O0]?\b(.{0,80})/);
  if (registration && !/^\s*(?:DE\s+)?CONTRIBUYENTE/.test(registration[1]) && /PROP[1I]|VEH[1I]/.test(registration[1])) return "registro";
  if (/CERTIFICADO.{0,45}INSPECCION|INSPECCION\s+VEHICULAR|ANO\s+REVISADO/.test(text)) return "revisado";
  if (/PANA\s*PASS\b|PANA\s*PAS\b/.test(text)) return "panapass";
  // Policy schedules can name the coverage first without saying "seguro de".
  // Require the policy heading as well, never just the insurer's name.
  if (/(?:AUTOMOVIL|PLAN\s+AUTO|ACCIDENTES\s+PERSONALES).{0,100}CONDICIONES\s+PARTICULARES\s+DE\s+LA\s+P[OE0]L[1I]ZA\b/.test(text)) return "seguro";
  if (/POLIZA\s+(?:DE\s+)?(?:SEGURO\s+(?:DE\s+)?)?(?:AUTOMOVILES|VEHICULOS)|CONDICIONES\s+PARTICULARES.{0,80}SEGURO/.test(text)) return "seguro";
  if (/\bSEGURO\s+DE\s+(?:AUTOMOVIL(?:ES)?|VEHICULOS)\b/.test(text)) return "seguro";
  if (/SEGURO\s+DE\s+ACCIDENTES\s+PERSONALES/.test(text)) return "seguro";
  return null;
}
