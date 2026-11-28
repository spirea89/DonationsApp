import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { GitHubStore } from '../src/github-store.js';
import { renderPage } from '../scripts/render-page.mjs';
const config = { storage: 'github', repository: 'spirea89/DonationsApp', home: '/DonationsApp/', sharedApi: 'https://backend.test' };
const event = { id: 'a2406d45-dd45-49de-8500-5ad0b70bf6bc', title: 'Test event', date: '2026-12-20', target_cents: 10000, options: [1000,1500,2000], confirmed_cents: 0, confirmed_count: 0 };
test('Pages build includes the Zina styling, repository adapter and correct project base path', async () => {
  const html = await renderPage(config);
  assert.equal(/__(?:STYLES|APP|ZINA_LOGO|CONFIG|GITHUB_STORE|HOME_URL)__/.test(html), false);
  assert.ok(html.includes('href="/DonationsApp/"'));
  assert.ok(html.includes('class GitHubStore'));
  assert.ok(html.includes('Payment done'));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1); new Script(scripts[0][1]);
});
test('public Pages reads static event data and combines shared totals without a GitHub token', async () => {
  const requests = [];
  const store = new GitHubStore(config, async (url, init) => {
    requests.push({ url, init });
    return Response.json(url.includes('/totals') ? { totals: [{ event_id: event.id, reported_cents: 1500, reported_count: 1 }] } : { events: [event] });
  });
  const result = await store.api('/api/events');
  assert.equal(result.events[0].collected_cents, 1500);
  assert.equal(result.events[0].target_cents - result.events[0].collected_cents, 8500);
  assert.equal(requests[0].url, '/DonationsApp/data/events.json');
  assert.equal(requests[1].url, 'https://backend.test/api/public/totals');
  assert.equal(requests.some(request => request.init?.headers?.Authorization), false);
});
test('organizer QR uploads are committed with metadata under data/ in one non-forced branch update', async () => {
  const calls = [];
  const store = new GitHubStore(config, async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), token: init.headers.Authorization });
    let data;
    if (url.endsWith('/git/ref/heads/main')) data = { object: { sha: 'old-head' } };
    else if (url.endsWith('/git/commits/old-head')) data = { tree: { sha: 'base-tree' } };
    else if (url.includes('/contents/')) data = { content: btoa(JSON.stringify({ version: 1, events: [] })) };
    else if (url.endsWith('/git/blobs')) data = { sha: 'image-blob' };
    else if (url.endsWith('/git/trees')) data = { sha: 'new-tree' };
    else if (url.endsWith('/git/commits')) data = { sha: 'new-head' };
    else if (url.endsWith('/git/refs/heads/main')) data = { object: { sha: 'new-head' } };
    else throw new Error('Unexpected GitHub request');
    return Response.json(data);
  });
  const created = await store.api('/api/events', { title: 'Community event', description: 'Test', date: '2026-12-20', target: '100', iban: 'AT611904300234573201', recipient: 'Test NGO', reference: 'TEST-2026', options: [{ amount: '15', qr: 'data:image/png;base64,aGVsbG8=' }] }, 'test-token');
  assert.ok(created.id);
  const tree = calls.find(call => call.url.endsWith('/git/trees')).body;
  assert.equal(tree.base_tree, 'base-tree');
  assert.ok(tree.tree.some(file => file.path.startsWith('data/qrcodes/' + created.id + '/1500-')));
  const document = JSON.parse(tree.tree.find(file => file.path === 'data/events.json').content);
  assert.deepEqual(document.events[0].options, [1500]);
  assert.ok(document.events[0].qr_files[1500].startsWith('data/qrcodes/'));
  assert.equal(JSON.stringify(document).includes('test-token'), false);
  const update = calls.at(-1);
  assert.equal(update.method, 'PATCH'); assert.equal(update.body.force, false);
  assert.ok(calls.every(call => call.url.startsWith('https://api.github.com/repos/spirea89/DonationsApp/')));
});

test('the default fetch implementation retains its global browser receiver', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = function () {
    assert.equal(this, globalThis);
    return Promise.resolve(Response.json({ events: [] }));
  };
  try {
    const store = new GitHubStore(config);
    assert.deepEqual((await store.api('/api/events')).events, []);
  } finally { globalThis.fetch = original; }
});
