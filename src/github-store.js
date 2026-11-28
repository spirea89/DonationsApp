// GitHub Pages reads public files. Only an organizer's own token may publish files.
export class GitHubStore {
  constructor(config, fetcher = globalThis.fetch.bind(globalThis)) {
    this.config = config; this.fetcher = fetcher; this.catalog = null; this.catalogTime = 0;
    this.pendingCatalog = null; this.newImages = new Map();
  }
  async github(path, token, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await this.fetcher('https://api.github.com/repos/' + this.config.repository + path, {
      method, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status === 409 || response.status === 422 ? 'The repository changed while saving. Please try again; no existing files were overwritten.' : 'GitHub: ' + (data.message || 'Request failed.'));
    return data;
  }
  decode(value) { return new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, '')), char => char.charCodeAt(0))); }
  async catalogData() {
    if (this.catalog && Date.now() - this.catalogTime < 60000) return this.catalog;
    const response = await this.fetcher(this.config.home + 'data/events.json', { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Published event data is unavailable.');
    let data = await response.json();
    if (!Array.isArray(data.events)) throw new Error('Invalid published event data.');
    if (this.pendingCatalog && (this.pendingCatalog.updated_at || '') > (data.updated_at || '')) data = this.pendingCatalog;
    this.catalog = data; this.catalogTime = Date.now(); return data;
  }
  async snapshot(token) {
    const ref = await this.github('/git/ref/heads/main', token);
    const head = ref.object.sha;
    const [commit, file] = await Promise.all([this.github('/git/commits/' + head, token), this.github('/contents/data/events.json?ref=' + head, token)]);
    const document = JSON.parse(this.decode(file.content));
    if (!Array.isArray(document.events)) throw new Error('Invalid repository event data.');
    return { head, tree: commit.tree.sha, document };
  }
  amount(value) {
    if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) throw new Error('Enter a positive amount with at most two decimal places.');
    const [whole, decimal = ''] = value.split('.'), result = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
    if (result <= 0) throw new Error('Amounts must be greater than zero.'); return result;
  }
  async imageEntries(id, options, previous, token) {
    if (!Array.isArray(options) || !options.length || options.length > 6) throw new Error('Publish one to six donation amounts.');
    const seen = new Set(), files = [], qrFiles = {};
    for (const option of options) {
      const amount = this.amount(option.amount);
      if (seen.has(amount)) throw new Error('Each donation amount must be unique.'); seen.add(amount);
      const match = option.qr.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/);
      if (!match) {
        const previousPath = previous?.qr_files?.[amount];
        if (!previousPath || option.qr !== new URL(previousPath, location.origin + this.config.home).href) throw new Error('Upload the matching QR image for each new amount.');
        qrFiles[amount] = previousPath; continue;
      }
      if (match[2].length > 1398104) throw new Error('Each QR image must be smaller than 1 MB.');
      const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
      const path = `data/qrcodes/${id}/${amount}-${digest}.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
      const blob = await this.github('/git/blobs', token, { content: match[2], encoding: 'base64' });
      files.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      qrFiles[amount] = path; this.newImages.set(path, option.qr);
    }
    return { files, qrFiles, amounts: [...seen].sort((a, b) => a - b) };
  }
  async publish(body, id, token) {
    if (!token) throw new Error('Organizer GitHub access is required.');
    const snapshot = await this.snapshot(token), document = snapshot.document;
    let event = id ? document.events.find(item => item.id === id) : null;
    if (id && !event) throw new Error('Event no longer exists. Refresh the page.');
    if (!id) {
      id = crypto.randomUUID();
      const text = (value, max) => { if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Please complete the event details.'); return value.trim(); };
      const iban = text(body.iban, 40).replace(/\s/g, '').toUpperCase();
      if (!/^AT\d{18}$/.test(iban)) throw new Error('Enter a valid Austrian IBAN.');
      let remainder = 0; for (const digit of iban.slice(4) + '1029' + iban.slice(2, 4)) remainder = (remainder * 10 + Number(digit)) % 97;
      if (remainder !== 1) throw new Error('The IBAN checksum is invalid.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date) || !Number.isFinite(Date.parse(body.date)) || new Date(body.date).toISOString().slice(0, 10) !== body.date) throw new Error('Enter a valid event date.');
      const reference = text(body.reference, 35).toUpperCase();
      if (!/^[A-Z0-9 -]+$/.test(reference)) throw new Error('Use letters, numbers, spaces or hyphens in the payment reference.');
      if (document.events.some(item => item.reference === reference)) throw new Error('That event reference already exists.');
      event = { id, title: text(body.title, 100), description: String(body.description || '').slice(0, 1000), date: body.date, target_cents: this.amount(body.target), reference, recipient: text(body.recipient, 100), iban, created_at: new Date().toISOString(), options_revision: 0, confirmed_cents: 0, confirmed_count: 0 };
      document.events.push(event);
    }
    const images = await this.imageEntries(id, body.options, event, token);
    event.options = images.amounts; event.qr_files = images.qrFiles; event.options_revision += 1;
    document.updated_at = new Date().toISOString();
    const tree = await this.github('/git/trees', token, { base_tree: snapshot.tree, tree: [...images.files, { path: 'data/events.json', mode: '100644', type: 'blob', content: JSON.stringify(document, null, 2) + '\n' }] });
    const commit = await this.github('/git/commits', token, { message: 'Publish Zina event donation amounts and QR uploads', tree: tree.sha, parents: [snapshot.head] });
    await this.github('/git/refs/heads/main', token, { sha: commit.sha, force: false }, 'PATCH');
    this.catalog = document; this.pendingCatalog = document; this.catalogTime = Date.now();
    return { id, commit: commit.sha };
  }
  async api(path, body, token = '') {
    if (path === '/api/session') {
      if (!token) throw new Error('Enter your repository access token.');
      const repo = await this.github('', token);
      if (!repo.permissions?.push) throw new Error('Your GitHub account needs write access to this repository.');
      return { ok: true };
    }
    if (path === '/api/events' && body !== undefined) return this.publish(body, null, token);
    if (path === '/api/events') {
      const document = await this.catalogData();
      if (!document.events.length) return { events: [], checked_at: new Date().toISOString() };
      const response = await this.fetcher(this.config.sharedApi + '/api/public/totals', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('The shared contribution service is unavailable. Please try again.');
      const { totals } = await response.json();
      const events = document.events.map(event => {
        const reported = totals.find(row => row.event_id === event.id) || {};
        const reported_cents = Number(reported.reported_cents || 0), reported_count = Number(reported.reported_count || 0);
        return { ...event, reported_cents, reported_count, collected_cents: (event.confirmed_cents || 0) + reported_cents, donation_count: (event.confirmed_count || 0) + reported_count };
      }).sort((a, b) => b.date.localeCompare(a.date));
      return { events, checked_at: new Date().toISOString() };
    }
    const match = path.match(/^\/api\/events\/([a-f0-9-]+)\/(qr|options|contributions)(.*)$/);
    if (!match) throw new Error('Unknown request.');
    const [, id, action, query] = match;
    if (action === 'options') return this.publish(body, id, token);
    if (action === 'qr') {
      const amount = this.amount(new URLSearchParams(query).get('amount'));
      const event = (await this.catalogData()).events.find(item => item.id === id), file = event?.qr_files?.[amount];
      if (!file || !/^data\/qrcodes\/[a-f0-9-]+\/\d+-[a-f0-9]+\.(png|jpg|webp)$/.test(file)) throw new Error('This donation QR is not published.');
      return { qr: this.newImages.get(file) || new URL(file, location.origin + this.config.home).href };
    }
    if (action === 'contributions') {
      const response = await this.fetcher(this.config.sharedApi + '/api/public/events/' + id + '/contributions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
      const data = await response.json();
      if (!response.ok) { const error = new Error(data.error || 'Confirmation failed.'); error.status = response.status; throw error; }
      return data;
    }
  }
}
