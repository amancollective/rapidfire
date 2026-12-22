// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (the Twilio token) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`rapidfire-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Rapidfire doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Rapidfire couldn\'t open a saved token. Was RAPIDFIRE_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON (or text) over HTTP for Twilio and your calendar: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Check it under Settings.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Your settings, reps, call lists, contacts, sessions and calls, kept in one JSON file (or in
// memory, for the demo).

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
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

class Store {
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
async function fileStore(dir, opts = {}) {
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

return { InputError, defaultSettings, Store, fileStore };
})();
mods["when"] = (function () {
// Dates and times in a time zone: yours, or the person you're calling.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["csv"] = (function () {
// Reading a CSV of contacts.

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

return { parseCsv };
})();
mods["twilio"] = (function () {
// Calls through Twilio's REST API, and checking that a webhook really came from Twilio.
// Rapidfire uses three things: starting a call (with answering machine detection running in
// the background), changing a call that's going on (to hang it up or play a message), and the
// TwiML that tells Twilio what to do when a call is answered.
const { request } = mods["http"];

const API = 'https://api.twilio.com/2010-04-01/Accounts';
const xml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/** Twilio for one account: { sid, token, from }. f is fetch. */
function twilio({ sid, token, from }, f = globalThis.fetch) {
  const auth = `Basic ${btoa(`${sid}:${token}`)}`;
  const post = (path, form) => request(f, `${API}/${encodeURIComponent(sid)}${path}`, {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), label: 'Twilio', tries: 1,
    explain: (status, data) => (data?.code === 21215 ? 'Twilio says your account isn\'t allowed to call that country. Turn it on under Voice geographic permissions in Twilio.' : data?.code === 21211 || data?.code === 13223 ? 'Twilio says that phone number isn\'t valid.' : data?.code === 21210 ? 'Twilio says the caller ID number isn\'t one of your Twilio numbers or verified caller IDs.' : data?.message ? `Twilio said: ${data.message}` : ''),
  });
  return {
    /** Starts a call. amd runs answering machine detection in the background and reports to amdCallback. */
    async call({ to, url, statusCallback, timeout = 25, amd = false, amdCallback, record = false, recordingCallback }) {
      const form = { To: to, From: from, Url: url, Method: 'POST', Timeout: String(timeout) };
      if (statusCallback) Object.assign(form, { StatusCallback: statusCallback, StatusCallbackMethod: 'POST' });
      if (amd) Object.assign(form, { MachineDetection: 'DetectMessageEnd', AsyncAmd: 'true', AsyncAmdStatusCallback: amdCallback, AsyncAmdStatusCallbackMethod: 'POST' });
      if (record) Object.assign(form, { Record: 'true', RecordingStatusCallback: recordingCallback, RecordingStatusCallbackMethod: 'POST' });
      const r = await post('/Calls.json', form);
      return { sid: r.sid };
    },
    /** Hangs up a call: cancels it if it's still ringing, ends it if it was answered. */
    async end(callSid, answered) { await post(`/Calls/${encodeURIComponent(callSid)}.json`, { Status: answered ? 'completed' : 'canceled' }); },
    /** Replaces what a call that's going on is doing, with new TwiML. */
    async play(callSid, twiml) { await post(`/Calls/${encodeURIComponent(callSid)}.json`, { Twiml: twiml }); },
  };
}

/**
 * Twilio signs each webhook: HMAC-SHA1 with your auth token, over the full URL (with its query)
 * and then each form field's name and value, sorted by name. See Twilio's "Webhooks security".
 */
async function validTwilio(token, url, params, signature) {
  if (!token || !signature) return false;
  const crypto = await import('node:crypto');
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const want = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(want), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

return { xml, twilio, validTwilio };
})();
mods["core"] = (function () {
// Rapidfire: reps, call lists, the do-not-call list, and calling sessions. A session rings the
// rep's own phone first and keeps them in a conference. Then it dials several people from the
// list at once. The first person to answer joins the rep; the other lines are hung up. Anyone
// else who answers before they can be hung up hears a short message with your company's name
// and number and a way to opt out, and the share of those calls is kept under your limit.
// Also the dashboard's routes, shared by the server and the in-browser demo.
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { local, label, validZone } = mods["when"];
const { parseCsv } = mods["csv"];
const { xml, twilio } = mods["twilio"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const DAY = 864e5;
const OUTCOMES = {
  meeting: { name: 'Meeting booked', talked: true },
  interested: { name: 'Interested', talked: true },
  callback: { name: 'Call back later', talked: true },
  'not-interested': { name: 'Not interested', talked: true },
  'no-conversation': { name: 'No real conversation', talked: false },
  'wrong-number': { name: 'Wrong number', talked: false },
  dnc: { name: 'Asked not to be called', talked: true },
};
const FINAL = ['no-answer', 'busy', 'failed', 'canceled', 'completed', 'abandoned', 'voicemail'];
const LIVE = ['queued', 'ringing'];

/** A phone number in +E.164 form, or null. Numbers with 10 digits are taken as North American. */
function phone(s) {
  const t = String(s ?? '').replace(/[\s().-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(t)) return t;
  if (/^\d{10}$/.test(t)) return `+1${t}`;
  if (/^1\d{10}$/.test(t)) return `+${t}`;
  return null;
}
const fill = (text, v) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

class Rapidfire {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', phoneLine = null, later = (fn, ms) => setTimeout(fn, ms), fetch: f = globalThis.fetch, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), phoneLine, later, fetch: f, demo });
  }
  static async create(opts) { const r = new Rapidfire(opts); r.box = await sealer(opts.secret); return r; }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  url(path) { return `${this.publicUrl}${path}`; }

  /* ------------------------------------------------------------ settings, reps and the line */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 80) || 'Your company';
    if ('callback' in b) { const p = b.callback ? phone(b.callback) : ''; if (b.callback && !p) throw new InputError('Write the callback number with its country code, such as +1 212 555 0100.'); s.callback = p; }
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/New_York or Europe/London.`); s.tz = b.tz; }
    if (b.hours) {
      const ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
      if (!ok(b.hours.from) || !ok(b.hours.to) || b.hours.from >= b.hours.to) throw new InputError('Choose calling hours, with the start before the end.');
      s.hours = { from: b.hours.from, to: b.hours.to, weekends: Boolean(b.hours.weekends) };
    }
    for (const [k, lo, hi] of [['maxLines', 1, 5], ['ringSeconds', 15, 60], ['maxAttempts', 1, 10], ['retryHours', 1, 168]]) {
      if (k in b) { const n = Math.round(Number(b[k])); if (!(n >= lo && n <= hi)) throw new InputError(`Choose a number from ${lo} to ${hi}.`); s[k] = n; }
    }
    if ('abandonLimit' in b) { const n = Number(b.abandonLimit); if (!(n >= 0 && n <= 3)) throw new InputError('Keep the abandoned-call limit at 3 percent or lower.'); s.abandonLimit = n; }
    if (b.recording) s.recording = { on: Boolean(b.recording.on), announce: clean(b.recording.announce, 200) || 'This call may be recorded.' };
    if ('voicemail' in b) s.voicemail = cleanBlock(b.voicemail, 600);
    if ('webhook' in b) { const w = clean(b.webhook, 500); if (w && !/^https:\/\//.test(w)) throw new InputError('The webhook address must start with https://.'); s.webhook = w; }
    if (b.twilio) {
      const t = s.twilio;
      if ('sid' in b.twilio) { const sid = clean(b.twilio.sid, 40); if (sid && !/^AC[0-9a-f]{32}$/.test(sid)) throw new InputError('The account SID starts with AC, followed by 32 letters and numbers.'); t.sid = sid; }
      if (b.twilio.token) t.token = await this.box.seal({ v: String(b.twilio.token).trim() });
      if ('from' in b.twilio) { const p = b.twilio.from ? phone(b.twilio.from) : ''; if (b.twilio.from && !p) throw new InputError('Write your Twilio number with its country code, such as +1 212 555 0100.'); t.from = p; }
    }
    this.store.save();
  }
  async twilioToken() { const t = this.settings.twilio.token; return t ? (await this.box.open(t)).v : ''; }
  async line() {
    if (this.phoneLine) return this.phoneLine;
    const t = this.settings.twilio;
    if (!t.sid || !t.token || !t.from) throw new InputError('Add your Twilio account and number under Settings first.');
    return twilio({ sid: t.sid, token: await this.twilioToken(), from: t.from }, this.fetch);
  }
  saveRep(id, b) {
    const r = id ? this.store.rep(id) : { id: newId('rp_'), key: newSecret(24), active: true, lines: null, createdAt: this.store.iso() };
    if ('name' in b || !id) { r.name = clean(b.name, 60); if (!r.name) throw new InputError('Give the rep a name.'); }
    if ('phone' in b || !id) { r.phone = phone(b.phone); if (!r.phone) throw new InputError('Write the phone Rapidfire rings for this rep, with its country code.'); }
    if ('active' in b) r.active = Boolean(b.active);
    if (!id) { this.data.reps.push(r); this.log('ok', `Added ${r.name}.`); }
    this.store.save();
    return r;
  }
  newKey(id) { this.store.rep(id).key = newSecret(24); this.store.save(); }
  repByKey(key) { const r = this.data.reps.find((x) => x.active && x.key === key); if (!key || !r) throw new InputError('This sign-in link isn\'t working any more. Ask for a new one.', 404); return r; }

  /* ------------------------------------------------------------ lists, contacts and do not call */
  importList(b) {
    const name = clean(b.name, 80);
    if (!name) throw new InputError('Give the list a name.');
    const tz = b.tz || this.settings.tz;
    if (!validZone(tz)) throw new InputError(`"${tz}" isn't a time zone.`);
    const rows = parseCsv(String(b.csv ?? ''));
    if (!rows.length) throw new InputError('The file has no rows under its header.');
    const list = { id: newId('ls_'), name, tz, createdAt: this.store.iso() };
    const r = { added: 0, skipped: [] };
    const seen = new Set();
    rows.forEach((row, i) => {
      const p = phone(row.phone ?? row.mobile ?? row.phone_number ?? row.number);
      const who = clean(row.name ?? [row.first_name, row.last_name].filter(Boolean).join(' '), 80);
      if (!p) { r.skipped.push(`Row ${i + 2}: no phone number Rapidfire can read.`); return; }
      if (seen.has(p)) { r.skipped.push(`Row ${i + 2}: ${p} is in the file twice.`); return; }
      const ctz = clean(row.timezone ?? row.time_zone ?? '', 60);
      if (ctz && !validZone(ctz)) { r.skipped.push(`Row ${i + 2}: "${ctz}" isn't a time zone.`); return; }
      seen.add(p);
      this.data.contacts.push({ id: newId('ct_'), list: list.id, name: who || p, company: clean(row.company ?? row.account ?? row.organization, 80), title: clean(row.title ?? row.job_title, 80), phone: p, tz: ctz || null, notes: cleanBlock(row.notes, 1000), status: this.isDnc(p) ? 'dnc' : 'new', attempts: 0, lastAt: null, callbackAt: null });
      r.added++;
    });
    if (!r.added) throw new InputError(`No one in the file could be added. ${r.skipped.slice(0, 2).join(' ')}`);
    this.data.lists.push(list);
    this.log('ok', `Added the list "${list.name}" with ${r.added} people${r.skipped.length ? `, skipped ${r.skipped.length}` : ''}.`);
    this.store.save();
    return { list, ...r };
  }
  removeList(id) {
    const l = this.store.list(id);
    if (this.data.sessions.some((s) => s.list === id && s.state !== 'ended')) throw new InputError('Someone is calling from this list. End that session first.', 409);
    this.data.contacts = this.data.contacts.filter((c) => c.list !== id);
    this.data.lists = this.data.lists.filter((x) => x !== l);
    this.store.save();
  }
  isDnc(p) { return this.data.dnc.some((x) => x.phone === p); }
  addDnc(p, why) {
    const n = phone(p);
    if (!n) throw new InputError('Write the number with its country code.');
    if (!this.isDnc(n)) this.data.dnc.push({ phone: n, why: clean(why, 120) || 'Added by hand', at: this.store.iso() });
    for (const c of this.data.contacts.filter((x) => x.phone === n)) c.status = 'dnc';
    this.store.save();
  }
  removeDnc(p) { this.data.dnc = this.data.dnc.filter((x) => x.phone !== p); for (const c of this.data.contacts.filter((x) => x.phone === p && x.status === 'dnc')) c.status = c.attempts ? 'called' : 'new'; this.store.save(); }

  /** The share of live-answered calls from a list that were abandoned, over the last 30 days. */
  abandonRate(listId) {
    const since = this.now() - 30 * DAY;
    const live = this.data.dials.filter((d) => d.list === listId && Date.parse(d.startedAt) >= since && (d.status === 'abandoned' || (d.connected && !d.machine)));
    const ab = live.filter((d) => d.status === 'abandoned').length;
    return { live: live.length, abandoned: ab, rate: live.length ? (ab / live.length) * 100 : 0 };
  }
  /** Whether a person can be called now: their local time inside your calling hours. */
  inHours(c, list) {
    const l = local(this.now(), c.tz || list.tz || this.settings.tz);
    const h = this.settings.hours;
    if (!h.weekends && (l.weekday === 0 || l.weekday === 6)) return false;
    return l.time >= h.from && l.time < h.to;
  }
  callable(listId) {
    const list = this.store.list(listId);
    const busy = new Set(this.data.dials.filter((d) => LIVE.includes(d.status) || d.status === 'connected').map((d) => d.contact));
    const s = this.settings, t = this.now();
    return this.data.contacts.filter((c) => c.list === listId && !busy.has(c.id) && !['dnc', 'bad', 'meeting', 'done'].includes(c.status) && !this.isDnc(c.phone) && c.attempts < s.maxAttempts
      && (c.status === 'callback' ? Date.parse(c.callbackAt) <= t : !c.lastAt || t - Date.parse(c.lastAt) >= s.retryHours * 3600e3) && this.inHours(c, list))
      .sort((a, b) => (b.status === 'callback') - (a.status === 'callback') || a.attempts - b.attempts);
  }

  /* ------------------------------------------------------------ sessions */
  /** Starts a calling session: rings the rep's phone, and dials once they answer. */
  async startSession(repId, listId, lines) {
    const rep = this.store.rep(repId);
    const list = this.store.list(listId);
    const s = this.settings;
    if (!rep.active) throw new InputError(`${rep.name} is switched off under Team.`);
    if (!s.callback) throw new InputError('Add your callback number under Settings first. People who answer when no rep is free hear it.');
    if (this.data.sessions.some((x) => x.rep === rep.id && x.state !== 'ended')) throw new InputError(`${rep.name} already has a session going.`, 409);
    const n = Math.max(1, Math.min(Math.round(Number(lines) || 1), s.maxLines));
    const line = await this.line();
    const ses = { id: newId('ss_'), rep: rep.id, list: list.id, lines: n, state: 'calling-rep', paused: false, current: null, batch: [], startedAt: this.store.iso(), endedAt: null, note: '' };
    this.data.sessions.push(ses);
    try {
      ses.repSid = (await line.call({ to: rep.phone, url: this.url(`/twilio/rep?s=${ses.id}`), statusCallback: this.url(`/twilio/rep/status?s=${ses.id}`), timeout: 30 })).sid;
    } catch (e) { ses.state = 'ended'; ses.endedAt = this.store.iso(); ses.note = e.message; this.store.save(); throw new InputError(e.message, 502); }
    this.log('ok', `${rep.name} started calling "${list.name}" on ${n} line${n === 1 ? '' : 's'}.`);
    this.store.save();
    return ses;
  }
  /** The rep picked up: they wait in the session's conference, and dialing starts. */
  repAnswered(sessionId) {
    const ses = this.store.session(sessionId);
    if (ses.state === 'ended') return '<Say>This session has ended.</Say><Hangup/>';
    ses.state = 'ready';
    this.store.save();
    this.later(() => this.dialNext(ses.id).catch((e) => this.log('warn', e.message)), 500);
    return `<Say>You're connected. Rapidfire is dialing.</Say><Dial><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true" waitUrl="">${xml(`rf_${ses.id}`)}</Conference></Dial>`;
  }
  /** The rep's own call ended, or they didn't pick up: the session ends. */
  async repStatus(sessionId, status) {
    const ses = this.store.session(sessionId);
    if (ses.state === 'ended') return;
    if (status === 'completed' || FINAL.includes(status)) await this.endSession(ses.id, ses.state === 'calling-rep' ? `${this.store.rep(ses.rep).name} didn't answer their phone, so the session didn't start.` : 'The rep hung up.');
  }
  linesFor(ses) {
    const ab = this.abandonRate(ses.list);
    // Over the limit, one line at a time: nobody answers without a rep there.
    return ab.live >= 10 && ab.rate >= this.settings.abandonLimit ? 1 : Math.min(ses.lines, this.settings.maxLines);
  }
  /** Dials the next people on the list, on as many lines as the session uses. */
  async dialNext(sessionId) {
    const ses = this.store.session(sessionId);
    if (ses.state !== 'ready' || ses.paused) return [];
    const n = this.linesFor(ses);
    const who = this.callable(ses.list).slice(0, n);
    if (!who.length) { ses.state = 'idle'; ses.note = 'No one on this list can be called right now: everyone has been called, is outside your calling hours, or was called in the last few hours.'; this.store.save(); return []; }
    const line = await this.line();
    const s = this.settings;
    ses.state = 'dialing'; ses.note = n < ses.lines ? `Dialing one line at a time: this list's abandoned calls are at your limit of ${s.abandonLimit}%.` : ''; ses.batch = [];
    const dials = who.map((c) => {
      c.attempts++; c.prevLastAt = c.lastAt; c.lastAt = this.store.iso();
      const d = { id: newId('dl_'), session: ses.id, rep: ses.rep, list: ses.list, contact: c.id, phone: c.phone, status: 'queued', startedAt: this.store.iso(), answeredAt: null, endedAt: null, duration: 0, connected: false, machine: false, answeredBy: null, voicemail: false, outcome: null, notes: '', recordingUrl: null };
      this.data.dials.push(d); ses.batch.push(d.id);
      return d;
    });
    this.store.save();
    await Promise.all(dials.map(async (d) => {
      try {
        d.sid = (await line.call({ to: d.phone, url: this.url(`/twilio/answer?d=${d.id}`), statusCallback: this.url(`/twilio/status?d=${d.id}`), timeout: s.ringSeconds, amd: true, amdCallback: this.url(`/twilio/amd?d=${d.id}`), record: s.recording.on, recordingCallback: this.url(`/twilio/recording?d=${d.id}`) })).sid;
      } catch (e) { d.status = 'failed'; d.error = e.message; d.endedAt = this.store.iso(); this.log('warn', `Couldn't dial ${d.phone}: ${e.message}`); }
    }));
    if (dials.every((d) => d.status === 'failed')) { ses.state = 'ready'; ses.paused = true; ses.note = `Dialing failed: ${dials[0].error}`; }
    this.store.save();
    return dials;
  }
  /** Someone answered one of the lines. The first gets the rep; anyone else gets the message. */
  answer(dialId) {
    const d = this.store.dial(dialId);
    const ses = this.store.session(d.session);
    const s = this.settings;
    d.answeredAt = this.store.iso();
    if (ses.state === 'dialing' && !ses.current && ['queued', 'ringing'].includes(d.status)) {
      d.status = 'connected'; d.connected = true;
      ses.current = d.id; ses.state = 'connected'; ses.voicemail = false;
      this.store.save();
      this.later(() => this.cancelOthers(ses.id).catch((e) => this.log('warn', e.message)), 0);
      return `${s.recording.on ? `<Say>${xml(s.recording.announce)}</Say>` : ''}<Dial><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="false" waitUrl="">${xml(`rf_${ses.id}`)}</Conference></Dial>`;
    }
    d.status = 'abandoned';
    this.log('warn', `${this.contactName(d)} answered while the rep was busy, and heard your message.`);
    this.store.save();
    return this.abandonTwiml(d);
  }
  abandonTwiml(d) {
    const s = this.settings;
    return `<Say>Hello, this is a sales call from ${xml(s.company)}. Sorry, no one is free to talk right now. To reach us, call ${xml(s.callback.split('').join(' '))}.</Say><Gather numDigits="1" timeout="6" action="${xml(this.url(`/twilio/optout?d=${d.id}`))}" method="POST"><Say>To stop calls from ${xml(s.company)}, press 9.</Say></Gather><Hangup/>`;
  }
  optout(dialId, digits) {
    const d = this.store.dial(dialId);
    if (String(digits) !== '9') return '<Hangup/>';
    this.addDnc(d.phone, 'Pressed 9 on the message for answered calls');
    d.optout = true;
    this.log('ok', `${this.contactName(d)} asked not to be called again. Added to your do-not-call list.`);
    this.store.save();
    return `<Say>You won't get calls from ${xml(this.settings.company)} again. Goodbye.</Say><Hangup/>`;
  }
  async cancelOthers(sessionId) {
    const ses = this.store.session(sessionId);
    const line = await this.line();
    for (const id of ses.batch) {
      const d = this.store.dial(id);
      if (id === ses.current || !LIVE.includes(d.status) || !d.sid) continue;
      d.canceling = true;
      await line.end(d.sid, false).catch(() => {});
    }
  }
  /** What answering machine detection decided, in the background. */
  amd(dialId, answeredBy) {
    const d = this.store.dial(dialId);
    d.answeredBy = String(answeredBy ?? '');
    d.machine = /^machine|^fax/.test(d.answeredBy);
    const ses = this.store.session(d.session);
    if (d.machine && ses.current === d.id) ses.voicemail = true;
    this.store.save();
  }
  /** Twilio's report on a call: rang out, busy, failed, or hung up. */
  async status(dialId, callStatus, duration = 0) {
    const d = this.store.dial(dialId);
    const ses = this.store.session(d.session);
    if (callStatus === 'ringing' || callStatus === 'in-progress' || callStatus === 'initiated') { if (d.status === 'queued' && callStatus === 'ringing') { d.status = 'ringing'; this.store.save(); } return; }
    d.endedAt = this.store.iso(); d.duration = Number(duration) || d.duration;
    const c = this.data.contacts.find((x) => x.id === d.contact);
    if (d.connected) {
      d.status = d.voicemail ? 'voicemail' : 'completed';
      if (ses.current === d.id && ses.state === 'connected') { ses.state = 'wrapup'; }
    } else if (d.status !== 'abandoned') {
      d.status = callStatus === 'canceled' || d.canceling ? 'canceled' : callStatus === 'busy' ? 'busy' : callStatus === 'failed' ? 'failed' : 'no-answer';
      // A call hung up because someone else answered first doesn't count as a try.
      if (d.status === 'canceled' && c) { c.attempts = Math.max(0, c.attempts - 1); c.lastAt = c.prevLastAt ?? null; }
      else if (c && c.status === 'new') c.status = 'called';
    }
    if (c && d.status === 'abandoned' && c.status === 'new') c.status = 'called';
    this.store.save();
    if (ses.state === 'dialing' && ses.batch.every((id) => FINAL.includes(this.store.dial(id).status)) && !ses.current) {
      ses.state = 'ready';
      this.store.save();
      this.later(() => this.dialNext(ses.id).catch((e) => this.log('warn', e.message)), 800);
    }
  }
  recording(dialId, url) { const d = this.store.dial(dialId); if (d.connected && !d.machine && /^https:\/\//.test(String(url))) { d.recordingUrl = String(url); this.store.save(); } }

  /** The rep leaves your saved message on the voicemail that answered, and moves on. */
  async dropVoicemail(sessionId) {
    const ses = this.store.session(sessionId);
    const d = ses.current ? this.store.dial(ses.current) : null;
    if (!d || ses.state !== 'connected') throw new InputError('There\'s no call to leave a message on.', 409);
    const rep = this.store.rep(ses.rep), s = this.settings;
    const msg = fill(s.voicemail, { rep: rep.name.split(' ')[0], company: s.company, callback: s.callback.split('').join(' ') });
    d.voicemail = true; d.machine = true; d.outcome = 'voicemail';
    await (await this.line()).play(d.sid, `<Response><Say>${xml(msg)}</Say><Hangup/></Response>`);
    this.finishCall(ses, d);
    this.log('ok', `${rep.name} left a voicemail for ${this.contactName(d)}.`);
    return d;
  }
  /** The rep hangs up on the person they're talking to. */
  async hangUp(sessionId) {
    const ses = this.store.session(sessionId);
    const d = ses.current ? this.store.dial(ses.current) : null;
    if (!d || ses.state !== 'connected') throw new InputError('There\'s no call to hang up.', 409);
    await (await this.line()).end(d.sid, true);
    ses.state = 'wrapup';
    this.store.save();
  }
  /** After the call: what happened, notes, then the next call. */
  async wrapUp(sessionId, b) {
    const ses = this.store.session(sessionId);
    const d = ses.current ? this.store.dial(ses.current) : null;
    if (!d || !['wrapup', 'connected'].includes(ses.state)) throw new InputError('There\'s no call to save.', 409);
    if (!OUTCOMES[b.outcome]) throw new InputError('Choose what happened on the call.');
    if (ses.state === 'connected') await (await this.line()).end(d.sid, true).catch(() => {});
    d.outcome = b.outcome; d.notes = cleanBlock(b.notes, 4000);
    const c = this.data.contacts.find((x) => x.id === d.contact);
    if (c) {
      if (b.outcome === 'dnc') this.addDnc(c.phone, `Asked ${this.store.rep(ses.rep).name} on a call`);
      else if (b.outcome === 'wrong-number') c.status = 'bad';
      else if (b.outcome === 'meeting') c.status = 'meeting';
      else if (b.outcome === 'not-interested' || b.outcome === 'interested') c.status = 'done';
      else if (b.outcome === 'callback') {
        const when = Date.parse(b.callbackAt);
        if (!(when > this.now())) throw new InputError('Choose when to call them back.');
        c.status = 'callback'; c.callbackAt = new Date(when).toISOString(); c.attempts = Math.min(c.attempts, this.settings.maxAttempts - 1);
      } else c.status = 'called';
      if (d.notes) c.notes = [c.notes, `${label(this.now(), this.settings.tz)}: ${d.notes}`].filter(Boolean).join('\n').slice(-4000);
    }
    this.finishCall(ses, d);
    if (b.pause) { ses.paused = true; this.store.save(); }
    this.send(d).catch((e) => this.log('warn', `Couldn't send the call to your webhook: ${e.message}`));
    return d;
  }
  finishCall(ses, d) {
    ses.current = null; ses.voicemail = false; ses.state = 'ready';
    this.store.save();
    if (!ses.paused) this.later(() => this.dialNext(ses.id).catch((e) => this.log('warn', e.message)), 300);
  }
  pause(sessionId, paused) {
    const ses = this.store.session(sessionId);
    ses.paused = Boolean(paused);
    this.store.save();
    if (!ses.paused && ['ready', 'idle'].includes(ses.state)) { ses.state = 'ready'; this.later(() => this.dialNext(ses.id).catch((e) => this.log('warn', e.message)), 0); }
  }
  async endSession(sessionId, why = '') {
    const ses = this.store.session(sessionId);
    if (ses.state === 'ended') return ses;
    const was = ses.state;
    ses.state = 'ended'; ses.endedAt = this.store.iso(); ses.note = why;
    this.store.save();
    let line = null;
    try { line = await this.line(); } catch { /* not set up */ }
    if (line) {
      for (const id of ses.batch) { const d = this.store.dial(id); if (d.sid && (LIVE.includes(d.status) || d.status === 'connected')) await line.end(d.sid, d.status === 'connected').catch(() => {}); }
      if (ses.repSid && was !== 'calling-rep') await line.end(ses.repSid, true).catch(() => {});
      else if (ses.repSid) await line.end(ses.repSid, false).catch(() => {});
    }
    this.log('ok', `${this.store.rep(ses.rep).name}'s session ended.${why ? ` ${why}` : ''}`);
    return ses;
  }
  contactName(d) { const c = this.data.contacts.find((x) => x.id === d.contact); return c ? c.name : d.phone; }
  /** Sends a finished call to your webhook, for your CRM (through Zapier, Make or your own code). */
  async send(d) {
    const url = this.settings.webhook;
    if (!url || this.demo) return;
    const c = this.data.contacts.find((x) => x.id === d.contact) ?? {};
    const body = { event: 'call', id: d.id, rep: this.store.rep(d.rep).name, list: this.data.lists.find((l) => l.id === d.list)?.name ?? '', name: c.name, company: c.company, title: c.title, phone: d.phone, outcome: d.outcome, outcomeName: OUTCOMES[d.outcome]?.name ?? 'Voicemail', notes: d.notes, startedAt: d.startedAt, answeredAt: d.answeredAt, seconds: d.duration, recordingUrl: d.recordingUrl, callbackAt: c.status === 'callback' ? c.callbackAt : null };
    const res = await this.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`it answered ${res.status}`);
  }

  /* ------------------------------------------------------------ stats and views */
  stats(from, to) {
    const reps = this.data.reps.map((r) => {
      const ds = this.data.dials.filter((d) => d.rep === r.id && Date.parse(d.startedAt) >= from && Date.parse(d.startedAt) < to);
      const talks = ds.filter((d) => d.connected && !d.machine && OUTCOMES[d.outcome]?.talked);
      return { id: r.id, name: r.name, dials: ds.length, conversations: talks.length, meetings: ds.filter((d) => d.outcome === 'meeting').length, voicemails: ds.filter((d) => d.voicemail).length, minutes: Math.round(talks.reduce((a, d) => a + d.duration, 0) / 60) };
    });
    return reps.sort((a, b) => b.conversations - a.conversations);
  }
  sessionView(ses) {
    const rep = this.store.rep(ses.rep), list = this.data.lists.find((l) => l.id === ses.list);
    const line = (d) => { const c = this.data.contacts.find((x) => x.id === d.contact) ?? {}; return { id: d.id, name: c.name ?? d.phone, company: c.company ?? '', title: c.title ?? '', phone: d.phone, notes: c.notes ?? '', attempts: c.attempts ?? 0, status: d.status, machine: d.machine, answeredBy: d.answeredBy, startedAt: d.startedAt, answeredAt: d.answeredAt }; };
    const mine = this.data.dials.filter((d) => d.session === ses.id);
    return { ...ses, repName: rep.name, listName: list?.name ?? '', linesNow: this.linesFor(ses), lineList: ses.batch.map((id) => line(this.store.dial(id))), call: ses.current ? line(this.store.dial(ses.current)) : null,
      counts: { dialed: mine.length, conversations: mine.filter((d) => d.connected && !d.machine && OUTCOMES[d.outcome]?.talked).length, voicemails: mine.filter((d) => d.voicemail).length, abandoned: mine.filter((d) => d.status === 'abandoned').length } };
  }
  state(who) {
    const s = this.settings, today = local(this.now(), s.tz).date;
    const lists = this.data.lists.map((l) => { const cs = this.data.contacts.filter((c) => c.list === l.id); return { ...l, total: cs.length, callable: this.callable(l.id).length, done: cs.filter((c) => ['meeting', 'done', 'bad', 'dnc'].includes(c.status)).length, meetings: cs.filter((c) => c.status === 'meeting').length, abandon: this.abandonRate(l.id) }; });
    const admin = who.role === 'admin';
    return {
      demo: this.demo, who: admin ? { role: 'admin' } : { role: 'rep', rep: who.rep, name: this.store.rep(who.rep).name }, now: this.now(), today, outcomes: OUTCOMES,
      settings: admin ? { ...s, twilio: { sid: s.twilio.sid, from: s.twilio.from, token: Boolean(s.twilio.token) } } : { company: s.company, tz: s.tz, maxLines: s.maxLines, hours: s.hours, recording: { on: s.recording.on } },
      reps: this.data.reps.filter((r) => admin || r.id === who.rep).map((r) => ({ id: r.id, name: r.name, phone: r.phone, active: r.active, signIn: admin ? this.url(`/in/${r.key}`) : undefined })),
      lists, publicUrl: this.publicUrl,
      sessions: this.data.sessions.filter((x) => x.state !== 'ended' && (admin || x.rep === who.rep)).map((x) => this.sessionView(x)),
      week: { stats: this.stats(this.now() - 7 * DAY, this.now() + 1) },
      dnc: admin ? this.data.dnc.slice().reverse() : [], logs: admin ? this.data.logs.slice(0, 200) : [],
    };
  }
  calls(who, q = {}) {
    const admin = who.role === 'admin';
    const out = this.data.dials.filter((d) => (admin || d.rep === who.rep) && (!q.rep || d.rep === q.rep) && (!q.list || d.list === q.list) && (!q.talked || (d.connected && !d.machine))).slice().reverse().slice(0, Number(q.limit) || 300);
    return out.map((d) => { const c = this.data.contacts.find((x) => x.id === d.contact) ?? {}; return { id: d.id, when: label(Date.parse(d.startedAt), this.settings.tz), startedAt: d.startedAt, rep: this.data.reps.find((r) => r.id === d.rep)?.name ?? '', name: c.name ?? d.phone, company: c.company ?? '', phone: d.phone, status: d.status, outcome: d.outcome, outcomeName: d.outcome === 'voicemail' ? 'Voicemail left' : OUTCOMES[d.outcome]?.name ?? '', notes: d.notes, seconds: d.duration, recordingUrl: d.recordingUrl }; });
  }
  contacts(listId) { this.store.list(listId); return this.data.contacts.filter((c) => c.list === listId).map((c) => ({ ...c, prevLastAt: undefined })); }
}

/** The dashboard's routes. who is { role: 'admin' } or { role: 'rep', rep }. */
async function dashboard(r, method, path, body = {}, who = { role: 'admin' }) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...r.state(who), ...extra });
  const admin = who.role === 'admin';
  const mustAdmin = () => { if (!admin) throw new InputError('Only the account owner can change that.', 403); };
  const mySession = (id) => { const s = r.store.session(id); if (!admin && s.rep !== who.rep) throw new InputError('That isn\'t your session.', 403); return s; };
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { mustAdmin(); await r.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/reps' && method === 'POST') { mustAdmin(); const x = r.saveRep(null, body); return st({ message: `Added ${x.name}. Send them their sign-in link.` }); }
    if ((m = path.match(/^\/api\/reps\/(rp_[a-z0-9]+)(\/link)?$/)) && method === 'POST') { mustAdmin(); if (m[2]) { r.newKey(m[1]); return st({ message: 'Made a new sign-in link. The old one no longer works.' }); } r.saveRep(m[1], body); return st({ message: 'Saved.' }); }
    if (path === '/api/lists' && method === 'POST') { mustAdmin(); const x = r.importList(body); return st({ list: x.list.id, message: `Added ${x.added} people to "${x.list.name}".${x.skipped.length ? ` Skipped ${x.skipped.length}: ${x.skipped.slice(0, 2).join(' ')}` : ''}` }); }
    if ((m = path.match(/^\/api\/lists\/(ls_[a-z0-9]+)$/))) {
      if (method === 'GET') return ok({ contacts: r.contacts(m[1]) });
      if (method === 'DELETE') { mustAdmin(); r.removeList(m[1]); return st({ message: 'Removed the list.' }); }
    }
    if (path === '/api/dnc' && method === 'POST') { mustAdmin(); const nums = String(body.phones ?? '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean); for (const p of nums) r.addDnc(p, body.why); return st({ message: `Added ${nums.length} number${nums.length === 1 ? '' : 's'}. Rapidfire won't call them.` }); }
    if (path === '/api/dnc/remove' && method === 'POST') { mustAdmin(); r.removeDnc(body.phone); return st({ message: 'Removed from the do-not-call list.' }); }
    if (path === '/api/calls' && method === 'POST') return ok({ calls: r.calls(who, body) });
    if (path === '/api/sessions' && method === 'POST') {
      const rep = admin ? body.rep : who.rep;
      if (!rep) throw new InputError('Choose whose phone to ring.');
      const s = await r.startSession(rep, body.list, body.lines);
      return st({ session: s.id, message: `Calling ${r.store.rep(rep).name}'s phone. Answer it to start.` });
    }
    if ((m = path.match(/^\/api\/sessions\/(ss_[a-z0-9]+)\/(voicemail|hangup|wrapup|pause|resume|end)$/)) && method === 'POST') {
      const s = mySession(m[1]);
      if (m[2] === 'voicemail') { const d = await r.dropVoicemail(s.id); return st({ message: `Leaving your message for ${r.contactName(d)}. Dialing the next people.` }); }
      if (m[2] === 'hangup') { await r.hangUp(s.id); return st({ message: 'Hung up. Save what happened.' }); }
      if (m[2] === 'wrapup') { await r.wrapUp(s.id, body); return st({ message: body.pause ? 'Saved. Paused.' : 'Saved. Dialing the next people.' }); }
      if (m[2] === 'pause' || m[2] === 'resume') { r.pause(s.id, m[2] === 'pause'); return st({ message: m[2] === 'pause' ? 'Paused after this call.' : 'Dialing again.' }); }
      await r.endSession(s.id, 'Ended from the dashboard.'); return st({ message: 'Session ended.' });
    }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { OUTCOMES, phone, Rapidfire, dashboard };
})();
mods["sim"] = (function () {
// The demo: a made-up software company with four reps, a call list and a week of calls. A fake
// phone line stands in for Twilio and answers calls the way people do: most ring out, some go
// to voicemail, a few pick up. Used by the in-browser demo and the tests. Nothing is dialed.

const DEMO_NOW = Date.parse('2026-12-16T15:20:00Z'); // a Wednesday, 10:20 in New York

const FIRST = ['Dana', 'Priya', 'Marcus', 'Elena', 'Tom', 'Grace', 'Omar', 'Hannah', 'Luis', 'Mei', 'Sam', 'Nora', 'Victor', 'Aisha', 'Ben', 'Carla', 'Derek', 'Fatima', 'Gus', 'Ivy', 'Jamal', 'Kira', 'Leo', 'Maria', 'Nate', 'Olga', 'Paul', 'Rosa', 'Sean', 'Tara', 'Uma', 'Wes', 'Yara', 'Zack', 'Abby', 'Cole'];
const LAST = ['Ortiz', 'Nair', 'Bell', 'Rossi', 'Walsh', 'Kim', 'Haddad', 'Berg', 'Mendez', 'Wong', 'Price', 'Quinn', 'Silva', 'Khan', 'Doyle', 'Reyes', 'Fox', 'Ali', 'Moreau', 'Stone', 'Brooks', 'Sato', 'Grant', 'Lopez', 'Hale', 'Petrov', 'Dunn', 'Vega', 'Burke', 'Shah', 'Iyer', 'Lund', 'Aziz', 'Cruz', 'Park', 'Reid'];
const CO = ['Halcyon Freight', 'Lumen Dental', 'Ridgeway Roofing', 'Bluebird Cafe', 'Northgate Plumbing', 'Cedar Hill Vets', 'Harbor Fitness', 'Maple Street Bakery', 'Summit Electric', 'Juniper Florists', 'Ironwood Auto', 'Brightside Tutoring', 'Oakline Movers', 'Pinecrest Clinic', 'Riverbend Dental', 'Copperleaf Salon', 'Westfield Glass', 'Lakeshore Realty', 'Granite Landscaping', 'Willow Physio', 'Redwood HVAC', 'Silverline Cleaners', 'Foxglove Studio', 'Keystone Pest', 'Meadow Pharmacy', 'Anchor Marine', 'Hillside Daycare', 'Saffron Kitchen', 'Bayview Optical', 'Evergreen Lawn', 'Ember Coffee', 'Atlas Storage', 'Birch Chiropractic', 'Crescent Yoga', 'Driftwood Inn', 'Elm Street Books'];
/** What happens when each demo number is called: 'human', 'machine', 'none' (rings out) or 'busy'. */
const fateOf = (p) => { const n = Number(String(p).slice(-2)); return n % 8 === 1 ? 'human' : n % 4 === 3 ? 'machine' : n % 13 === 0 ? 'busy' : 'none'; };
const contactCsv = (n, offset = 0) => 'name,company,title,phone,notes\n' + Array.from({ length: n }, (_, i) => {
  const k = (i + offset) % 36;
  return `${FIRST[k]} ${LAST[k]},${CO[k]},Owner,+1 212 555 01${String(i + offset).padStart(2, '0')},${i % 5 === 0 ? 'Downloaded the scheduling guide' : ''}`;
}).join('\n');

/**
 * A pretend phone line with the same calls as Rapidfire's Twilio line. It answers by calling
 * Rapidfire's own webhook handlers, on the schedule you give it (real time in the demo, a
 * queue in the tests). speed shortens every wait.
 */
function fakeLine(getCore, { schedule = (fn, ms) => setTimeout(fn, ms), fate = fateOf, speed = 1 } = {}) {
  const calls = new Map();
  let n = 0;
  const later = (ms, fn) => schedule(() => Promise.resolve().then(fn).catch((e) => console.error(e)), ms * speed);
  const idOf = (url, k) => new URL(url).searchParams.get(k);
  const line = {
    calls,
    async call(p) {
      const sid = `CA${String(++n).padStart(32, '0')}`;
      const c = { sid, ...p, state: 'ringing', answeredAt: null };
      calls.set(sid, c);
      const r = getCore();
      const s = idOf(p.url, 's'), d = idOf(p.url, 'd');
      if (s) { later(1200, () => { if (c.state !== 'ringing') return; c.state = 'answered'; c.answeredAt = r.now(); r.repAnswered(s); }); return { sid }; }
      const f = fate(p.to);
      later(300, () => { if (c.state === 'ringing') return r.status(d, 'ringing'); });
      if (f === 'busy') later(1500, () => { if (c.state !== 'ringing') return; c.state = 'ended'; return r.status(d, 'busy'); });
      else if (f === 'none') later(Math.min(p.timeout, 9) * 1000, () => { if (c.state !== 'ringing') return; c.state = 'ended'; return r.status(d, 'no-answer'); });
      else {
        const t = f === 'human' ? 2500 + (Number(p.to.slice(-1)) % 3) * 900 : 3200;
        later(t, () => {
          if (c.state !== 'ringing') return;
          c.state = 'answered'; c.answeredAt = r.now();
          const twiml = r.answer(d);
          if (!twiml.includes('<Conference')) later(5000, () => line.hangUp(sid));
          later(f === 'human' ? 1800 : 4500, () => { if (c.state === 'answered') r.amd(d, f === 'human' ? 'human' : 'machine_end_beep'); });
        });
      }
      return { sid };
    },
    async end(sid) { const c = calls.get(sid); if (c && c.state !== 'ended') later(150, () => line.hangUp(sid)); },
    async play(sid) { const c = calls.get(sid); if (c && c.state !== 'ended') later(2500, () => line.hangUp(sid)); },
    /** The call ends, from either side. */
    async hangUp(sid) {
      const c = calls.get(sid);
      if (!c || c.state === 'ended') return;
      const answered = c.state === 'answered';
      c.state = 'ended';
      const r = getCore(), s = idOf(c.url, 's'), d = idOf(c.url, 'd');
      if (s) return r.repStatus(s, 'completed');
      return r.status(d, answered ? 'completed' : 'canceled', answered ? Math.round((r.now() - c.answeredAt) / 1000) : 0);
    },
  };
  return line;
}

const T = (iso) => Date.parse(iso);
/** The demo company: settings, four reps, a list to call today and last week's calls. */
async function demoSetup(r) {
  await r.saveSettings({ company: 'Tallgrass Scheduling', callback: '+1 212 555 0100', tz: 'America/New_York', maxLines: 3, recording: { on: false, announce: 'This call may be recorded.' } });
  const reps = ['Alex Kim', 'Jordan Lee', 'Casey Morgan', 'Riley Chen'].map((name, i) => r.saveRep(null, { name, phone: `+1 212 555 01${90 + i}` }));
  const old = r.importList({ name: 'Webinar sign-ups, November', csv: contactCsv(36, 36).replace(/555 01(\d\d)/g, (m, x) => `555 02${x}`) });
  // Last week's calls, written straight into the history.
  const want = { [reps[0].id]: 46, [reps[1].id]: 38, [reps[2].id]: 31, [reps[3].id]: 24 };
  const outs = ['interested', 'not-interested', 'callback', 'not-interested', 'meeting', 'not-interested', 'interested', 'callback'];
  let k = 0;
  const contacts = r.data.contacts.filter((c) => c.list === old.list.id);
  for (const rep of reps) {
    for (let i = 0; i < want[rep.id] * 5; i++) {
      const day = Math.floor(i / (want[rep.id] * 5 / 6));
      const start = T('2026-12-10T14:00:00Z') + day * 864e5 + (i % 40) * 9 * 60e3 + reps.indexOf(rep) * 37e3;
      if (start > r.now() - 3600e3) break;
      const talked = i % 5 === 0, vm = i % 5 === 1 || i % 5 === 2;
      const c = contacts[(k++) % contacts.length];
      const outcome = talked ? outs[(i / 5) % outs.length] : vm ? 'voicemail' : null;
      r.data.dials.push({ id: `dl_demo${k}`, session: 'ss_demo', rep: rep.id, list: old.list.id, contact: c.id, phone: c.phone, status: talked ? 'completed' : vm ? 'voicemail' : i % 9 === 3 ? 'busy' : 'no-answer', startedAt: new Date(start).toISOString(), answeredAt: talked || vm ? new Date(start + 9e3).toISOString() : null, endedAt: new Date(start + (talked ? 240e3 : 30e3)).toISOString(), duration: talked ? 120 + (i * 37) % 420 : vm ? 28 : 0, connected: talked || vm, machine: vm, answeredBy: vm ? 'machine_end_beep' : talked ? 'human' : null, voicemail: vm, outcome, notes: outcome === 'meeting' ? 'Booked a demo with the owner.' : '', recordingUrl: null });
      if (outcome === 'meeting') c.status = 'meeting'; else if (c.status === 'new') c.status = 'called';
      c.attempts = Math.min(3, c.attempts + 1); c.lastAt = new Date(start).toISOString();
    }
  }
  r.data.dials.push({ id: 'dl_demo_ab', session: 'ss_demo', rep: reps[1].id, list: old.list.id, contact: contacts[3].id, phone: contacts[3].phone, status: 'abandoned', startedAt: '2026-12-11T15:12:00.000Z', answeredAt: '2026-12-11T15:12:09.000Z', endedAt: '2026-12-11T15:12:21.000Z', duration: 12, connected: false, machine: false, answeredBy: 'human', voicemail: false, outcome: null, notes: '', recordingUrl: null });
  r.addDnc('+1 212 555 0230', 'Asked Jordan Lee on a call');
  const today = r.importList({ name: 'Dental and health clinics, New York', csv: contactCsv(36) });
  r.store.save();
  r.log('ok', 'Demo set up: Tallgrass Scheduling, with 4 reps.');
  return { reps, list: today.list };
}

return { DEMO_NOW, fateOf, fakeLine, demoSetup };
})();
window.RapidfireEngine = mods;
})();
