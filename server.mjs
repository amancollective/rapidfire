// Runs Rapidfire.
//   /app/                        the dashboard: sessions, call lists, calls, team, settings
//   /in/<link>                   a rep's own sign-in link
//   /twilio/...                  where Twilio reports on calls (each request is checked)
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   RAPIDFIRE_PASSWORD           the owner's dashboard password (needed when not on your own computer)
//   RAPIDFIRE_SECRET             seals the Twilio token, and signs sign-ins. Keep it safe.
//   RAPIDFIRE_PUBLIC_URL         the https address of this server, exactly as Twilio calls it
//   RAPIDFIRE_DATA_DIR           where everything is kept (default ./data)
//   RAPIDFIRE_TRUST_PROXY        set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Rapidfire, dashboard } from './src/core.js';
import { validTwilio } from './src/twilio.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self' https://api.twilio.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, phoneLine } = {}) {
  const dir = dataDir ?? env.RAPIDFIRE_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.RAPIDFIRE_PASSWORD || '';
  const trustProxy = env.RAPIDFIRE_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const keyVersion = (key) => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.RAPIDFIRE_PUBLIC_URL || '').replace(/\/$/, '');
  const rapidfire = await Rapidfire.create({ store, secret: secret.toString('base64'), now, publicUrl, phoneLine, fetch: f, log: (level, text) => { if (level !== 'ok') log(text); } });

  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  /** Who's signed in: the owner, a rep, or nobody. */
  const whoIs = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'admin' && password && ses.version === version) return { role: 'admin' };
    if (String(ses?.who ?? '').startsWith('rep:')) {
      const rep = rapidfire.data.reps.find((r) => `rep:${r.id}` === ses.who);
      if (rep && rep.active && ses.version === keyVersion(rep.key)) return { role: 'rep', rep: rep.id };
    }
    if (!password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy)) return { role: 'admin' };
    return null;
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 5e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));
  const twiml = (res, inner) => { res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' }); res.end(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`); };

  /** Twilio's requests: checked against your Twilio auth token, then handed to Rapidfire. */
  async function fromTwilio(req, res, url) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const p = await readForm(req);
    const token = await rapidfire.twilioToken().catch(() => '');
    if (!publicUrl || !(await validTwilio(token, `${publicUrl}${url.pathname}${url.search}`, p, req.headers['x-twilio-signature']))) {
      log('Turned away a request that wasn\'t signed by your Twilio account. Check RAPIDFIRE_PUBLIC_URL matches the address in Twilio.');
      res.writeHead(403); return res.end();
    }
    const s = url.searchParams.get('s') ?? '', d = url.searchParams.get('d') ?? '';
    try {
      switch (url.pathname) {
        case '/twilio/rep': return twiml(res, rapidfire.repAnswered(s));
        case '/twilio/rep/status': await rapidfire.repStatus(s, p.CallStatus); return twiml(res, '');
        case '/twilio/answer': return twiml(res, rapidfire.answer(d));
        case '/twilio/status': await rapidfire.status(d, p.CallStatus, p.CallDuration); return twiml(res, '');
        case '/twilio/amd': rapidfire.amd(d, p.AnsweredBy); return twiml(res, '');
        case '/twilio/recording': if (p.RecordingStatus === 'completed') rapidfire.recording(d, p.RecordingUrl); return twiml(res, '');
        case '/twilio/optout': return twiml(res, rapidfire.optout(d, p.Digits));
        default: res.writeHead(404); return res.end();
      }
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return twiml(res, '<Hangup/>');
    }
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-rapidfire'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right. Reps sign in with their own link.' : 'Set RAPIDFIRE_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('admin', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    const who = whoIs(req);
    if (!who) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-rapidfire'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req);
    const r = await dashboard(rapidfire, method, route, body, who);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (url.pathname.startsWith('/twilio/')) return await fromTwilio(req, res, url);
      if ((m = url.pathname.match(/^\/in\/([A-Za-z0-9_-]{20,60})$/)) && req.method === 'GET') {
        if (!loginLimit.take(remoteOf(req))) { res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Too many tries. Wait 15 minutes.'); }
        let rep;
        try { rep = rapidfire.repByKey(m[1]); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('This sign-in link isn\'t working any more. Ask for a new one.'); }
        res.writeHead(303, { Location: '/app/', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': sessionCookie(auth.make(`rep:${rep.id}`, keyVersion(rep.key)), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
        return res.end();
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, rapidfire, password });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Rapidfire is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No RAPIDFIRE_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.RAPIDFIRE_PUBLIC_URL) console.log('  No RAPIDFIRE_PUBLIC_URL set, so Twilio can\'t reach Rapidfire and no calls can be made.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
