import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = name => fs.readFileSync(`supabase/${name}`, 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const otherOwner = '22222222-2222-4222-8222-222222222222';
const db = new PGlite();
let checks = 0;
try {
  await db.exec(`
    create role authenticated;
    create table clients_cloud(user_id uuid, id text, data jsonb, updated_at timestamptz default now(), primary key(user_id,id));
    create table fleet_units_cloud(fleet_id uuid default gen_random_uuid() primary key, user_id uuid, unit_id text,
      operational_status text, retired_at timestamptz, updated_at timestamptz default now());
  `);
  const bridge = read('27-fleet-units-realtime-sync.sql');
  await db.exec(bridge.slice(bridge.indexOf('create or replace function')));
  await db.exec(read('44-fleet-unit-client-change-status-sync.sql'));
  await db.exec(read('89-provisional-rental-fleet-integrity.sql'));
  const migration = read('159-client-unit-change-release.sql');
  assert.equal(migration, read('migrations/20261224000300_client_unit_change_release.sql'));
  await db.exec(migration);
  await db.exec(migration); // Safe to apply again.

  const addClient = (id, unit, status, extra = {}, user = owner) => db.query(
    'insert into clients_cloud(user_id,id,data) values($1,$2,$3)',
    [user, id, { id, unitId: unit, status, ...extra }]
  );
  const updateClient = (changes, id = 'moving') => db.query(
    'update clients_cloud set data=data||$1 where user_id=$2 and id=$3', [changes, owner, id]
  );
  const state = async (unit, user = owner) => (await db.query(
    'select operational_status from fleet_units_cloud where user_id=$1 and upper(trim(unit_id))=$2 and retired_at is null', [user, unit]
  )).rows[0].operational_status;
  const setup = async (status = 'taller') => {
    await db.exec('truncate clients_cloud, fleet_units_cloud');
    await db.query(`insert into fleet_units_cloud(user_id,unit_id,operational_status) values
      ($1,'C81',$2),($1,'D93','libre'),($1,'E01','activo'),($3,'C81','custodia')`, [owner, status, otherOwner]);
    await addClient('moving', 'C81', status);
  };

  for (const status of ['activo', 'taller', 'chapisteria', 'custodia']) {
    await setup(status);
    await updateClient({ unitId: ' d93 ' });
    assert.equal(await state('C81'), 'libre', `${status}: la unidad anterior debe liberarse`);
    assert.equal(await state('D93'), status, 'La unidad nueva conserva la sincronizacion existente');
    assert.equal(await state('C81', otherOwner), 'custodia', 'No afecta otros propietarios');
    checks++;
  }

  await setup();
  await updateClient({ name: 'Solo edicion', unitId: ' c81 ' });
  assert.equal(await state('C81'), 'taller', 'Una edicion sin reasignar conserva Taller');
  checks++;

  await setup();
  await addClient('remaining', ' c81 ', 'custodia');
  await updateClient({ unitId: 'D93' });
  assert.equal(await state('C81'), 'custodia', 'Con otro cliente vigente no queda libre');
  checks++;

  await setup();
  await addClient('history', 'C81', 'archivado');
  await updateClient({ unitId: 'D93' });
  assert.equal(await state('C81'), 'libre', 'Los clientes archivados no bloquean la liberacion');
  checks++;

  await setup();
  await addClient('temporary', 'E01', 'activo', { activeProvisionalRental: {unitId:'C81'} });
  await updateClient({ unitId: 'D93' });
  assert.equal(await state('C81'), 'provisional_rental', 'Conserva un alquiler provisional vigente');
  checks++;

  await setup();
  await db.query("insert into fleet_units_cloud(user_id,unit_id,operational_status,retired_at) values($1,'C81','archivado',now()),($1,'D93','archivado',now())", [owner]);
  await updateClient({ unitId: 'D93' });
  assert.equal(await state('C81'), 'libre');
  const retired = (await db.query('select operational_status from fleet_units_cloud where retired_at is not null')).rows;
  assert.ok(retired.every(row => row.operational_status === 'archivado'), 'No modifica las fichas dadas de baja');
  checks++;

  await setup();
  await updateClient({ status: 'archivado' });
  assert.equal(await state('C81'), 'taller', 'Archivar sin cambiar de unidad mantiene el comportamiento previo');
  checks++;

  await setup();
  await db.query("delete from clients_cloud where user_id=$1 and id='moving'", [owner]);
  assert.equal(await state('C81'), 'taller', 'Eliminar sin reasignar mantiene el comportamiento previo');
  checks++;

  await setup();
  await db.exec('begin');
  await updateClient({ unitId: 'D93' });
  assert.equal(await state('C81'), 'libre', 'La liberacion ocurre en la misma transaccion');
  await db.exec('rollback');
  assert.equal(await state('C81'), 'taller', 'Un guardado revertido no libera el auto');
  assert.equal(await state('D93'), 'libre');
  checks++;

  console.log(`OK: ${checks} escenarios SQL de cambio de unidad, asignaciones vigentes, aislamiento y rollback.`);
} finally {
  await db.close();
}
