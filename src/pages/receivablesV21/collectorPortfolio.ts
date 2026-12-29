export type CollectorPortfolio = string;
export type PortfolioScope = string;
export type Collector = { id: string; name: string; groups: string[]; userId: string | null; emails: string[] };
export type CollectorPortfolios = { version: 1; collectors: Collector[] };
export const DEFAULT_COLLECTOR_PORTFOLIOS: CollectorPortfolios = { version: 1, collectors: [
  { id: "ambar", name: "Ambar", groups: ["A", "C"], userId: "c7aa8241-3de1-44e0-a2f7-533e672d3f19", emails: ["ambary@auth.rentautos.local", "ambary@auth.rentautos.app"] },
  { id: "jose", name: "José", groups: ["B", "D"], userId: "200b40bb-c823-4267-b9f0-9f603b27539e", emails: ["jose@auth.rentautos.local", "jose@auth.rentautos.app"] },
  { id: "collector-et", name: "Nuevo cobrador", groups: ["E", "T"], userId: null, emails: [] }
] };

export function validateCollectorPortfolios(value: unknown): CollectorPortfolios {
  if (!value || typeof value !== "object" || (value as CollectorPortfolios).version !== 1 || !Array.isArray((value as CollectorPortfolios).collectors)) throw new Error("La configuración de carteras no es válida.");
  const rows = (value as CollectorPortfolios).collectors;
  if (!rows.length || rows.length > 26) throw new Error("Debe existir al menos un cobrador y un máximo de 26.");
  const ids = new Set<string>(), users = new Set<string>(), groups = new Set<string>();
  const collectors = rows.map(row => {
    if (!row || typeof row.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(row.id) || row.id === "all" || ids.has(row.id)) throw new Error("Hay cobradores duplicados o inválidos.");
    ids.add(row.id);
    if (typeof row.name !== "string" || !row.name.trim() || row.name.trim().length > 60) throw new Error("Cada cobrador necesita un nombre de hasta 60 caracteres.");
    const userId = row.userId === null ? null : typeof row.userId === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.userId) ? row.userId.toLowerCase() : "";
    if (userId === "" || (userId && users.has(userId))) throw new Error("Un usuario solo puede estar vinculado a un cobrador.");
    if (userId) users.add(userId);
    if (!Array.isArray(row.groups)) throw new Error("Las letras del cobrador no son válidas.");
    for (const group of row.groups) {
      if (typeof group !== "string" || !/^[A-Z]$/.test(group) || groups.has(group)) throw new Error("Cada letra debe pertenecer a un solo cobrador.");
      groups.add(group);
    }
    return { id: row.id, name: row.name.trim(), userId, groups: [...row.groups].sort(), emails: Array.isArray(row.emails) ? [...new Set(row.emails.filter(email => typeof email === "string").map(email => email.trim().toLowerCase()))] : [] };
  });
  return { version: 1, collectors };
}

export function portfolioForUser(userId?: string, email?: string, config = DEFAULT_COLLECTOR_PORTFOLIOS): CollectorPortfolio | null {
  if (userId) return config.collectors.find(collector => collector.userId === userId)?.id ?? null;
  const normalized = email?.trim().toLowerCase();
  return config.collectors.find(collector => collector.userId && collector.emails.includes(normalized ?? ""))?.id ?? null;
}

export function unitInPortfolio(unitId: string | undefined, portfolio: PortfolioScope, config = DEFAULT_COLLECTOR_PORTFOLIOS): boolean {
  if ((unitId ?? "").trim().toUpperCase() === "T14") return false;
  if (portfolio === "all") return true;
  return config.collectors.find(collector => collector.id === portfolio)?.groups.includes((unitId ?? "").trim().charAt(0).toUpperCase()) ?? false;
}

export function portfolioLabel(scope: PortfolioScope, config = DEFAULT_COLLECTOR_PORTFOLIOS): string {
  if (scope === "all") return "Todas las carteras";
  const collector = config.collectors.find(row => row.id === scope);
  return collector ? `${collector.name} · ${collector.groups.join(", ") || "Sin letras"}` : "Sin cartera";
}
