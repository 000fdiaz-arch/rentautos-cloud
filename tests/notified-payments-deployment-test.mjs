import assert from 'node:assert/strict';

const origin = process.env.NOTIFIED_PRODUCTION_URL ?? 'https://rentautos-cloud.vercel.app';
const response = await fetch(new URL('/pagos', origin), { cache: 'no-store' });
assert.equal(response.status, 200);
const html = await response.text();
const entry = html.match(/src="([^"]+\.js)"/)?.[1];
assert.ok(entry, 'Published app entry exists');
const readAsset = async path => {
  const asset = await fetch(new URL(path, origin), { cache: 'no-store' });
  assert.equal(asset.status, 200, path);
  return asset.text();
};
const entryCode = await readAsset(entry);
assert.ok(entryCode.includes('jysswspexennlyvqenvn.supabase.co'), 'Correct database is configured');
let paymentsAsset = entryCode.match(/PaymentsPage-[\w-]+\.js/)?.[0];
if (!paymentsAsset) {
  const shell = entryCode.match(/AppShell-[\w-]+\.js/)?.[0];
  assert.ok(shell, 'App shell exists');
  paymentsAsset = (await readAsset(`/assets/${shell}`)).match(/PaymentsPage-[\w-]+\.js/)?.[0];
}
assert.ok(paymentsAsset, 'Published Payments module exists');
const paymentsCode = await readAsset(`/assets/${paymentsAsset}`);
for (const label of ['Fecha y hora', 'Eliminar seleccionados', 'Eliminar todos los visibles', 'solo los pagos pendientes de confirmar']) {
  assert.ok(paymentsCode.includes(label), `Published notified payment feature missing: ${label}`);
}
assert.ok(entryCode.includes('ReceivablesV21Page'), 'Existing Cuentas por cobrar 2.1 remains available');
console.log(JSON.stringify({ passed: true, origin, entry, paymentsAsset, pendingOnly: true, dates: true, individualAndBulkDeletion: true }));
