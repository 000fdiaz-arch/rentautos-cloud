import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
function bundle(file) {
  const result = buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
}
const { DEFAULT_FORM, UNIT_GROUP_MAX } = bundle('src/pages/controlUnits/controlUnitsRules.ts');
const { getPendingFleetFields } = bundle('src/pages/controlUnits/fleetPendingFields.ts');
const { FleetVehicleFields } = bundle('src/pages/controlUnits/FleetVehicleFields.tsx');
const fields = renderToStaticMarkup(createElement(FleetVehicleFields, {
  form: { ...DEFAULT_FORM, unit_id: 'A101' }, editTarget: null, groups: ['A'],
  onFormChange() {}, onUnitIdChange() {}
}));
assert.match(fields, /type="number" min="1" max="999"/);
const { detectFleetUnitFromFileNames } = bundle('src/pages/controlUnits/fleetVehicleFileNames.ts');
assert.equal(detectFleetUnitFromFileNames(['A101 CU2663 REGISTRO.pdf'], UNIT_GROUP_MAX).unitId, 'A101');
assert.equal(detectFleetUnitFromFileNames(['E999 EA1234 REGISTRO.pdf'], UNIT_GROUP_MAX).unitId, 'E999');
assert.deepEqual(detectFleetUnitFromFileNames(['A101 REGISTRO.pdf', 'A102 REVISADO.pdf'], UNIT_GROUP_MAX).conflictingUnitIds.sort(), ['A101', 'A102']);
assert.equal(UNIT_GROUP_MAX, 999);
for (const code of ['A01', 'A100', 'A101', 'A103', 'D102', 'E999']) {
  assert.equal(getPendingFleetFields({ ...DEFAULT_FORM, unit_id: code }, true).includes('unit_id'), false, code);
}
for (const code of ['A0', 'A000', 'A1000', 'AA101', '101', '']) {
  assert.equal(getPendingFleetFields({ ...DEFAULT_FORM, unit_id: code }, true).includes('unit_id'), true, code);
}

const migration = fs.readFileSync('supabase/migrations/20270101000100_fleet_unit_range_999.sql', 'utf8');
assert.equal(migration, fs.readFileSync('supabase/168-fleet-unit-range-999.sql', 'utf8'));
const db = new PGlite();
try {
  await db.exec(`
    create table public.fleet_units_cloud(unit_id text constraint fleet_units_cloud_unit_id_format_chk check(unit_id ~ '^[A-Z](0?[1-9]|[1-9][0-9]|100)$'));
    create function public.range_fixture(code text) returns text language plpgsql as $$
    declare v_number integer;
    begin
      if current_setting('test.can_edit', true) is distinct from 'yes' then raise exception 'No autorizado'; end if;
      if code !~ '^[A-Z][0-9]{1,3}$' then raise exception 'Formato'; end if;
      v_number := substring(code from 2)::integer;
      if v_number < 1 or v_number > 100 then raise exception 'Unidad fuera de rango'; end if;
      insert into public.fleet_units_cloud values(code);
      return code;
    end; $$;
  `);
  // Fixtures exercise the migration against all three existing signatures.
  const fixture = (await db.query("select pg_get_functiondef('public.range_fixture(text)'::regprocedure) as definition")).rows[0].definition;
  for (const [signature, argument] of [
    ['save_fleet_unit(p_owner_user_id uuid,p_unit jsonb)', "p_unit->>'unit_id'"],
    ['rename_fleet_unit(p_owner_user_id uuid,p_fleet_id uuid,p_next_unit_id text,p_reason text,p_note text)', 'p_next_unit_id'],
    ['restore_fleet_unit(p_owner_user_id uuid,p_fleet_id uuid,p_unit_id text,p_reason text)', 'p_unit_id']
  ]) {
    await db.exec(fixture.replace(/range_fixture\(code text\)/, signature).replaceAll('code !~', `(${argument}) !~`).replaceAll('substring(code ', `substring((${argument}) `).replaceAll('values(code)', `values(${argument})`).replaceAll('return code;', `return ${argument};`));
  }
  await db.exec(migration);
  await db.exec(migration); // Re-running must preserve the expanded range.
  await db.exec("set test.can_edit = 'yes'");
  const owner = '11111111-1111-4111-8111-111111111111';
  const call = (fn, code) => fn === 'save_fleet_unit'
    ? db.query('select public.save_fleet_unit($1,$2::jsonb)', [owner, JSON.stringify({ unit_id: code })])
    : fn === 'rename_fleet_unit'
      ? db.query('select public.rename_fleet_unit($1,$1,$2,$3,null)', [owner, code, 'test'])
      : db.query('select public.restore_fleet_unit($1,$1,$2,$3)', [owner, code, 'test']);
  for (const fn of ['save_fleet_unit', 'rename_fleet_unit', 'restore_fleet_unit']) {
    for (const code of ['A100', 'A101', 'D103', 'E999']) await call(fn, code);
    for (const code of ['A000', 'A1000', 'AA101']) await assert.rejects(call(fn, code));
    await db.exec("set test.can_edit = 'no'");
    await assert.rejects(call(fn, 'A102'), /No autorizado/);
    await db.exec("set test.can_edit = 'yes'");
  }
  for (const code of ['A1', 'A01', 'A101', 'T999']) await db.query('insert into public.fleet_units_cloud values($1)', [code]);
  for (const code of ['A0', 'A001', 'A1000', 'AA101']) await assert.rejects(db.query('insert into public.fleet_units_cloud values($1)', [code]));
  console.log('PASS fleet range: frontend completion, 100/101/999 boundaries, SQL constraint, save/rename/restore, access guards and idempotent migration.');
} finally { await db.close(); }
