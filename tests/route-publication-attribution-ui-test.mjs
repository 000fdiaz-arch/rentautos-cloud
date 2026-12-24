import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
async function load(contents) {
  const output = await build({stdin: {contents, resolveDir: process.cwd(), loader: 'tsx'},
    bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false,
    packages: 'external', loader: {'.css': 'empty'}, define: {'import.meta.env': '{}'}, logLevel: 'silent'});
  const module = {exports: {}};
  new Function('require', 'module', 'exports', output.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const saved = {clientId: 'client', unitId: 'A87', clientName: 'KATHERINE RANGEL', releaseAmount: 4,
  pendingAmount: 4, overdueBalance: 4, rentAmount: 299, daysLate: 10, lastPaymentDate: null,
  publishedAt: '2026-11-25T15:16:47Z', publishedBy: 'publisher-id',
  publishedByName: 'cobrador1@auth.rentautos.local', publishedRecordedAt: '2026-11-25T15:16:48Z'};
for (const version of ['operationsCloudData', 'operationsCloudDataV2']) {
  const {activeRouteDeltaFromPayload} = await load(`export {activeRouteDeltaFromPayload} from './src/cloud/${version}';`);
  const item = activeRouteDeltaFromPayload({eventType: 'UPDATE', new: {client_id: 'client', data: saved}}).item;
  assert.equal(item.publishedBy, saved.publishedBy);
  assert.equal(item.publishedByName, saved.publishedByName);
  assert.equal(item.publishedRecordedAt, saved.publishedRecordedAt);
  const legacy = activeRouteDeltaFromPayload({eventType: 'INSERT', new: {client_id: 'client', data: {...saved,
    publishedBy: null, publishedByName: null, publishedRecordedAt: null}}}).item;
  assert.equal(legacy.publishedBy, undefined);
  assert.equal(legacy.publishedByName, undefined);
}

const {default: Card} = await load("export {default} from './src/pages/RouteCollectionCard';");
const render = item => renderToStaticMarkup(React.createElement(Card, {item, view: 'work', paidRent: 0,
  balance: 4, travelFundBalance: 0, elapsedNow: Date.parse('2026-11-25T16:00:00Z'),
  zone: '', comment: '', zoneOptions: [], routeOptions: [], bankNotices: []}));
const html = render(saved);
assert.match(html, /Subido a ruta por <strong>cobrador1@auth\.rentautos\.local<\/strong>/);
assert.match(html, /25\/11\/2026, 10:16/);
assert.match(html, /Publicación en ruta de A87/);
assert.doesNotMatch(html, /publisher-id/);
const {publishedBy, publishedByName, publishedRecordedAt, ...legacy} = saved;
assert.match(render(legacy), /Sin usuario registrado/);
assert.doesNotMatch(render(legacy), /cobrador1/);
assert.match(render({...saved, publishedByName: '<script>alert(1)</script>'}), /&lt;script&gt;/);
console.log('PASS: legacy/V2 cloud hydration, publisher and Panama date on card, explicit missing historical user, escaped display name.');
