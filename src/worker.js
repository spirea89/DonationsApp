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
  const options = validateOptions(body.options, false);
  const qr = body.qr ? validateQr(body.qr) : '';
  if (!options.length && !qr) invalid('Publish at least one amount with a matching QR image.');
  return { title: text(body.title, 'event name', 100), description: text(body.description ?? '', 'description', 1000, false), date, target_cents: cents(body.target), reference, recipient: text(body.recipient, 'recipient name', 100), iban: validIban(body.iban), qr, options };
}
function validateQr(value) {
  const qr = text(value, 'QR image', 1400000);
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(qr)) invalid('Upload a PNG, JPEG or WebP QR image.');
  return qr;
}
export function validateOptions(value, required = true) {
  if (value === undefined && !required) return [];
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) invalid('Publish between one and six donation amounts.');
  const options = value.map(option => ({ amount_cents: cents(option?.amount), qr: validateQr(option?.qr) }));
  if (new Set(options.map(option => option.amount_cents)).size !== options.length) invalid('Each donation amount must be unique.');
  return options.sort((a, b) => a.amount_cents - b.amount_cents);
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
  if (raw.length > 8500000) invalid('The uploads are too large. Use QR images smaller than 1 MB each, up to six options.');
  let value;
  try { value = JSON.parse(raw); } catch { invalid('Invalid JSON request.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid JSON request.');
  return value;
}
const application = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
        if (url.pathname !== '/' && !/^\/event\/[a-f0-9-]+$/.test(url.pathname)) return new Response('Not found', { status: 404 });
        if (!env.LOCAL_PREVIEW) {
          const destination = new URL('https://spirea89.github.io/DonationsApp/');
          if (url.pathname.startsWith('/event/')) destination.searchParams.set('event', url.pathname.split('/')[2]);
          return new Response(null, { status: 302, headers: { Location: destination.href, 'Cache-Control': 'no-store' } });
        }
        return new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
      }
      if (url.pathname === '/api/session' && !env.LOCAL_PREVIEW) {
        return json({ error: 'Organizer access has moved to https://spirea89.github.io/DonationsApp/ — open that page and enter your GitHub access token there.' }, 409);
      }
      const participantRoute = /^\/api\/(?:public\/)?events\/[a-f0-9-]+\/contributions$/.test(url.pathname) && request.method === 'POST';
      if (request.method !== 'GET') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin && origin !== 'https://spirea89.github.io') return json({ error: 'Cross-origin request denied.' }, 403);
        if (!participantRoute && !await authorized(request, env)) return json({ error: 'An organizer key is required.' }, 401);
      }
      if (url.pathname === '/api/session' && request.method === 'POST') return json({ ok: true });
      if (!env.DB) return json({ error: 'Database is not configured.' }, 503);
      if (url.pathname === '/api/public/totals' && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT event_id, SUM(amount_cents) reported_cents, COUNT(*) reported_count FROM repository_contributions GROUP BY event_id').all();
        return json({ totals: results });
      }
      const publicMatch = url.pathname.match(/^\/api\/public\/events\/([a-f0-9-]+)\/contributions$/);
      if (publicMatch && request.method === 'POST') {
        const body = await bodyOf(request), eventId = publicMatch[1], amount = cents(body.amount);
        const id = text(body.contribution_id, 'contribution identifier', 36);
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) invalid('Invalid contribution identifier.');
        if (body.sent !== true) invalid('Confirm that you sent the selected amount first.');
        const existing = await env.DB.prepare('SELECT event_id,amount_cents FROM repository_contributions WHERE id=?').bind(id).first();
        if (existing) return existing.event_id === eventId && existing.amount_cents === amount
          ? json({ ok: true, already_recorded: true }) : json({ error: 'Contribution identifier already used.' }, 409);
        const catalogRequest = env.CATALOG_FETCH || fetch;
        const catalogResponse = await catalogRequest('https://raw.githubusercontent.com/spirea89/DonationsApp/main/data/events.json?v=' + Math.floor(Date.now() / 60000), { cf: { cacheTtl: 60 }, signal: AbortSignal.timeout(10000) });
        if (!catalogResponse.ok) return json({ error: 'Event settings are temporarily unavailable. Please retry your confirmation.' }, 503);
        const catalog = await catalogResponse.json();
        const event = catalog.events?.find(item => item.id === eventId);
        if (!event) return json({ error: 'Event not found. Its GitHub publication may still be deploying; please retry shortly.' }, 404);
        if (!event.options?.includes(amount)) invalid('This amount is not published for the event. Please refresh and choose an available amount.');
        await env.DB.prepare('INSERT OR IGNORE INTO repository_contributions (id,event_id,amount_cents,created_at) VALUES (?,?,?,?)')
          .bind(id, eventId, amount, new Date().toISOString()).run();
        const saved = await env.DB.prepare('SELECT event_id,amount_cents FROM repository_contributions WHERE id=?').bind(id).first();
        if (saved.event_id !== eventId || saved.amount_cents !== amount) return json({ error: 'Contribution identifier already used.' }, 409);
        return json({ ok: true }, 201);
      }
      if (url.pathname === '/api/events' && request.method === 'GET') {
        const { results } = await env.DB.prepare(`SELECT e.id, e.title, e.description, e.date, e.target_cents, e.reference, e.recipient, e.iban, e.created_at, e.options_revision,
          COALESCE((SELECT SUM(d.amount_cents) FROM donations d WHERE d.event_id=e.id),0) confirmed_cents,
          (SELECT COUNT(*) FROM donations d WHERE d.event_id=e.id) confirmed_count,
          COALESCE((SELECT SUM(c.amount_cents) FROM contributions c WHERE c.event_id=e.id),0) reported_cents,
          (SELECT COUNT(*) FROM contributions c WHERE c.event_id=e.id) reported_count
          FROM events e ORDER BY e.date DESC`).all();
        const { results: options } = await env.DB.prepare('SELECT event_id, amount_cents FROM event_options ORDER BY amount_cents').all();
        for (const event of results) {
          event.collected_cents = event.confirmed_cents + event.reported_cents;
          event.donation_count = event.confirmed_count + event.reported_count;
          event.options = options.filter(option => option.event_id === event.id).map(option => option.amount_cents);
        }
        return json({ events: results, bank_connected: false, checked_at: new Date().toISOString() });
      }
      if (url.pathname === '/api/events' && request.method === 'POST') {
        const event = validateEvent(await bodyOf(request));
        const id = crypto.randomUUID();
        await env.DB.batch([
          env.DB.prepare('INSERT INTO events (id,title,description,date,target_cents,reference,recipient,iban,qr,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .bind(id, event.title, event.description, event.date, event.target_cents, event.reference, event.recipient, event.iban, event.qr, new Date().toISOString()),
          ...event.options.map(option => env.DB.prepare('INSERT INTO event_options (event_id,amount_cents,qr) VALUES (?,?,?)').bind(id, option.amount_cents, option.qr))
        ]);
        return json({ id }, 201);
      }
      const match = url.pathname.match(/^\/api\/events\/([a-f0-9-]+)\/(qr|donations|options|contributions)$/);
      if (match) {
        const event = await env.DB.prepare('SELECT id,qr FROM events WHERE id = ?').bind(match[1]).first();
        if (!event) return json({ error: 'Event not found.' }, 404);
        if (match[2] === 'qr' && request.method === 'GET') {
          if (!url.searchParams.has('amount')) return json({ qr: event.qr });
          const amount = cents(url.searchParams.get('amount'));
          const option = await env.DB.prepare('SELECT qr FROM event_options WHERE event_id=? AND amount_cents=?').bind(event.id, amount).first();
          if (!option) return json({ error: 'This donation amount is not published.' }, 400);
          return json({ qr: option.qr, amount_cents: amount });
        }
        if (match[2] === 'options' && request.method === 'POST') {
          const options = validateOptions((await bodyOf(request)).options);
          await env.DB.batch([
            env.DB.prepare('DELETE FROM event_options WHERE event_id=?').bind(event.id),
            env.DB.prepare('UPDATE events SET options_revision=options_revision+1 WHERE id=?').bind(event.id),
            ...options.map(option => env.DB.prepare('INSERT INTO event_options (event_id,amount_cents,qr) VALUES (?,?,?)').bind(event.id, option.amount_cents, option.qr))
          ]);
          return json({ ok: true });
        }
        if (match[2] === 'contributions' && request.method === 'POST') {
          const body = await bodyOf(request);
          const amount = cents(body.amount);
          const id = text(body.contribution_id, 'contribution identifier', 36);
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) invalid('Invalid contribution identifier.');
          if (body.sent !== true) invalid('Confirm that you sent the selected amount first.');
          // Retries return the original result even if an organizer later changes the published options.
          const existing = await env.DB.prepare('SELECT event_id,amount_cents FROM contributions WHERE id=?').bind(id).first();
          if (existing) return existing.event_id === event.id && existing.amount_cents === amount
            ? json({ ok: true, already_recorded: true }) : json({ error: 'Contribution identifier already used.' }, 409);
          await env.DB.prepare(`INSERT OR IGNORE INTO contributions (id,event_id,amount_cents,created_at)
            SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM event_options WHERE event_id=? AND amount_cents=?)`)
            .bind(id, event.id, amount, new Date().toISOString(), event.id, amount).run();
          const saved = await env.DB.prepare('SELECT event_id,amount_cents FROM contributions WHERE id=?').bind(id).first();
          if (!saved) invalid('This donation amount is not published. Refresh the event and select an available amount.');
          if (saved.event_id !== event.id || saved.amount_cents !== amount) return json({ error: 'Contribution identifier already used.' }, 409);
          return json({ ok: true }, 201);
        }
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

// Only the published GitHub Pages origin may call the API from another website.
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = origin === 'https://spirea89.github.io';
    if (request.method === 'OPTIONS') {
      if (!allowed || !new URL(request.url).pathname.startsWith('/api/')) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600', 'Vary': 'Origin'
      } });
    }
    const response = await application.fetch(request, env);
    if (!allowed) return response;
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', origin); headers.set('Vary', 'Origin');
    return new Response(response.body, { status: response.status, headers });
  }
};
