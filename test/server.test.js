import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer } from '../server.mjs';
import { DEMO_NOW } from '../src/sim.js';

const TOKEN = 'twilio-auth-token';
const sign = (url, params) => crypto.createHmac('sha1', TOKEN).update(url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');

test('owner and rep sign-in, Twilio\'s signed requests, and the TwiML for a call', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapidfire-'));
  const calls = [];
  const phoneLine = { call: async (p) => { calls.push(p); return { sid: `CA${calls.length}` }; }, end: async () => {}, play: async () => {} };
  const server = await createServer({ env: { RAPIDFIRE_PASSWORD: 'correct horse', RAPIDFIRE_PUBLIC_URL: 'https://dial.example' }, dataDir: dir, log: () => {}, now: () => DEMO_NOW, phoneLine });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Rapidfire': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* xml */ }
    return { status: res.status, data, headers: res.headers };
  };
  const twilioPost = async (p, params, good = true) => {
    const url = `https://dial.example${p}`;
    return call('POST', p, new URLSearchParams(params).toString(), { 'X-Twilio-Signature': good ? sign(url, params) : 'bad' });
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    assert.equal((await call('POST', '/api/settings', { company: 'Fern Software', callback: '+1 212 555 0100', twilio: { sid: 'AC' + 'a'.repeat(32), token: TOKEN, from: '+12125550199' } })).status, 200);
    const st = (await call('POST', '/api/reps', { name: 'Ola Berg', phone: '212 555 0177' })).data;
    const rep = st.reps[0];
    assert.match(rep.signIn, /^https:\/\/dial\.example\/in\/[\w-]{20,}$/);
    const list = (await call('POST', '/api/lists', { name: 'Clinics', csv: 'name,phone\nAna Lim,212 555 0150\nBo Ng,212 555 0151\n' })).data.list;
    const ses = (await call('POST', '/api/sessions', { rep: rep.id, list, lines: 2 })).data.session;
    assert.equal(calls[0].to, '+12125550177');
    // Requests not signed by Twilio are turned away.
    assert.equal((await twilioPost(`/twilio/rep?s=${ses}`, { CallStatus: 'in-progress' }, false)).status, 403);
    const repTwiml = await twilioPost(`/twilio/rep?s=${ses}`, { CallStatus: 'in-progress' });
    assert.match(repTwiml.data, /<Conference beep="false"[^>]*>rf_ss_/);
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(calls.length, 3, 'two lines dialed');
    const [a, b] = calls.slice(1).map((c) => new URL(c.url).searchParams.get('d'));
    const first = await twilioPost(`/twilio/answer?d=${a}`, { CallStatus: 'in-progress' });
    assert.match(first.data, /<Conference/);
    const second = await twilioPost(`/twilio/answer?d=${b}`, { CallStatus: 'in-progress' });
    assert.match(second.data, /sales call from Fern Software/);
    assert.match((await twilioPost(`/twilio/optout?d=${b}`, { Digits: '9' })).data, /won't get calls/);
    assert.equal((await twilioPost('/twilio/answer?d=dl_nothere', {})).data.includes('<Hangup/>'), true);
    // A rep signs in with their own link, and only sees their own things.
    const owner = cookie;
    cookie = '';
    const inRes = await call('GET', new URL(rep.signIn).pathname);
    assert.equal(inRes.status, 303);
    const mine = (await call('GET', '/api/state')).data;
    assert.equal(mine.who.role, 'rep');
    assert.equal(mine.sessions.length, 1);
    assert.equal((await call('POST', '/api/settings', { company: 'X' })).status, 403);
    // A new link signs the rep out.
    const repCookie = cookie;
    cookie = owner;
    await call('POST', `/api/reps/${rep.id}/link`, {});
    cookie = repCookie;
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('GET', '/in/not-a-real-link-at-all-123')).status, 404);
  } finally {
    server.close();
  }
});
