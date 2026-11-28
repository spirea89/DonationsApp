export function euroCents(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) throw new Error('Enter a positive amount with at most two decimal places.');
  const [whole, decimal = ''] = value.split('.');
  const amount = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  if (amount <= 0) throw new Error('The amount must be greater than zero.');
  return amount;
}
export function validateLocalEvent(input) {
  const title = String(input.title || '').trim();
  if (!title || title.length > 100) throw new Error('Enter an event name, up to 100 characters.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !Number.isFinite(Date.parse(input.date)) || new Date(input.date).toISOString().slice(0, 10) !== input.date) throw new Error('Choose a valid event date.');
  if (!Array.isArray(input.options) || !input.options.length || input.options.length > 6) throw new Error('Add between one and six donation amounts.');
  const options = input.options.map(option => {
    const amount = euroCents(option.amount);
    if (typeof option.qr !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(option.qr) || option.qr.length > 1398150) throw new Error('Upload a PNG, JPEG or WebP QR image, up to 1 MB, for each amount.');
    return { amount, qr: option.qr };
  }).sort((a, b) => a.amount - b.amount);
  if (new Set(options.map(option => option.amount)).size !== options.length) throw new Error('Each donation amount must be different.');
  return { title, description: String(input.description || '').trim().slice(0, 1000), date: input.date, target: euroCents(input.target), options };
}
export function eventTotals(event) {
  const collected = event.donations.reduce((sum, donation) => sum + donation.amount, 0);
  return { collected, remaining: Math.max(0, event.target - collected), count: event.donations.length };
}
export function applyPayment(event, donorId, now = new Date().toISOString()) {
  if (event.deleted) throw new Error('This event has been deleted.');
  if (!event.donor || event.donor.id !== donorId) throw new Error('This donor session has changed. Please choose the amount again.');
  if (event.donor.paid) return event;
  const existing = event.donations.find(donation => donation.id === donorId);
  if (existing) {
    if (existing.amount !== event.donor.amount) throw new Error('This payment identifier has already been used for a different amount.');
    return { ...event, donor: { ...event.donor, paid: true } };
  }
  if (!event.options.some(option => option.amount === event.donor.amount)) throw new Error('Please choose one of the available amounts.');
  return { ...event, donor: { ...event.donor, paid: true }, donations: [...event.donations, { id: donorId, amount: event.donor.amount, at: now }] };
}
export function resetEventBalance(event) {
  if (event.deleted) throw new Error('This event has been deleted.');
  return { ...event, donations: [], donor: null, lastChange: { kind: 'reset', at: Date.now(), donations: event.donations, donor: event.donor } };
}
export function deleteLocalEvent(event) {
  if (event.deleted) throw new Error('This event has already been deleted.');
  return { ...event, deleted: true, lastChange: { kind: 'delete', at: Date.now(), previous: event.lastChange || null } };
}
export function undoEventChange(event) {
  const change = event.lastChange;
  if (!change) throw new Error('There is no change to undo.');
  if (change.kind === 'delete') return { ...event, deleted: false, lastChange: change.previous };
  // Keep any new donations recorded since the reset instead of overwriting them.
  const donations = [...change.donations];
  const ids = new Set(donations.map(donation => donation.id));
  for (const donation of event.donations) if (!ids.has(donation.id)) { donations.push(donation); ids.add(donation.id); }
  return { ...event, donations, donor: event.donor || change.donor, lastChange: null };
}
export function validateBackup(value) {
  if (value?.format !== 'zina-laptop-backup' || value.version !== 1 || !Array.isArray(value.events) || value.events.length > 500) throw new Error('This is not a valid Zina event backup.');
  const eventIds = new Set();
  return value.events.map(event => {
    if (typeof event.id !== 'string' || !/^[a-f0-9-]{36}$/.test(event.id) || eventIds.has(event.id)) throw new Error('The backup contains an invalid or duplicate event.');
    eventIds.add(event.id);
    const validated = validateLocalEvent({ ...event, target: (event.target / 100).toFixed(2), options: event.options?.map(option => ({ amount: (option.amount / 100).toFixed(2), qr: option.qr })) });
    if (!Array.isArray(event.donations) || event.donations.length > 100000) throw new Error('The backup contains invalid donations.');
    const ids = new Set();
    for (const donation of event.donations) {
      if (typeof donation.id !== 'string' || !donation.id || ids.has(donation.id) || !Number.isSafeInteger(donation.amount) || donation.amount <= 0 || donation.amount > 999999999 || !Number.isFinite(Date.parse(donation.at))) throw new Error('The backup contains an invalid or duplicate payment.');
      ids.add(donation.id);
    }
    let donor = null;
    if (event.donor) {
      if (typeof event.donor.id !== 'string' || typeof event.donor.paid !== 'boolean' || !Number.isSafeInteger(event.donor.amount) || event.donor.amount <= 0) throw new Error('The backup contains an invalid donor session.');
      if (event.donor.paid && !event.donations.some(donation => donation.id === event.donor.id && donation.amount === event.donor.amount)) throw new Error('The backup donor session does not match its payment.');
      if (!event.donor.paid && !validated.options.some(option => option.amount === event.donor.amount)) throw new Error('The backup donor amount is unavailable.');
      donor = { id: event.donor.id, paid: event.donor.paid, amount: event.donor.amount };
    }
    return { ...validated, id: event.id, donations: event.donations.map(({ id, amount, at }) => ({ id, amount, at })), donor, createdAt: typeof event.createdAt === 'string' ? event.createdAt : new Date().toISOString() };
  });
}
export class LaptopStore {
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zina-event-laptop', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('events', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Browser storage is unavailable. Use a normal browser window with storage enabled.'));
    });
    return this.db;
  }
  async all() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('events', 'readonly'), request = transaction.objectStore('events').getAll();
      transaction.oncomplete = () => resolve(request.result.sort((a, b) => b.date.localeCompare(a.date)));
      transaction.onerror = () => reject(new Error('Could not read saved events.'));
    });
  }
  async list() { return (await this.all()).filter(event => !event.deleted); }
  async latestChange() {
    return (await this.all()).filter(event => event.lastChange).sort((a, b) => b.lastChange.at - a.lastChange.at)[0] || null;
  }
  async reset(id) { return this.update(id, resetEventBalance); }
  async remove(id) { return this.update(id, deleteLocalEvent); }
  async undo(id) { return this.update(id, undoEventChange); }
  async create(input) {
    const event = { ...validateLocalEvent(input), id: crypto.randomUUID(), createdAt: new Date().toISOString(), donations: [], donor: null };
    const db = await this.open();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('events', 'readwrite'); transaction.objectStore('events').add(event);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(new Error('Could not save the event. Check that browser storage has free space.'));
    });
    return event;
  }
  async update(id, change) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('events', 'readwrite'), objectStore = transaction.objectStore('events');
      const request = objectStore.get(id); let result, reason;
      request.onsuccess = () => {
        try {
          if (!request.result) throw new Error('Event not found.');
          result = change(request.result); objectStore.put(result);
        } catch (error) { reason = error; transaction.abort(); }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = transaction.onerror = () => reject(reason || new Error('The change was not saved. Please retry; it will not count twice.'));
    });
  }
  async choose(id, amount, donorId) {
    return this.update(id, event => {
      if (event.deleted) throw new Error('This event has been deleted.');
      if (event.donor?.paid) throw new Error('Click Next donor before recording another donation.');
      if (event.donor && event.donor.id !== donorId) throw new Error('The donor session changed in another tab. Refresh this page.');
      if (!event.options.some(option => option.amount === amount)) throw new Error('Choose an available amount.');
      return { ...event, donor: { id: donorId, amount, paid: false } };
    });
  }
  async paid(id, donorId) { return this.update(id, event => applyPayment(event, donorId)); }
  async next(id, donorId) {
    return this.update(id, event => {
      if (event.donor?.id !== donorId || !event.donor.paid) throw new Error('The donor session changed. Refresh the page.');
      return { ...event, donor: null };
    });
  }
  async restore(value) {
    const events = validateBackup(value), db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('events', 'readwrite'), objectStore = transaction.objectStore('events');
      // Add only: importing can never replace a newer event or erase donations already on this laptop.
      for (const event of events) {
        const request = objectStore.get(event.id);
        request.onsuccess = () => { if (!request.result) objectStore.add(event); };
      }
      transaction.oncomplete = () => resolve(events.length);
      transaction.onerror = () => reject(new Error('Could not restore this backup. No existing event was replaced.'));
    });
  }
}
