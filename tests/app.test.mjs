import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../scripts/local-db.mjs';
import worker, { cents, validIban, validateEvent } from '../src/worker.js';
const TOKEN = 'test-organizer-token';
const sample = { title: 'Community gathering', description: 'A shared meal', date: '2026-12-20', target: '1500.25', reference: 'WINTER-2026', recipient: 'Example NGO', iban: 'AT61 1904 3002 3457 3201', qr: 'data:image/png;base64,aGVsbG8=' };
const call = (env, path, body, token = TOKEN, origin = 'https://gather.test') => worker.fetch(new Request('https://gather.test' + path, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
test('money is exact integer cents; invalid or negative amounts are rejected', () => {
  assert.equal(cents('1500.25'), 150025); assert.equal(cents('0.01'), 1); assert.equal(cents('10.1'), 1010);
  for (const value of ['0', '-5', '1.001', 'Infinity', '1e3', '', 20, null]) assert.throws(() => cents(value));
});
test('Austrian IBAN checksum, dates and upload types are validated', () => {
  assert.equal(validIban(sample.iban), 'AT611904300234573201');
  assert.throws(() => validIban('AT001904300234573201'));
  assert.throws(() => validateEvent({ ...sample, date: '2026-02-30' }));
  assert.throws(() => validateEvent({ ...sample, qr: 'data:image/svg+xml;base64,aGVsbG8=' }));
});
test('end-to-end persistence, protected writes, cross-origin rejection, totals and duplicate detection', async () => {
  const env = { DB: database(), ADMIN_TOKEN: TOKEN };
  try {
    assert.equal((await call(env, '/api/events', sample, 'wrong-key')).status, 401);
    assert.equal((await call(env, '/api/events', sample, TOKEN, 'https://other.test')).status, 403);
    assert.equal((await call(env, '/api/events', { ...sample, target: '-2' })).status, 400);
    const created = await call(env, '/api/events', sample); assert.equal(created.status, 201);
    const { id } = await created.json();
    assert.equal((await call(env, '/api/events', sample)).status, 409);
    const payment = { amount: '125.50', transaction_reference: 'bank-transaction-1' };
    assert.equal((await call(env, `/api/events/${id}/donations`, payment, '')).status, 401);
    assert.equal((await call(env, `/api/events/${id}/donations`, payment)).status, 201);
    assert.equal((await call(env, `/api/events/${id}/donations`, payment)).status, 409);
    assert.equal((await call(env, `/api/events/${id}/donations`, { ...payment, transaction_reference: 'bank-2', amount: '1400.01' })).status, 201);
    const publicView = await (await call(env, '/api/events')).json();
    assert.equal(publicView.events[0].collected_cents, 152551);
    assert.equal(publicView.events[0].donation_count, 2);
    assert.equal(publicView.events[0].target_cents, 150025);
    assert.equal(publicView.bank_connected, false);
    assert.equal(JSON.stringify(publicView).includes('bank-transaction-1'), false);
    assert.equal('qr' in publicView.events[0], false);
    assert.equal((await (await call(env, `/api/events/${id}/qr`)).json()).qr, sample.qr);
    assert.equal((await call(env, '/api/events/00000000-0000-0000-0000-000000000000/donations', payment)).status, 404);
  } finally { env.DB.close(); }
});
test('an unconfigured organizer key cannot authorize writes', async () => {
  assert.equal((await call({}, '/api/session', {}, '')).status, 401);
});
