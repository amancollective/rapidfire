// Your settings, reps, call lists, contacts, sessions and calls, kept in one JSON file (or in
// memory, for the demo).

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
  company: 'Your company',
  callback: '',
  tz: 'America/New_York',
  hours: { from: '09:00', to: '20:00', weekends: false },
  maxLines: 3,
  ringSeconds: 25,
  maxAttempts: 3,
  retryHours: 4,
  abandonLimit: 3,
  recording: { on: false, announce: 'This call may be recorded.' },
  voicemail: 'Hi, this is {rep} from {company}. Sorry I missed you. I\'ll try you again, or you can call me back at {callback}. Thanks!',
  webhook: '',
  twilio: { sid: '', token: null, from: '' },
});

export class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), reps: [], lists: [], contacts: [], dnc: [], sessions: [], dials: [], logs: [], ...(saved ?? {}) };
    this.data.settings = { ...defaultSettings(), ...this.data.settings };
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  rep(id) { return this.find('reps', id, 'rep'); }
  list(id) { return this.find('lists', id, 'list'); }
  contact(id) { return this.find('contacts', id, 'contact'); }
  session(id) { return this.find('sessions', id, 'session'); }
  dial(id) { return this.find('dials', id, 'call'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in rapidfire.json in a folder. Writes are gathered for a second. */
export async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'rapidfire.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}
