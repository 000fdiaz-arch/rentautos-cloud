const fs = require("node:fs");
const path = require("node:path");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const source = fs.readFileSync(path.resolve(__dirname, "..", "src", "pages", "RouteSearchPage.tsx"), "utf8");
const rules = fs.readFileSync(path.resolve(__dirname, "..", "src", "routeReviewRules.ts"), "utf8");

assert(source.includes('useState<RouteWorkflowView>("work")'), "La revision de pagos debe conservar su flujo propio.");
assert(rules.includes("payment.dateApplied > dateKey"), "El filtro debe incluir pagos de días anteriores y excluir los futuros.");
assert(rules.includes("payment.clientId === item.clientId"), "La suma de la publicación debe pertenecer al cliente de la ruta.");
assert(rules.includes("sum + Math.max(0, payment.appliedToRent)"), "El filtro debe sumar solamente lo aplicado a renta.");
assert(rules.includes("report.bank_confirmed_visually_at") && rules.includes("report.confirmed_bank_amount"), "La decisión debe sumar la confirmación visual sin crear un pago.");
assert(rules.includes("report.bank_settled_payment_id"), "La confirmación visual conciliada no debe duplicar el recibo bancario real.");
assert(rules.includes("confirmedRentAmount <= 0 || confirmedRentAmount >= item.releaseAmount"), "Solo deben revisarse montos mayores a cero y menores al minimo para liberar.");
assert(rules.includes("routeRentAmountSincePublication(payments, item, dateKey, index) >= item.releaseAmount"), "La salida debe comparar el minimo con la suma de la publicación aplicada a renta.");
assert(!rules.includes("sum + payment.amountReceived"), "El total recibido no debe contar como renta.");
assert(source.includes('getActiveRouteReviewItems(items, payments, businessDateKey, reports, routeReviewIndex)'), "Los parciales deben usar toda la ruta, no solo Trabajo.");
assert(source.includes("'Pagos por revisar', workflowCounts.review"), "La pestaña combinada debe contar todos los pagos pendientes de revisión.");
assert(source.includes('reviewKind: "partial"') && source.includes('reviewKind: "notified"'), "La lista combinada debe conservar el tipo de revisión de cada tarjeta.");
assert(rules.includes("item.partialDecisionRentAmount"), "Una decision ya tomada debe sacar la unidad del conteo de revision.");
assert(source.includes('aria-label="Estado de las unidades"'), "Las pestañas deben ser accesibles.");

console.log("OK ruta: el filtro suma lo aplicado a renta en los pagos desde la publicación.");
