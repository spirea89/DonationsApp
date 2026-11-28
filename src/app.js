const siteConfig = window.ZINA_CONFIG || { storage: 'server', home: '/' };
const repositoryMode = siteConfig.storage === 'github';
const githubStore = repositoryMode ? new GitHubStore(siteConfig) : null;
const eventUrl = id => repositoryMode ? siteConfig.home + '?event=' + encodeURIComponent(id) : '/event/' + id;
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = value => new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR', maximumFractionDigits: value % 100 ? 2 : 0 }).format(value / 100);
const amountValue = value => (value / 100).toFixed(2);
const dateLabel = value => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Vienna' }).format(new Date(value + 'T12:00:00Z'));
const storage = {
  read(name) { try { return localStorage.getItem(name); } catch { return null; } },
  write(name, value) { try { localStorage.setItem(name, value); return true; } catch { return false; } },
  remove(name) { try { localStorage.removeItem(name); } catch {} }
};
let events = [], selected = new URLSearchParams(location.search).get('event') || (repositoryMode ? '' : location.pathname.split('/')[2]) || '', lastChecked = null, lastSignature = '';
let key = ''; try { if (!repositoryMode) key = sessionStorage.getItem('organizer-key') || ''; } catch {}
let toastTimer, optionCounter = 0, optionsEventId = '', qrRequest = 0;
const revealedQRs = new Set(), savingContributions = new Set();
const amounts = new Map(), qrCache = new Map();
const contributionKey = id => 'zina-contribution-' + id;
function contribution(id) { try { return JSON.parse(storage.read(contributionKey(id))) || null; } catch { return null; } }
async function api(path, body, organizer = false) {
  if (githubStore) return githubStore.api(path, body, organizer ? key : '');
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(organizer ? { Authorization: 'Bearer ' + key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
  return data;
}
function toast(message) { $('#toast').textContent = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').textContent = '', 5000); }
function organizerState() { $('#organizer').textContent = key ? 'Sign out' : 'Organizer access'; $('#new-event').hidden = !key; }
function openDialog(id) { $(id).querySelector('.error').textContent = ''; $(id).showModal(); }
for (const button of document.querySelectorAll('.close,.cancel')) button.onclick = () => button.closest('dialog').close();
$('#organizer').onclick = () => {
  if (key) { key = ''; try { if (!repositoryMode) sessionStorage.removeItem('organizer-key'); } catch {} organizerState(); render(); toast('Signed out of organizer tools.'); }
  else openDialog('#login-dialog');
};
$('#new-event').onclick = () => openDialog('#event-dialog');
async function submit(form, action) {
  const button = form.querySelector('.primary'); button.disabled = true; form.querySelector('.error').textContent = '';
  try { await action(); } catch (error) { form.querySelector('.error').textContent = error.message; } finally { button.disabled = false; }
}
$('#login-form').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  submit(form, async () => {
    const previous = key; key = $('#key').value;
    try { await api('/api/session', {}, true); } catch (error) { key = previous; throw error; }
    try { if (!repositoryMode) sessionStorage.setItem('organizer-key', key); } catch {}
    $('#key').value = ''; $('#login-dialog').close(); organizerState(); render();
  });
};
function fileData(file) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the QR image.')); reader.readAsDataURL(file); });
}
function addOption(container, amount = '', qr = '') {
  if (container.children.length >= 6) { toast('You can publish up to six donation amounts.'); return; }
  const id = ++optionCounter, row = document.createElement('div'); row.className = 'option-row'; row.dataset.existingQr = qr;
  row.innerHTML = `<button type="button" class="remove-option" aria-label="Remove donation option">Remove</button><label for="option-amount-${id}">Donation amount (€)</label><input id="option-amount-${id}" class="option-amount" type="number" min="0.01" max="9999999.99" step="0.01" value="${esc(amount)}" required><label for="option-file-${id}">Matching Erste QR image</label><input id="option-file-${id}" class="option-file" type="file" accept="image/png,image/jpeg,image/webp" ${qr ? '' : 'required'}><span class="hint">${qr ? 'Current QR is saved. Choose a file to replace it.' : 'Upload the QR you generated in Erste for this exact amount.'} PNG, JPEG or WebP, up to 1 MB.</span>${qr ? '<img class="option-thumb" alt="Currently published payment QR">' : ''}`;
  if (qr) row.querySelector('img').src = qr;
  row.querySelector('.remove-option').onclick = () => { row.remove(); };
  container.append(row);
}
function resetCreateOptions() { $('#create-options').replaceChildren(); for (const amount of ['10', '15', '20']) addOption($('#create-options'), amount); }
$('#add-create-option').onclick = () => addOption($('#create-options'));
$('#add-edit-option').onclick = () => addOption($('#edit-options'));
async function readOptions(container) {
  const rows = [...container.querySelectorAll('.option-row')];
  if (!rows.length) throw new Error('Publish at least one amount with a matching QR image.');
  const result = [];
  for (const row of rows) {
    const amount = row.querySelector('.option-amount').value, file = row.querySelector('.option-file').files[0];
    let qr = row.dataset.existingQr;
    if (file) {
      if (file.size > 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Each QR must be a PNG, JPEG or WebP image smaller than 1 MB.');
      qr = await fileData(file);
    }
    if (!qr) throw new Error('Upload a matching Erste QR for every donation amount.');
    result.push({ amount, qr });
  }
  if (new Set(result.map(option => Number(option.amount))).size !== result.length) throw new Error('Each donation amount must be unique.');
  return result;
}
$('#event-form').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  submit(form, async () => {
    const data = Object.fromEntries(new FormData(form)); data.options = await readOptions($('#create-options'));
    const result = await api('/api/events', data, true); selected = result.id; history.replaceState(null, '', eventUrl(selected));
    $('#event-dialog').close(); form.reset(); resetCreateOptions(); lastSignature = ''; await refresh(); toast(repositoryMode ? 'Saved to GitHub. Public pages update when the deployment finishes.' : 'Zina event created. Your donation amounts and QR codes are published.');
  });
};
async function editOptions() {
  const event = events.find(item => item.id === selected); if (!event) return;
  try {
    const options = await Promise.all(event.options.map(async amount => ({ amount: amountValue(amount), qr: (await api('/api/events/' + event.id + '/qr?amount=' + amountValue(amount))).qr })));
    optionsEventId = event.id; $('#edit-options').replaceChildren(); $('#options-form').reset();
    if (options.length) for (const option of options) addOption($('#edit-options'), option.amount, option.qr);
    else for (const amount of ['10', '15', '20']) addOption($('#edit-options'), amount);
    openDialog('#options-dialog');
  } catch (error) { toast(error.message); }
}
$('#options-form').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  submit(form, async () => {
    await api('/api/events/' + optionsEventId + '/options', { options: await readOptions($('#edit-options')) }, true);
    qrCache.clear(); $('#options-dialog').close(); lastSignature = ''; await refresh(); toast(repositoryMode ? 'Saved to GitHub. The public update is deploying.' : 'Donation amounts and Erste QR codes updated.');
  });
};
async function confirmContribution() {
  const eventId = selected, event = events.find(item => item.id === eventId), saved = contribution(eventId);
  if (!event || saved?.state === 'confirmed' || savingContributions.has(eventId)) return;
  const amount = saved?.amount || amounts.get(eventId);
  if (!amount || !revealedQRs.has(eventId + ':' + amount) && !saved) return;
  const id = saved?.id || crypto.randomUUID();
  savingContributions.add(eventId); render();
  try {
    if (!storage.write(contributionKey(eventId), JSON.stringify({ id, amount, state: 'pending' }))) throw new Error('Enable browser storage before confirming. It prevents a retry from counting twice.');
    await api('/api/events/' + eventId + '/contributions', { amount: amountValue(amount), contribution_id: id, sent: true });
    storage.write(contributionKey(eventId), JSON.stringify({ id, amount, state: 'confirmed' }));
    lastSignature = ''; await refresh(); toast('Thank you! The remaining budget decreased by ' + money(amount) + '.');
  } catch (error) {
    if (error.status === 400) storage.remove(contributionKey(eventId));
    toast(error.message + (error.status === 400 ? '' : ' You can retry safely.'));
  } finally { savingContributions.delete(eventId); render(); }
}
function render() {
  const content = $('#content'); content.setAttribute('aria-busy', 'false');
  if (!events.length) {
    content.innerHTML = `<div class="empty"><div class="empty-symbol" aria-hidden="true">♡</div><div class="eyebrow" style="margin-top:24px">Our community. Our next gathering.</div><h2>Good things start with us.</h2><p>Create a Zina event, set its budget, and upload your Erste QR codes for amounts such as €10, €15 and €20. Together, we’ll bring it to life.</p><button class="primary" id="empty-create">${key ? 'Create your first event' : 'Set up your first event'}</button><div class="empty-steps"><span>Choose an amount</span><span>Scan its Erste QR</span><span>Confirm &amp; follow the goal</span></div></div>`;
    $('#empty-create').onclick = () => openDialog(key ? '#event-dialog' : '#login-dialog'); return;
  }
  let event = events.find(item => item.id === selected);
  if (!event && selected) { content.innerHTML = '<div class="empty"><h2>Event not found</h2><p>This link may be incorrect. Choose a Zina event from the main page.</p><a href="' + esc(siteConfig.home) + '">View events</a></div>'; return; }
  event ||= events[0]; selected = event.id;
  const saved = contribution(selected), pending = saved?.state === 'pending', confirmed = saved?.state === 'confirmed';
  let amount = pending ? saved.amount : amounts.get(selected);
  if (!pending && !event.options.includes(amount)) amount = event.options[0];
  amounts.set(selected, amount);
  const showQr = revealedQRs.has(selected + ':' + amount) || pending;
  const total = event.collected_cents, remaining = Math.max(0, event.target_cents - total), covered = remaining === 0, percent = Math.floor(total / event.target_cents * 100);
  content.innerHTML = `<div class="workspace"><aside class="event-list" aria-label="Choose an event">${events.map(item => `<button class="event-card ${item.id === selected ? 'active' : ''}" data-event="${esc(item.id)}" aria-pressed="${item.id === selected}"><span class="pill">${item.collected_cents >= item.target_cents ? 'Community goal reached' : 'Giving, together'}</span><strong>${esc(item.title)}</strong><small>${dateLabel(item.date)}</small><div class="mini-track"><span style="width:${Math.min(100, item.collected_cents / item.target_cents * 100)}%"></span></div><small>${money(Math.max(0, item.target_cents - item.collected_cents))} remaining</small></button>`).join('')}</aside><article class="board"><div class="board-top"><div><span class="eyebrow">Zina · Community event</span><h2>${esc(event.title)}</h2><p class="muted">${esc(event.description)}</p></div><span class="date">${dateLabel(event.date)}</span></div><div class="board-content"><section class="funding" aria-label="Event budget progress"><div class="eyebrow">Remaining event budget</div><div class="large-number" id="remaining-budget">${money(remaining)}</div><div class="target">still needed from our ${money(event.target_cents)} shared goal</div><div class="track" role="progressbar" aria-label="Community contribution progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(percent, 100)}" aria-valuetext="${percent}% contributed; includes participant-reported amounts"><span style="width:${Math.min(percent, 100)}%"></span></div><div class="progress-labels"><strong>${percent}% contributed</strong><span>${money(total)} contributed</span></div><div class="status-box"><div class="status-icon" aria-hidden="true">${covered ? '♡' : '✣'}</div><div><strong>${covered ? 'Our community goal is reached.' : 'Every contribution brings us closer.'}</strong><span>${covered ? 'Thank you for helping make this gathering possible. Participant-reported contributions still need reconciliation.' : money(remaining) + ' more will bring us to our event budget.'}</span></div></div><div class="stats"><div><strong>${money(event.reported_cents)}</strong><span>participant-reported · ${event.reported_count} contributions</span></div><div><strong>${money(event.confirmed_cents)}</strong><span>organizer-confirmed · ${event.confirmed_count} payments</span></div></div><p class="report-note">The budget includes participants’ own confirmations. Scanning a QR alone does not update it. There is no bank connection or automatic payment verification.</p><div class="funding-actions" style="display:flex;gap:10px;margin-top:24px;flex-wrap:wrap">${key ? '<button class="primary" id="manage-options">Manage amounts &amp; QR codes</button>' : ''}<button id="display-mode">Event display</button><button id="share-event">Copy event link</button></div></section><section class="payment"><div class="payment-inner"><h3>A little from you.<br>A lot for all of us.</h3><p>Select your contribution.</p>${event.options.length ? `<div class="amounts" role="group" aria-label="Donation amount">${event.options.map(value => `<button data-amount="${value}" aria-pressed="${value === amount}">${money(value)}</button>`).join('')}</div><button id="show-qr">${showQr ? 'Hide QR' : 'Show QR'}</button><div id="qr-panel" ${showQr ? '' : 'hidden'}><div class="qr-frame"><span class="muted" id="qr-placeholder">Loading matching QR…</span><img id="qr-image" alt="Uploaded Erste payment QR for ${money(amount)} to ${esc(event.recipient)}" hidden></div><p id="qr-instructions">Scan in your banking app and send <strong>${money(amount)}</strong>.<br>Then tap Payment done.</p><div class="payment-actions"><a id="save-qr" hidden download="zina-donation-qr.png">Save QR image</a></div></div>${confirmed ? `<div class="reported-thanks">Thank you! Your ${money(saved.amount)} contribution is included in the shared total.</div><button id="another-contribution">Make another contribution</button>` : `<button class="donate-button" id="confirm-contribution" ${showQr ? '' : 'hidden'} ${pending && !savingContributions.has(selected) ? '' : 'disabled'}>${savingContributions.has(selected) ? 'Saving…' : pending ? 'Retry Payment done' : 'Payment done'}</button><small>${showQr ? 'Tap only after sending your transfer.' : 'Show the QR to make your contribution.'} No bank verification.</small>`}` : '<div class="event-option-empty"><p>Donation amounts and matching Erste QR codes will appear here once Zina publishes them.</p></div>'}<div class="payment-reference"><span>Account holder</span><strong>${esc(event.recipient)}</strong><span>IBAN</span><strong>${esc(event.iban.replace(/(.{4})/g, '$1 '))}</strong><span>Event payment reference</span><strong>${esc(event.reference)}</strong></div><button id="copy-details">Copy bank details</button><small style="margin-top:12px">Check the amount, recipient and reference in your bank before sending.</small></div></section></div><div class="board-foot"><span id="refresh-status">Updated ${new Date(lastChecked).toLocaleTimeString('en-GB')} · Refreshes every 5 seconds</span><span>Community-reported progress · No bank connection</span></div></article></div>`;
  for (const button of document.querySelectorAll('[data-event]')) button.onclick = () => { selected = button.dataset.event; history.replaceState(null, '', eventUrl(selected)); render(); };
  for (const button of document.querySelectorAll('[data-amount]')) button.onclick = () => {
    if (pending) { toast('Retry your previous confirmation before choosing another amount.'); return; }
    amounts.set(selected, Number(button.dataset.amount)); render();
  };
  if ($('#show-qr')) $('#show-qr').onclick = () => {
    const revealKey = selected + ':' + amount;
    if (revealedQRs.has(revealKey)) revealedQRs.delete(revealKey); else revealedQRs.add(revealKey);
    render();
  };
  if ($('#manage-options')) $('#manage-options').onclick = editOptions;
  if ($('#confirm-contribution')) $('#confirm-contribution').onclick = confirmContribution;
  if ($('#another-contribution')) $('#another-contribution').onclick = () => { storage.remove(contributionKey(selected)); render(); };
  $('#display-mode').onclick = () => document.body.classList.add('wall');
  $('#share-event').onclick = () => copy(location.origin + eventUrl(selected));
  $('#copy-details').onclick = () => copy(`${event.recipient}\n${event.iban}\nEvent reference: ${event.reference}${amount ? '\nAmount: ' + money(amount) : ''}`);
  if (amount && event.options.length && showQr) loadQR(event.id, amount, event.options_revision);
}
async function loadQR(id, amount, revision) {
  const request = ++qrRequest, cacheKey = [id, amount, revision].join(':');
  try {
    if (!qrCache.has(cacheKey)) qrCache.set(cacheKey, (await api('/api/events/' + id + '/qr?amount=' + amountValue(amount))).qr);
    if (request !== qrRequest || selected !== id || amounts.get(id) !== amount || !$('#qr-image')) return;
    const qr = qrCache.get(cacheKey), image = $('#qr-image');
    image.onload = () => {
      if (request !== qrRequest) return;
      image.hidden = false; $('#qr-placeholder').hidden = true;
      $('#save-qr').href = qr; $('#save-qr').hidden = false;
      if ($('#confirm-contribution')) $('#confirm-contribution').disabled = savingContributions.has(id);
    };
    image.onerror = () => { $('#qr-placeholder').textContent = 'This QR image could not be loaded. Please contact Zina.'; };
    image.src = qr;
  } catch (error) { if (request === qrRequest && $('#qr-placeholder')) $('#qr-placeholder').textContent = 'QR unavailable. Please try selecting the amount again.'; }
}
async function copy(value) { try { await navigator.clipboard.writeText(value); toast('Copied to clipboard.'); } catch { toast('Please copy the bank details shown on screen.'); } }
$('#wall-exit').onclick = () => document.body.classList.remove('wall');
document.addEventListener('keydown', event => { if (event.key === 'Escape') document.body.classList.remove('wall'); });
async function refresh() {
  try {
    const data = await api('/api/events'); events = data.events; lastChecked = data.checked_at; $('#connection-error').hidden = true;
    const signature = JSON.stringify(events);
    if (signature !== lastSignature) { lastSignature = signature; render(); }
    else if ($('#refresh-status')) $('#refresh-status').textContent = 'Updated ' + new Date(lastChecked).toLocaleTimeString('en-GB') + ' · Refreshes every 5 seconds';
  } catch (error) {
    $('#connection-error').hidden = false; $('#connection-error').textContent = 'Progress could not be refreshed. ' + error.message + ' Retrying automatically; the displayed budget may be out of date.';
    $('#content').setAttribute('aria-busy', 'false');
    if (!lastChecked) $('#content').innerHTML = '<div class="empty"><h2>We can’t load the events just yet.</h2><p>Check your connection. This page retries automatically.</p><button id="retry">Try again</button></div>';
    if ($('#retry')) $('#retry').onclick = refresh;
  }
}
if (repositoryMode) {
  $('#key-label').textContent = 'GitHub access token';
  $('#login-instructions').textContent = 'Use a fine-grained GitHub token restricted to spirea89/DonationsApp with Contents read/write access. It is used only to publish event settings and QR images to this repository, held in memory, and cleared when you sign out or reload.';
}
resetCreateOptions(); organizerState(); refresh();
let polling = false;
setInterval(async () => { if (polling || document.hidden) return; polling = true; try { await refresh(); } finally { polling = false; } }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
window.addEventListener('storage', event => { if (event.key === contributionKey(selected)) render(); });
