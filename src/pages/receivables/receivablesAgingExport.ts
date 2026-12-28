import { getBusinessDateKey } from "../../billing";
import { PLAN_LABEL } from "../../receivables";
import {
  AGING_NEXT_PAYMENT_OPTIONS, AGING_PAYMENT_OPTIONS, AGING_TENURE_OPTIONS,
  type AgingEntry, type AgingFilters, type AgingSort, type AgingSortField
} from "./receivablesAging";

type Options = {
  /** Already filtered and flattened in the same order as the visible tables. */
  entries: AgingEntry[];
  checkedIds: ReadonlySet<string>;
  filters: AgingFilters;
  sort: AgingSort;
  grouped: boolean;
  includeRoute: boolean;
  missingPaymentLabel: string;
  now: Date;
  scope?: string;
};

const SORT_LABEL: Record<AgingSortField, string> = {
  checked: "Check", unit: "Unidad", client: "Cliente", plan: "Tipo de plan",
  tenure: "Antigüedad", lastPayment: "Último abono", paymentDays: "Días sin abonar",
  nextPaymentDays: "Días para próximo pago",
  route: "Estado de ruta", rent: "Saldo de renta", charges: "Cargos", balance: "Saldo de renta"
};

function describeFilters(filters: AgingFilters): string {
  return [
    filters.search.trim() ? `Unidad o cliente: ${filters.search.trim()}` : "",
    filters.payment !== "all" ? `Días sin abonar: ${AGING_PAYMENT_OPTIONS.find(option => option.value === filters.payment)?.label}` : "",
    filters.nextPayment !== "all" ? `Próximo pago: ${AGING_NEXT_PAYMENT_OPTIONS.find(option => option.value === filters.nextPayment)?.label}` : "",
    filters.tenure !== "all" ? `Antigüedad: ${AGING_TENURE_OPTIONS.find(option => option.value === filters.tenure)?.label}` : "",
    filters.plan !== "all" ? `Plan: ${PLAN_LABEL[filters.plan]}` : "",
    filters.minBalance !== "" ? `Renta mínima: $${filters.minBalance}` : "",
    filters.maxBalance !== "" ? `Renta máxima: $${filters.maxBalance}` : "",
    filters.activeOnly ? "Solo activos" : "Todos los estados operativos",
    filters.route === "in_route" ? "En ruta" : filters.route === "outside_route" ? "Fuera de ruta" : ""
  ].filter(Boolean).join(" · ");
}

export async function createRentAgingExcel(options: Options) {
  const { entries, checkedIds, filters, sort, grouped, includeRoute, missingPaymentLabel, now, scope } = options;
  if (entries.length === 0) throw new Error("No hay clientes para descargar.");
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  workbook.creator = "Rentautos";
  workbook.calcProperties.fullCalcOnLoad = true;
  const sheet = workbook.addWorksheet("Saldos de renta", {
    views: [{ state: "frozen", ySplit: 7 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  });
  const headers = ["Check", "Unidad", "Cliente", "Tipo de plan", "Antigüedad (días)", "Último abono", "Días sin abonar", "Próximo pago", "Días para próximo pago",
    ...(includeRoute ? ["Estado de ruta"] : []), "Saldo de renta"];
  const widths = [10, 14, 36, 18, 22, 26, 26, 22, 26, ...(includeRoute ? [20] : []), 22];
  sheet.columns = widths.map(width => ({ width }));
  const lastColumn = headers.length;
  const dateKey = getBusinessDateKey(now);
  sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = "Cuentas por cobrar 2.0 · Saldos de renta";
  sheet.getCell(1, 1).font = { size: 17, bold: true, color: { argb: "FF153D65" } };
  sheet.getRow(1).height = 30;
  for (const [rowNumber, text] of [
    [2, `Al ${dateKey.split("-").reverse().join("/")}${scope ? ` · ${scope}` : ""}`],
    [3, `Filtros: ${describeFilters(filters)}`],
    [4, `Orden: ${SORT_LABEL[sort.field]}, ${sort.direction === "desc" ? "mayor a menor" : "menor a mayor"} · ${grouped ? "Agrupado por antigüedad" : "Lista completa"}`]
  ] as const) {
    sheet.mergeCells(rowNumber, 1, rowNumber, lastColumn);
    sheet.getCell(rowNumber, 1).value = text;
    sheet.getCell(rowNumber, 1).alignment = { wrapText: true, vertical: "middle" };
    sheet.getRow(rowNumber).height = rowNumber === 3 ? 36 : 24;
  }
  sheet.mergeCells(5, 1, 5, lastColumn - 2);
  sheet.getCell(5, 1).value = `Clientes: ${entries.length}`;
  sheet.getCell(5, lastColumn - 1).value = "Total renta";
  sheet.getCell(5, lastColumn).value = {
    formula: `SUM(${sheet.getColumn(lastColumn).letter}8:${sheet.getColumn(lastColumn).letter}${7 + entries.length})`,
    result: entries.reduce((sum, entry) => sum + entry.rentCents, 0) / 100
  };
  const currencyFormat = '"$"#,##0.00';
  sheet.getCell(5, lastColumn).numFmt = currencyFormat;
  sheet.getRow(5).font = { bold: true, color: { argb: "FF153D65" } };
  sheet.getRow(5).height = 26;
  sheet.getRow(7).values = headers;
  sheet.getRow(7).height = 26;
  sheet.getRow(7).eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF153D65" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  for (const entry of entries) {
    const paymentDate = entry.row.lastPaymentDate;
    const row = sheet.addRow([
      checkedIds.has(entry.row.id) ? "Sí" : "No",
      entry.row.unitId,
      entry.row.name,
      PLAN_LABEL[entry.row.plan],
      entry.tenureDays ?? "Sin datos",
      paymentDate ? new Date(`${paymentDate}T00:00:00Z`) : missingPaymentLabel,
      entry.paymentDays ?? missingPaymentLabel,
      entry.nextPaymentDate ? new Date(`${entry.nextPaymentDate}T00:00:00Z`) : "Sin fecha",
      entry.nextPaymentDays ?? "Sin fecha",
      ...(includeRoute ? [entry.inRoute === null ? "Sin confirmar" : entry.inRoute ? "En ruta" : "Fuera de ruta"] : []),
      entry.rentCents / 100
    ]);
    row.height = 30;
    row.alignment = { vertical: "middle", wrapText: true };
    row.getCell(5).numFmt = "0";
    row.getCell(6).numFmt = "dd/mm/yyyy";
    row.getCell(7).numFmt = "0";
    row.getCell(8).numFmt = "dd/mm/yyyy";
    row.getCell(9).numFmt = "0";
    row.getCell(lastColumn).numFmt = currencyFormat;
    row.getCell(lastColumn).font = { bold: true };
    row.eachCell(cell => {
      cell.border = { bottom: { style: "hair", color: { argb: "FFDBE4ED" } } };
      if (checkedIds.has(entry.row.id)) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0FDFA" } };
    });
  }
  sheet.autoFilter = { from: { row: 7, column: 1 }, to: { row: 7 + entries.length, column: lastColumn } };
  sheet.pageSetup.printTitlesRow = "1:7";
  sheet.pageSetup.printArea = `A1:${sheet.getColumn(lastColumn).letter}${7 + entries.length}`;
  return { bytes: await workbook.xlsx.writeBuffer(), fileName: `rentautos-cxc2-renta-${dateKey}.xlsx` };
}

export async function downloadRentAgingExcel(options: Options): Promise<void> {
  const { bytes, fileName } = await createRentAgingExcel(options);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
