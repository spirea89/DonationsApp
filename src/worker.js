import HTML from './page.js';

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
class InputError extends Error {}
const invalid = message => { throw new InputError(message); };
function text(value, name, max = 200, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) invalid(`Please enter a valid ${name}.`);
  return value.trim();
}
export function cents(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) invalid('Enter an amount above €0 with at most two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result <= 0) invalid('Amount must be greater than zero.');
  return result;
}
export function validIban(value) {
  const iban = text(value, 'Austrian IBAN', 40).replace(/\s/g, '').toUpperCase();
  if (!/^AT\d{18}$/.test(iban)) invalid('Enter a valid Austrian IBAN (AT and 18 digits).');
  const rearranged = iban.slice(4) + '1029' + iban.slice(2, 4);
  let remainder = 0;
  for (const digit of rearranged) remainder = (remainder * 10 + Number(digit)) % 97;
  if (remainder !== 1) invalid('The IBAN checksum is invalid.');
  return iban;
}
export function validateEvent(body) {
  const date = text(body.date, 'event date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) invalid('Enter a valid event date.');
  const reference = text(body.reference, 'payment reference', 35).toUpperCase();
  if (!/^[A-Z0-9 -]+$/.test(reference)) invalid('Use letters, numbers, spaces or hyphens for the payment reference.');
  const qr = text(body.qr, 'QR image', 1400000);
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(qr)) invalid('Upload a PNG, JPEG or WebP QR image.');
  return { title: text(body.title, 'event name', 100), description: text(body.description ?? '', 'description', 1000, false), date, target_cents: cents(body.target), reference, recipient: text(body.recipient, 'recipient name', 100), iban: validIban(body.iban), qr };
}
async function authorized(request, env) {
  if (!env.ADMIN_TOKEN || !request.headers.get('Authorization')?.startsWith('Bearer ')) return false;
  const received = request.headers.get('Authorization').slice(7);
  // Compare fixed-length hashes instead of short-circuiting secret strings.
  const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(received), digest(env.ADMIN_TOKEN)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}
async function bodyOf(request) {
  const raw = await request.text();
  if (raw.length > 1500000) invalid('The upload is too large. Use an image smaller than 1 MB.');
  try { return JSON.parse(raw); } catch { invalid('Invalid JSON request.'); }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
        if (url.pathname !== '/' && !/^\/event\/[a-f0-9-]+$/.test(url.pathname)) return new Response('Not found', { status: 404 });
        return new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
      }
      if (request.method !== 'GET') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return json({ error: 'Cross-origin request denied.' }, 403);
        if (!await authorized(request, env)) return json({ error: 'An organizer key is required.' }, 401);
      }
      if (url.pathname === '/api/session' && request.method === 'POST') return json({ ok: true });
      if (!env.DB) return json({ error: 'Database is not configured.' }, 503);
      if (url.pathname === '/api/events' && request.method === 'GET') {
        const { results } = await env.DB.prepare(`SELECT e.id, e.title, e.description, e.date, e.target_cents, e.reference, e.recipient, e.iban, e.created_at,
          COALESCE(SUM(d.amount_cents), 0) collected_cents, COUNT(d.id) donation_count, MAX(d.created_at) last_donation_at
          FROM events e LEFT JOIN donations d ON d.event_id = e.id GROUP BY e.id ORDER BY e.date DESC`).all();
        return json({ events: results, bank_connected: false, checked_at: new Date().toISOString() });
      }
      if (url.pathname === '/api/events' && request.method === 'POST') {
        const event = validateEvent(await bodyOf(request));
        const id = crypto.randomUUID();
        await env.DB.prepare('INSERT INTO events (id,title,description,date,target_cents,reference,recipient,iban,qr,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .bind(id, event.title, event.description, event.date, event.target_cents, event.reference, event.recipient, event.iban, event.qr, new Date().toISOString()).run();
        return json({ id }, 201);
      }
      const match = url.pathname.match(/^\/api\/events\/([a-f0-9-]+)\/(qr|donations)$/);
      if (match) {
        const event = await env.DB.prepare('SELECT id,qr FROM events WHERE id = ?').bind(match[1]).first();
        if (!event) return json({ error: 'Event not found.' }, 404);
        if (match[2] === 'qr' && request.method === 'GET') return json({ qr: event.qr });
        if (match[2] === 'donations' && request.method === 'POST') {
          const body = await bodyOf(request);
          const amount = cents(body.amount);
          const reference = text(body.transaction_reference, 'unique bank transaction reference', 120);
          await env.DB.prepare('INSERT INTO donations (id,event_id,amount_cents,transaction_ref,created_at) VALUES (?,?,?,?,?)')
            .bind(crypto.randomUUID(), event.id, amount, reference, new Date().toISOString()).run();
          return json({ ok: true }, 201);
        }
      }
      return json({ error: 'Not found.' }, 404);
    } catch (error) {
      if (error instanceof InputError) return json({ error: error.message }, 400);
      if (/UNIQUE constraint failed/.test(String(error))) return json({ error: 'This payment reference or bank transaction has already been recorded.' }, 409);
      console.error('Request failed', error);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  }
};
