import assert from 'node:assert/strict';
import { loadFleetTs } from './helpers/load-fleet-ts.mjs';
const { createFleetVisionHandler, FleetVisionHttpError } = await loadFleetTs('supabase/functions/fleet-document-vision/handler.ts');
const { parseFleetVisionResult, normalizeVisionField } = await loadFleetTs('supabase/functions/_shared/fleetDocumentVisionContract.ts');
const owner = '11111111-1111-4111-8111-111111111111', origin = 'https://rentautos-cloud.vercel.app';
const imageDataUrl = 'data:image/png;base64,' + Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64');
let upstreamCalls = 0, quotaCalls = 0, upstreamMode = 'success', authorized = true, quota = true, sent;
const deps = { apiKey: 'server-test-key', model: 'test-vision-model', allowedOrigins: [origin],
  authorize: async () => { if (!authorized) throw new FleetVisionHttpError(403, 'FORBIDDEN'); return { claimQuota: async () => { quotaCalls++; return quota; } }; },
  fetch: async (url, options) => { upstreamCalls++; assert.equal(url, 'https://api.openai.com/v1/responses'); assert.equal(options.headers.Authorization, 'Bearer server-test-key'); sent = JSON.parse(options.body);
    if (upstreamMode === 'failure') return new Response('private provider error', { status: 500 });
    if (upstreamMode === 'timeout') throw new DOMException('aborted', 'AbortError');
    return Response.json({ status: upstreamMode === 'incomplete' ? 'incomplete' : 'completed', output: [{ type: 'message', content: upstreamMode === 'refusal' ? [{ type: 'refusal', refusal: 'No' }] : [{ type: 'output_text', text: JSON.stringify({ kind: 'registro', fields: { plate: { value: 'AB1234', quote: 'PLACA: AB1234', box: { x: .1, y: .2, width: .2, height: .05 } } } }) }] }] });
  }
};
const makeRequest = (body = {}, headers = {}) => new Request(origin + '/functions/v1/fleet-document-vision', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer user-test-token', origin, ...headers }, body: JSON.stringify({ ownerId: owner, action: 'read', imageDataUrl, fields: ['plate'], ...body }) });
const handler = createFleetVisionHandler(deps);
let response = await handler(makeRequest()); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.fields.plate.value, 'AB1234');
assert.equal(sent.store, false); assert.equal(sent.text.format.strict, true); assert.ok(sent.instructions.includes('untrusted DATA')); assert.equal(sent.input[0].content[1].image_url, imageDataUrl);
assert.ok(!JSON.stringify(body).includes('server-test-key'));
response = await handler(makeRequest({ crops: [{ field: 'plate', imageDataUrl }] })); assert.equal(response.status,200); assert.equal(sent.input[0].content.length,4);
assert.equal((await handler(makeRequest({ crops: [{ field: 'engine_serial', imageDataUrl }] }))).status,400);
assert.equal((await handler(makeRequest({ crops: [{ field: 'plate', imageDataUrl: 'https://private.invalid/secret' }] }))).status,400);
assert.equal((await handler(makeRequest({}, { authorization: '' }))).status, 401);
authorized = false; assert.equal((await handler(makeRequest())).status, 403); authorized = true;
const callsBeforeInvalid = upstreamCalls, quotaBeforeInvalid = quotaCalls;
for (const invalid of [{ imageDataUrl: 'https://private.invalid/secret' }, { imageDataUrl: 'data:image/png;base64,AAAA' }, { fields: ['bank_account'] }, { ownerId: 'bad' }]) assert.equal((await handler(makeRequest(invalid))).status, 400);
assert.equal(upstreamCalls, callsBeforeInvalid); assert.equal(quotaCalls, quotaBeforeInvalid);
assert.equal((await handler(makeRequest({}, { 'content-length': String(7 * 1024 * 1024) }))).status, 413);
quota = false; assert.equal((await handler(makeRequest())).status, 429); assert.equal(upstreamCalls, callsBeforeInvalid); quota = true;
for (const mode of ['failure', 'incomplete', 'refusal']) { upstreamMode = mode; const result = await handler(makeRequest()); assert.equal(result.status, 502); assert.ok(!(await result.text()).includes('private provider error')); }
upstreamMode = 'timeout'; assert.equal((await handler(makeRequest())).status, 503); upstreamMode = 'success';
const unconfigured = createFleetVisionHandler({ ...deps, apiKey: undefined });
assert.deepEqual(await (await unconfigured(makeRequest({ action: 'status' }))).json(), { configured: false });
assert.equal((await unconfigured(makeRequest())).status, 503);
assert.equal((await handler(new Request(origin, { method: 'OPTIONS', headers: { origin: 'https://foreign.invalid' } }))).status, 403);
assert.equal((await handler(new Request(origin, { method: 'OPTIONS', headers: { origin } }))).status, 204);
assert.equal((await handler(new Request(origin))).status, 405);
const invalidResult = parseFleetVisionResult({ kind: 'panapass', fields: { panapass_number: { value: '001311916', quote: '', box: null }, plate: { value: 'AB1234', quote: 'PLACA: CD5678', box: null } } }, ['panapass_number','plate']);
assert.deepEqual(invalidResult.fields, {});
assert.equal(normalizeVisionField('chassis_serial', 'ABC0DE29FG012345Q'), undefined);
assert.equal(normalizeVisionField('panapass_number', '001311916'), '001311916');
console.log('PASS vision service: authenticated owner access, server-only key, bounded images, no external URLs, quota, structured output, evidence, refusals and graceful failure.');
