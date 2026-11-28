import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { renderPage } from '../scripts/render-page.mjs';
import { euroCents, validateLocalEvent, eventTotals, applyPayment, validateBackup } from '../src/local-store.js';
const input = { title: 'Zina test event', description: 'Test', date: '2026-12-20', target: '100', options: [10,15,20].map(amount => ({ amount: String(amount), qr: 'data:image/png;base64,aGVsbG8=' })) };
const makeEvent = () => ({ ...validateLocalEvent(input), id: crypto.randomUUID(), donations: [], donor: null, createdAt: new Date().toISOString() });
test('the static app builds with local storage and no token, backend or GitHub publishing code', async () => {
  const html = await renderPage();
  assert.equal(/__(?:STYLES|APP|ZINA_LOGO|LOCAL_STORE)__/.test(html), false);
  assert.equal(html.includes('GitHub access token'), false);
  assert.equal(html.includes('api.github.com'), false);
  assert.equal(html.includes('grassybrass6'), false);
  assert.ok(html.includes('class LaptopStore'));
  assert.ok(html.includes('Next donor'));
  assert.ok(html.includes('Paid'));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1); new Script(scripts[0][1]);
});
test('money uses exact cents and donation amounts must be unique and positive', () => {
  assert.equal(euroCents('10.15'), 1015); assert.equal(euroCents('0.01'), 1);
  for (const amount of ['0','-5','1.005','1e2','Infinity','']) assert.throws(() => euroCents(amount));
  assert.throws(() => validateLocalEvent({ ...input, options: [input.options[0], input.options[0]] }));
  assert.throws(() => validateLocalEvent({ ...input, date: '2026-02-30' }));
});
test('Paid reduces the budget once, survives serialization and allows a separate next donor', () => {
  let event = makeEvent(); const firstId = crypto.randomUUID();
  event.donor = { id: firstId, amount: 1500, paid: false };
  assert.equal(eventTotals(event).remaining, 10000); // Choosing an amount alone has no effect.
  event = applyPayment(event, firstId);
  assert.deepEqual(eventTotals(event), { remaining: 8500, collected: 1500, count: 1 });
  event = JSON.parse(JSON.stringify(event));
  event = applyPayment(event, firstId);
  assert.equal(eventTotals(event).count, 1);
  const secondId = crypto.randomUUID(); event.donor = { id: secondId, amount: 2000, paid: false };
  event = applyPayment(event, secondId);
  assert.deepEqual(eventTotals(event), { remaining: 6500, collected: 3500, count: 2 });
  assert.throws(() => applyPayment(event, firstId));
});
test('overfunding never makes the remaining budget negative', () => {
  let event = makeEvent(); event.target = 1000; event.donor = { id: crypto.randomUUID(), amount: 2000, paid: false };
  event = applyPayment(event, event.donor.id);
  assert.deepEqual(eventTotals(event), { remaining: 0, collected: 2000, count: 1 });
});
test('backup validation preserves QR images, paid donor state and counts and rejects duplicate records', () => {
  let event = makeEvent(); event.donor = { id: crypto.randomUUID(), amount: 1000, paid: false }; event = applyPayment(event, event.donor.id);
  const backup = { format: 'zina-laptop-backup', version: 1, events: [event] };
  const restored = validateBackup(JSON.parse(JSON.stringify(backup)))[0];
  assert.equal(eventTotals(restored).remaining, 9000); assert.equal(restored.donor.paid, true);
  assert.equal(restored.options[0].qr, input.options[0].qr);
  assert.throws(() => validateBackup({ ...backup, events: [event, event] }));
  assert.throws(() => validateBackup({ ...backup, events: [{ ...event, donations: [...event.donations, event.donations[0]] }] }));
});

test('a reused donor identifier cannot add the same payment twice even if its paid flag is reset', () => {
  let event = makeEvent(); event.donor = { id: crypto.randomUUID(), amount: 1500, paid: false };
  event = applyPayment(event, event.donor.id);
  event.donor.paid = false;
  event = applyPayment(event, event.donor.id);
  assert.equal(eventTotals(event).count, 1);
  assert.equal(eventTotals(event).remaining, 8500);
});

test('reset restores the full target while preserving event details and QR images, and can be undone', async () => {
  const { resetEventBalance, undoEventChange } = await import('../src/local-store.js');
  let event = makeEvent(); event.donor = { id: crypto.randomUUID(), amount: 1500, paid: false }; event = applyPayment(event, event.donor.id);
  const paidId = event.donor.id, reset = resetEventBalance(event);
  assert.deepEqual(eventTotals(reset), { collected: 0, remaining: 10000, count: 0 });
  assert.equal(reset.donor, null); assert.deepEqual(reset.options, event.options); assert.equal(reset.title, event.title);
  assert.throws(() => applyPayment(reset, paidId));
  let next = { ...reset, donor: { id: crypto.randomUUID(), amount: 2000, paid: false } }; next = applyPayment(next, next.donor.id);
  const restored = undoEventChange(next);
  assert.deepEqual(eventTotals(restored), { collected: 3500, remaining: 6500, count: 2 });
});
test('delete is recoverable and blocks stale donor payments; undo also preserves an earlier reset recovery', async () => {
  const { resetEventBalance, deleteLocalEvent, undoEventChange } = await import('../src/local-store.js');
  let event = makeEvent(); event.donor = { id: crypto.randomUUID(), amount: 1000, paid: false }; event = applyPayment(event, event.donor.id);
  const reset = resetEventBalance(event), deleted = deleteLocalEvent(reset);
  assert.equal(deleted.deleted, true); assert.throws(() => applyPayment(deleted, crypto.randomUUID()));
  const restored = undoEventChange(deleted);
  assert.equal(restored.deleted, false); assert.equal(restored.lastChange.kind, 'reset');
  assert.equal(eventTotals(undoEventChange(restored)).collected, 1000);
});
