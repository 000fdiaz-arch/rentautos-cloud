import { validateCollectorPortfolios, type CollectorPortfolios } from "./collectorPortfolio";

const FORMAT = "rentautos.cxc-v21.carteras";
export function exportPortfolioDraft(config: CollectorPortfolios, owner: string | null): string {
  return JSON.stringify({ format: FORMAT, version: 1, owner, config: validateCollectorPortfolios(config) }, null, 2);
}
export function importPortfolioDraft(raw: string, owner: string | null): CollectorPortfolios {
  if (raw.length > 256_000) throw new Error("El archivo de carteras es demasiado grande.");
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error("El archivo no contiene una distribución válida."); }
  if (!value || value.format !== FORMAT || value.version !== 1) throw new Error("El archivo no es una distribución de Cuentas por cobrar 2.1.");
  if (value.owner !== owner) throw new Error("La distribución pertenece a otra cuenta. Se conservó el borrador actual.");
  return validateCollectorPortfolios(value.config);
}
