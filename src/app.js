const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = amount => new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR', maximumFractionDigits: amount % 100 ? 2 : 0 }).format(amount / 100);
const dateLabel = value => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value + 'T12:00:00'));
const store = new LaptopStore();
let events = [], selected = new URLSearchParams(location.search).get('event') || '', toastTimer, optionCounter = 0, busy = false;
let management = true, shown = '', loaded = '', selectionSequence = 0, lastChanged = null, pendingAction = null;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('zina-laptop-events') : null;
const today = new Date(); $('#date').value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
function toast(message) { $('#toast').textContent = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').textContent = '', 6000); }
function notify() { channel?.postMessage('changed'); }
async function refresh() {
  try { [events, lastChanged] = await Promise.all([store.list(), store.latestChange()]); $('#connection-error').hidden = true; render(); }
  catch (error) { $('#connection-error').hidden = false; $('#connection-error').textContent = error.message; $('#content').setAttribute('aria-busy', 'false'); }
}
function openCreate() { $('#event-form .error').textContent = ''; $('#event-dialog').showModal(); }
$('#new-event').onclick = openCreate;
$('#organizer').onclick = () => { management = !management; document.body.classList.toggle('donor-mode', !management); $('#organizer').textContent = management ? 'Start donor mode' : 'Event setup'; render(); };
for (const button of document.querySelectorAll('.close,.cancel')) button.onclick = () => button.closest('dialog').close();
function addOption(amount = '') {
  const container = $('#create-options'); if (container.children.length >= 6) { toast('You can add up to six amounts.'); return; }
  const id = ++optionCounter, row = document.createElement('div'); row.className = 'option-row';
  row.innerHTML = `<button type="button" class="remove-option" aria-label="Remove donation option">Remove</button><label for="amount-${id}">Donation amount (€)</label><input class="option-amount" id="amount-${id}" type="number" min="0.01" max="9999999.99" step="0.01" value="${esc(amount)}" required><label for="file-${id}">Matching Erste QR image</label><input class="option-file" id="file-${id}" type="file" accept="image/png,image/jpeg,image/webp" required><span class="hint">The QR you generated in Erste for this amount. PNG, JPEG or WebP, up to 1 MB.</span>`;
  row.querySelector('button').onclick = () => row.remove(); container.append(row);
}
function resetOptions() { $('#create-options').replaceChildren(); for (const amount of ['10', '15', '20']) addOption(amount); }
$('#add-create-option').onclick = () => addOption();
function fileData(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the QR image.')); reader.readAsDataURL(file); }); }
$('#event-form').onsubmit = async event => {
  event.preventDefault(); const form = event.currentTarget, button = form.querySelector('.primary'); button.disabled = true; form.querySelector('.error').textContent = '';
  try {
    const data = Object.fromEntries(new FormData(form)); data.options = [];
    for (const row of $('#create-options').children) {
      const file = row.querySelector('.option-file').files[0];
      if (!file || file.size > 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP QR image smaller than 1 MB for every amount.');
      data.options.push({ amount: row.querySelector('.option-amount').value, qr: await fileData(file) });
    }
    const created = await store.create(data); selected = created.id; history.replaceState(null, '', '?event=' + selected);
    $('#event-dialog').close(); form.reset(); $('#date').value = created.date; resetOptions(); shown = ''; notify(); await refresh(); toast('Event saved on this laptop. You can start taking donations.');
  } catch (error) { form.querySelector('.error').textContent = error.message; }
  finally { button.disabled = false; }
};
async function chooseAmount(amount) {
  if (busy) return;
  const event = events.find(item => item.id === selected); if (!event || event.donor?.paid) return;
  const donorId = event.donor?.id || crypto.randomUUID(), sequence = ++selectionSequence;
  busy = true;
  try { await store.choose(event.id, amount, donorId); if (sequence === selectionSequence) { shown = ''; loaded = ''; } notify(); await refresh(); }
  catch (error) { toast(error.message); await refresh(); }
  finally { busy = false; render(); }
}
async function markPaid() {
  const event = events.find(item => item.id === selected);
  if (busy || !event?.donor || event.donor.paid || loaded !== event.donor.id + ':' + event.donor.amount) return;
  const id = event.donor.id, amount = event.donor.amount; busy = true; render();
  try { await store.paid(event.id, id); shown = ''; loaded = ''; notify(); await refresh(); toast('Thank you! ' + money(amount) + ' recorded.'); }
  catch (error) { toast(error.message); await refresh(); }
  finally { busy = false; render(); }
}
async function nextDonor() {
  const event = events.find(item => item.id === selected); if (busy || !event?.donor?.paid) return;
  busy = true;
  try { await store.next(event.id, event.donor.id); shown = ''; loaded = ''; notify(); await refresh(); }
  catch (error) { toast(error.message); }
  finally { busy = false; render(); }
}
function requestEventAction(kind) {
  const event = events.find(item => item.id === selected);
  if (!management || busy || !event) return;
  pendingAction = { kind, id: event.id };
  $('#action-title').textContent = kind === 'delete' ? 'Delete event?' : 'Reset balance?';
  $('#action-description').textContent = kind === 'delete'
    ? `Remove “${event.title}” and its QR codes and donation records from the event list? You can use Undo afterwards.`
    : `Clear the recorded donations for “${event.title}” and restore the remaining budget to ${money(event.target)}? The event details and QR codes will stay. You can use Undo afterwards.`;
  $('#confirm-action').textContent = kind === 'delete' ? 'Delete event' : 'Reset balance';
  $('#action-error').textContent = ''; $('#action-dialog').showModal();
}
$('#confirm-action').onclick = async () => {
  if (!pendingAction || busy || !management) return;
  const action = pendingAction; busy = true; $('#confirm-action').disabled = true;
  try {
    if (action.kind === 'delete') { await store.remove(action.id); selected = ''; history.replaceState(null, '', location.pathname); }
    else await store.reset(action.id);
    shown = ''; loaded = ''; pendingAction = null; $('#action-dialog').close(); notify(); await refresh();
  } catch (error) { $('#action-error').textContent = error.message; }
  finally { busy = false; $('#confirm-action').disabled = false; render(); }
};
$('#undo-change').onclick = async () => {
  if (!management || busy || !lastChanged) return;
  busy = true;
  try { const event = await store.undo(lastChanged.id); selected = event.id; shown = ''; loaded = ''; history.replaceState(null, '', '?event=' + selected); notify(); await refresh(); toast('Change undone.'); }
  catch (error) { toast(error.message); }
  finally { busy = false; render(); }
};
function render() {
  $('#content').setAttribute('aria-busy', 'false'); $('#new-event').hidden = !management; $('#backup').hidden = !management; $('#restore-label').hidden = !management;
  $('#change-notice').hidden = !management || !lastChanged;
  if (lastChanged) $('#change-message').textContent = lastChanged.lastChange.kind === 'delete'
    ? `“${lastChanged.title}” was deleted.` : `The balance for “${lastChanged.title}” was reset.`;
  $('#undo-change').disabled = busy;
  if (!events.length) {
    $('#content').innerHTML = '<div class="empty"><div class="empty-symbol">♡</div><div class="eyebrow" style="margin-top:24px">One laptop. Our whole community.</div><h2>Let’s set up your first event.</h2><p>Give it a name and budget, choose your donation amounts, and upload the matching Erste QR images. No account or API key is needed.</p><button class="primary" id="empty-create">Create event</button></div>';
    $('#empty-create').onclick = openCreate; return;
  }
  let event = events.find(item => item.id === selected) || events[0]; selected = event.id;
  const totals = eventTotals(event), donor = event.donor, paid = donor?.paid, amount = donor?.amount;
  const qrKey = donor ? donor.id + ':' + amount : '', qrShown = shown === qrKey && !!donor && !paid;
  const percent = Math.floor(totals.collected / event.target * 100), covered = totals.remaining === 0;
  $('#content').innerHTML = `<div class="workspace"><aside class="event-list" aria-label="Choose event">${events.map(item => { const total = eventTotals(item); return `<button class="event-card ${item.id === selected ? 'active' : ''}" data-event="${item.id}" aria-pressed="${item.id === selected}"><span class="pill">${total.remaining ? 'Giving, together' : 'Budget covered'}</span><strong>${esc(item.title)}</strong><small>${dateLabel(item.date)}</small><div class="mini-track"><span style="width:${Math.min(100, total.collected / item.target * 100)}%"></span></div><small>${money(total.remaining)} remaining</small></button>`; }).join('')}</aside><article class="board"><div class="board-top"><div><span class="eyebrow">Zina · Community event</span><h2>${esc(event.title)}</h2><p class="muted">${esc(event.description)}</p></div><span class="date">${dateLabel(event.date)}</span></div><div class="board-content"><section class="funding" aria-label="Event budget"><div class="eyebrow">Remaining budget</div><div class="large-number" id="remaining-budget">${money(totals.remaining)}</div><div class="target">still needed toward our ${money(event.target)} event budget</div><div class="track" role="progressbar" aria-label="Budget covered" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, percent)}"><span style="width:${Math.min(100, percent)}%"></span></div><div class="progress-labels"><strong>${percent}% covered</strong><span>${money(totals.collected)} recorded</span></div><div class="status-box"><div class="status-icon">${covered ? '♡' : '✣'}</div><div><strong>${covered ? 'This gathering is covered.' : 'Every contribution brings us closer.'}</strong><span>${covered ? 'Thank you for making it possible, together.' : money(totals.remaining) + ' more will cover the event budget.'}</span></div></div><div class="stats"><div><strong>${totals.count}</strong><span>donations recorded</span></div><div><strong>${money(totals.collected)}</strong><span>total contributions</span></div></div><p class="report-note">Recorded when a donor clicks Paid on this laptop. Payments are not verified with the bank.</p><div class="funding-actions" style="margin-top:20px"><button id="display-mode">Event display</button>${management ? `<button id="reset-balance" ${busy || !totals.count ? 'disabled' : ''}>Reset balance</button><button id="delete-event" class="danger-outline" ${busy ? 'disabled' : ''}>Delete event</button>` : ''}</div></section><section class="payment"><div class="payment-inner">${paid ? `<div class="donor-thanks"><div class="empty-symbol">♡</div><h3>Thank you!</h3><p>Your ${money(amount)} contribution is recorded.</p><button class="primary" id="next-donor" ${busy ? 'disabled' : ''}>Next donor</button><small>This payment is saved. Click Next donor to start a new contribution.</small></div>` : `<h3>A little from you.<br>A lot for all of us.</h3><p>Choose your donation amount.</p><div class="amounts" role="group" aria-label="Donation amount">${event.options.map(option => `<button data-amount="${option.amount}" aria-pressed="${amount === option.amount}" ${busy ? 'disabled' : ''}>${money(option.amount)}</button>`).join('')}</div><button id="show-qr" ${!amount || busy ? 'disabled' : ''}>${qrShown ? 'Hide QR' : 'Show QR'}</button><div id="qr-panel" ${qrShown ? '' : 'hidden'}><div class="qr-frame"><img id="qr-image" alt="Uploaded Erste QR for ${money(amount || 0)}"></div><p>Scan in your banking app and send <strong>${money(amount || 0)}</strong>.</p><button class="donate-button" id="paid" ${busy || loaded !== qrKey ? 'disabled' : ''}>${busy ? 'Saving…' : 'Paid'}</button><small>Click Paid only after completing the transfer.</small></div><p class="hint" style="margin-top:16px">Your donation reduces the budget only when you click Paid.</p>`}</div></section></div><div class="board-foot"><span>Saved automatically on this laptop</span><span>No account · No bank connection</span></div></article></div>`;
  for (const button of document.querySelectorAll('[data-event]')) button.onclick = () => { if (busy) return; selected = button.dataset.event; shown = ''; loaded = ''; history.replaceState(null, '', '?event=' + selected); render(); };
  for (const button of document.querySelectorAll('[data-amount]')) button.onclick = () => chooseAmount(Number(button.dataset.amount));
  if ($('#show-qr')) $('#show-qr').onclick = () => { shown = qrShown ? '' : qrKey; loaded = ''; render(); };
  if ($('#paid')) $('#paid').onclick = markPaid;
  if ($('#next-donor')) $('#next-donor').onclick = nextDonor;
  if ($('#reset-balance')) $('#reset-balance').onclick = () => requestEventAction('reset');
  if ($('#delete-event')) $('#delete-event').onclick = () => requestEventAction('delete');
  $('#display-mode').onclick = () => document.body.classList.add('wall');
  if (qrShown) {
    const image = $('#qr-image');
    image.onload = () => { if (shown === qrKey && $('#paid')) { loaded = qrKey; $('#paid').disabled = busy; } };
    image.onerror = () => { loaded = ''; if ($('#paid')) $('#paid').disabled = true; toast('The QR image could not be displayed. Please check the event setup.'); };
    image.src = event.options.find(option => option.amount === amount).qr;
  }
}
$('#wall-exit').onclick = () => document.body.classList.remove('wall');
document.addEventListener('keydown', event => { if (event.key === 'Escape') document.body.classList.remove('wall'); });
function download(name, data) { const url = URL.createObjectURL(new Blob([data], { type: 'application/json' })), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
$('#backup').onclick = async () => { try { const events = await store.list(); download('zina-events-backup.json', JSON.stringify({ format: 'zina-laptop-backup', version: 1, events }, null, 2)); } catch (error) { toast(error.message); } };
$('#restore-file').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try { if (file.size > 50000000) throw new Error('The backup file is too large.'); await store.restore(JSON.parse(await file.text())); notify(); await refresh(); toast('Backup loaded. Existing events were kept unchanged.'); }
  catch (error) { toast(error.message); } finally { event.target.value = ''; }
};
channel && (channel.onmessage = () => refresh());
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
resetOptions();
async function start() { await refresh(); }
start();
