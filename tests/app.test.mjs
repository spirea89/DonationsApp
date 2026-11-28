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
  assert.equal((await call({ LOCAL_PREVIEW: true }, '/api/session', {}, '')).status, 401);
});

test('organizers publish paired amounts and QR uploads; participants report a chosen amount exactly once', async () => {
  const env = { DB: database(), ADMIN_TOKEN: TOKEN };
  const options = [10, 15, 20].map(amount => ({ amount: String(amount), qr: `data:image/png;base64,${Buffer.from('test image ' + amount).toString('base64')}` }));
  try {
    const created = await call(env, '/api/events', { ...sample, qr: undefined, options });
    assert.equal(created.status, 201); const { id } = await created.json();
    const getEvent = async () => (await (await call(env, '/api/events')).json()).events.find(event => event.id === id);
    assert.deepEqual((await getEvent()).options, [1000, 1500, 2000]);
    for (const option of options) {
      const qr = await (await call(env, `/api/events/${id}/qr?amount=${option.amount}`)).json();
      assert.equal(qr.qr, option.qr); assert.equal(qr.amount_cents, Number(option.amount) * 100);
    }
    // Loading or scanning the image cannot verify a payment and does not reduce the budget.
    assert.equal((await getEvent()).collected_cents, 0);
    const report = { amount: '15', contribution_id: crypto.randomUUID(), sent: true };
    assert.equal((await call(env, `/api/events/${id}/contributions`, { ...report, sent: false }, '')).status, 400);
    assert.equal((await call(env, `/api/events/${id}/contributions`, { ...report, amount: '99' }, '')).status, 400);
    assert.equal((await call(env, `/api/events/${id}/contributions`, report, '', 'https://other.test')).status, 403);
    assert.equal((await call(env, `/api/events/${id}/contributions`, report, '')).status, 201);
    const retry = await call(env, `/api/events/${id}/contributions`, report, '');
    assert.equal(retry.status, 200); assert.equal((await retry.json()).already_recorded, true);
    assert.equal((await call(env, `/api/events/${id}/contributions`, { ...report, amount: '20' }, '')).status, 409);
    await call(env, `/api/events/${id}/contributions`, { ...report, amount: '10', contribution_id: crypto.randomUUID() }, '');
    await call(env, `/api/events/${id}/donations`, { amount: '30', transaction_reference: 'booked-one' });
    await call(env, `/api/events/${id}/donations`, { amount: '40', transaction_reference: 'booked-two' });
    const event = await getEvent();
    assert.equal(event.reported_cents, 2500); assert.equal(event.reported_count, 2);
    assert.equal(event.confirmed_cents, 7000); assert.equal(event.collected_cents, 9500);
    assert.equal(event.donation_count, 4); // Joins must not multiply either total.
    assert.equal(JSON.stringify(event).includes(report.contribution_id), false);
    assert.equal((await call(env, `/api/events/${id}/options`, { options }, '')).status, 401);
    const newOptions = [{ amount: '25', qr: sample.qr }];
    assert.equal((await call(env, `/api/events/${id}/options`, { options: newOptions })).status, 200);
    assert.deepEqual((await getEvent()).options, [2500]);
    assert.equal((await getEvent()).options_revision, 1);
    assert.equal((await getEvent()).collected_cents, 9500);
    // A previously completed confirmation can safely retry after an option is removed.
    assert.equal((await call(env, `/api/events/${id}/contributions`, report, '')).status, 200);
    assert.equal((await call(env, `/api/events/${id}/contributions`, { ...report, contribution_id: crypto.randomUUID() }, '')).status, 400);
    assert.equal((await call(env, `/api/events/${id}/qr?amount=15`)).status, 400);
  } finally { env.DB.close(); }
});

test('invalid preset configurations cannot create partial events', async () => {
  const env = { DB: database(), ADMIN_TOKEN: TOKEN };
  try {
    for (const options of [[], [{ amount: '0', qr: sample.qr }], [{ amount: '10', qr: '' }], [{ amount: '10', qr: sample.qr }, { amount: '10.00', qr: sample.qr }]]) {
      assert.equal((await call(env, '/api/events', { ...sample, qr: undefined, options })).status, 400);
    }
    assert.equal((await (await call(env, '/api/events')).json()).events.length, 0);
  } finally { env.DB.close(); }
});

test('GitHub Pages participant confirmations share totals, validate published amounts and allow only the Pages origin', async () => {
  const eventId = crypto.randomUUID();
  const env = { DB: database(), ADMIN_TOKEN: TOKEN, CATALOG_FETCH: async () => Response.json({ events: [{ id: eventId, options: [1000, 1500, 2000] }] }) };
  const endpoint = `/api/public/events/${eventId}/contributions`;
  const origin = 'https://spirea89.github.io';
  try {
    const preflight = await worker.fetch(new Request('https://gather.test' + endpoint, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }), env);
    assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    const rejected = await worker.fetch(new Request('https://gather.test' + endpoint, { method: 'OPTIONS', headers: { Origin: 'https://other.test' } }), env);
    assert.equal(rejected.status, 403);
    const report = { contribution_id: crypto.randomUUID(), amount: '15', sent: true };
    assert.equal((await call(env, endpoint, { ...report, amount: '99' }, '', origin)).status, 400);
    assert.equal((await call(env, endpoint, { ...report, sent: false }, '', origin)).status, 400);
    assert.equal((await call(env, endpoint, report, '', 'https://other.test')).status, 403);
    const first = await call(env, endpoint, report, '', origin);
    assert.equal(first.status, 201); assert.equal(first.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal((await call(env, endpoint, report, '', origin)).status, 200);
    const totals = await (await call(env, '/api/public/totals', undefined, '', origin)).json();
    assert.equal(totals.totals[0].reported_cents, 1500); assert.equal(totals.totals[0].reported_count, 1);
    assert.equal(JSON.stringify(totals).includes(report.contribution_id), false);
    assert.equal((await call(env, endpoint, { ...report, amount: '20' }, '', origin)).status, 409);
    env.CATALOG_FETCH = async () => { throw new Error('Should not reload the catalog for an idempotent retry'); };
    assert.equal((await call(env, endpoint, report, '', origin)).status, 200);
  } finally { env.DB.close(); }
});


test('the backend sends organizers to GitHub Pages and explains outdated cached logins', async () => {
  const root = await worker.fetch(new Request('https://backend.test/'), {});
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('Location'), 'https://spirea89.github.io/DonationsApp/');
  const id = crypto.randomUUID();
  const eventLink = await worker.fetch(new Request('https://backend.test/event/' + id), {});
  assert.equal(eventLink.headers.get('Location'), 'https://spirea89.github.io/DonationsApp/?event=' + id);
  const obsoleteLogin = await call({}, '/api/session', {});
  assert.equal(obsoleteLogin.status, 409);
  assert.ok((await obsoleteLogin.json()).error.includes('Organizer access has moved'));
  const local = await worker.fetch(new Request('http://localhost/'), { LOCAL_PREVIEW: true });
  assert.equal(local.status, 200);
});
