import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ControlUnitsPage from "../../src/pages/ControlUnitsPage";
import type { ControlUnitRow } from "../../src/cloudData";
import "../../src/styles.css";

const owner = "11111111-1111-4111-8111-111111111111";
const base = { user_id: owner, company: "Rentautos Panamá", brand_model: "KIA PICANTO", engine_serial: "G4LAMH20260001", chassis_serial: "KNAB2512AMT234567", plate: "AB1234", cupo: null, observation: null, is_exception: false, exception_note: null, client_id: null, client_name: null, client_cedula: null, operational_status: "libre", financial_balance: 0, financial_status: "sin_cliente", last_payment_date: null, model_year: 2024, color: "PLATEADO", transmission_type: "Automático", key_coded: true, panapass_number: "0123456789", catalog_contract_months: 36, catalog_daily_rate: 34, catalog_weekly_rate: 198, catalog_biweekly_rate: 390, catalog_daily_management_fee: 100, catalog_weekly_management_fee: 100, catalog_biweekly_management_fee: 100, catalog_photo_url: "/catalog-demo/kia-picanto-original.png" };
const samples: ControlUnitRow[] = [
  { ...base, fleet_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", unit_id: "A01" },
  { ...base, fleet_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", unit_id: "A02", brand_model: "HYUNDAI GRAND I10", plate: "BD2345", company: "Inversiones y Arrendamientos de Vehículos de Panamá", catalog_photo_url: null, model_year: 2023 },
  { ...base, fleet_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", unit_id: "B01", operational_status: "taller", plate: "CX3456" }
];
function Fixture() {
  const [rows, setRows] = useState(() => location.search.includes("incomplete")
    ? samples.map((row, index) => index === 0 ? { ...row, model_year: null, engine_serial: null, chassis_serial: null, transmission_type: null, panapass_number: null } : row)
    : samples);
  const fleetData = { rows, setRows, retiredRows: [], loading: false, loadError: "", retiredLoading: false, retiredLoadError: "", reloadRows: async () => rows, reloadRetiredRows: async () => [], reloadAllRows: async () => {} };
  const bankRules = [
    { id: "fixture-rule", accountNumber: "123456789", accountName: "Rentautos Panamá", groupCode: "A", active: true, createdAt: "2026-01-01", updatedAt: "2026-01-01" },
    { id: "fixture-rule-e", accountNumber: "987654321", accountName: "ECONOMICARS", groupCode: "E", active: true, createdAt: "2026-01-01", updatedAt: "2026-01-01" }
  ];
  return <main style={{ maxWidth: 1280, margin: "24px auto", padding: "0 20px" }}><ControlUnitsPage dataOwnerUserId={owner} fleetData={fleetData} bankRules={bankRules} readOnly={location.search.includes("readonly")} /></main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
