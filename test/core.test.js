import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo } from './helpers.js';
import { phone, dashboard } from '../src/core.js';
import { twilio } from '../src/twilio.js';

const human = (p) => (p.endsWith('0100') ? 'human' : 'none');

test('a session rings the rep first, then dials, and the first person to answer gets the rep', async () => {
  const { r, line, run, reps, list, view } = await demo({ fate: human });
  const s = await r.startSession(reps[0].id, list.id, 3);
  assert.equal(s.state, 'calling-rep');
  assert.deepEqual([...line.calls.values()].map((c) => c.to), [reps[0].phone]);
  await run(1300);
  assert.equal(view(s.id).state, 'ready');
  await run(600);
  const v = view(s.id);
  assert.equal(v.state, 'dialing');
  assert.equal(v.lineList.length, 3);
  const calls = [...line.calls.values()].slice(1);
  assert.ok(calls.every((c) => c.amd && c.timeout === 25 && c.url.startsWith('https://dial.example/twilio/answer?d=')));
  await run(3000); // 0100 answers at 2.5 s and gets the rep
  const w = view(s.id);
  assert.equal(w.state, 'connected');
  assert.equal(w.call.phone, '+12125550100');
  await run(500);
  const others = w.lineList.filter((l) => l.phone !== '+12125550100');
  assert.ok(others.every((l) => r.store.dial(l.id).status === 'canceled'), 'the other lines are hung up');
  assert.ok(others.every((l) => r.data.contacts.find((c) => c.phone === l.phone).attempts === 0), 'a line hung up early isn\'t counted as a try');
  // Wrap up: a meeting.
  await r.hangUp(s.id);
  await run(300);
  assert.equal(view(s.id).state, 'wrapup');
  await r.wrapUp(s.id, { outcome: 'meeting', notes: 'Demo on Tuesday at 2' });
  const c = r.data.contacts.find((x) => x.phone === '+12125550100');
  assert.equal(c.status, 'meeting');
  assert.match(c.notes, /Demo on Tuesday at 2/);
  await run(400);
  assert.equal(view(s.id).state, 'dialing');
  assert.ok(!view(s.id).lineList.some((l) => l.phone === '+12125550100'), 'a booked meeting isn\'t called again');
});

test('someone who answers while the rep is busy hears who called and can opt out, and the rate is kept under the limit', async () => {
  const { r, run, reps, list, view } = await demo({ fate: (p) => (p.endsWith('00') || p.endsWith('01') ? 'human' : 'none') });
  r.settings.callback = '+12125550100';
  const s = await r.startSession(reps[1].id, list.id, 2);
  await run(1900);
  const [a, b] = view(s.id).lineList;
  const first = r.answer(a.id);
  assert.match(first, /<Conference/);
  const second = r.answer(b.id);
  assert.match(second, /sales call from Tallgrass Scheduling/);
  assert.match(second, /\+ 1 2 1 2 5 5 5 0 1 0 0/);
  assert.match(second, /press 9/);
  assert.equal(r.store.dial(b.id).status, 'abandoned');
  assert.match(r.optout(b.id, '9'), /won't get calls/);
  assert.ok(r.isDnc(b.phone));
  assert.equal(r.data.contacts.find((c) => c.phone === b.phone).status, 'dnc');
  assert.ok(!r.callable(list.id).some((c) => c.phone === b.phone));
  // Over the limit, the list is dialed one line at a time.
  const rate = r.abandonRate(list.id);
  assert.equal(rate.abandoned, 1);
  for (let i = 0; i < 12; i++) r.data.dials.push({ id: `dl_x${i}`, list: list.id, status: i < 2 ? 'abandoned' : 'completed', connected: i >= 2, machine: false, startedAt: new Date(r.now()).toISOString() });
  assert.ok(r.abandonRate(list.id).rate >= 3);
  assert.equal(r.linesFor(r.store.session(s.id)), 1);
});

test('calling hours, do not call, tries and time zones decide who is dialed', async () => {
  const { r, list, clock } = await demo();
  const n = r.callable(list.id).length;
  assert.equal(n, 36);
  const c = r.data.contacts.find((x) => x.list === list.id && x.status === 'new');
  c.tz = 'America/Los_Angeles'; // 7:20 AM there
  assert.equal(r.callable(list.id).length, n - 1);
  clock.t = Date.parse('2026-12-19T16:00:00Z'); // Saturday
  assert.equal(r.callable(list.id).length, 0);
  r.settings.hours.weekends = true;
  assert.ok(r.callable(list.id).length > 0);
  clock.t = Date.parse('2026-12-17T02:00:00Z'); // 9 PM in New York, 6 PM in Los Angeles
  assert.deepEqual(r.callable(list.id).map((x) => x.id), [c.id]);
});

test('voicemail drop leaves your message and moves on', async () => {
  const { r, line, run, reps, list, view } = await demo({ fate: (p) => (p.endsWith('01') ? 'machine' : 'none') });
  const s = await r.startSession(reps[0].id, list.id, 3);
  await run(1900 + 3300);
  assert.equal(view(s.id).state, 'connected');
  await run(4600);
  assert.equal(view(s.id).voicemail, true);
  let played = null;
  const orig = line.play;
  line.play = async (sid, twiml) => { played = twiml; return orig(sid, twiml); };
  const d = await r.dropVoicemail(s.id);
  assert.match(played, /Hi, this is Alex from Tallgrass Scheduling/);
  assert.equal(d.outcome, 'voicemail');
  await run(400);
  assert.equal(view(s.id).state, 'dialing');
  await run(3000);
  assert.equal(r.store.dial(d.id).status, 'voicemail');
});

test('a session needs a callback number and the rep on the phone; hanging up ends it', async () => {
  const { r, run, reps, list, view } = await demo({ fate: () => 'none' });
  r.settings.callback = '';
  await assert.rejects(r.startSession(reps[0].id, list.id, 3), /callback number/);
  r.settings.callback = '+12125550100';
  const s = await r.startSession(reps[0].id, list.id, 9);
  assert.equal(s.lines, 3, 'never more lines than your limit');
  await assert.rejects(r.startSession(reps[0].id, list.id, 1), /already has a session/);
  await run(2000);
  assert.equal(view(s.id).state, 'dialing');
  await r.repStatus(s.id, 'completed');
  assert.equal(r.store.session(s.id).state, 'ended');
  await run(500);
  assert.ok(view(s.id).lineList.every((l) => r.store.dial(l.id).status === 'canceled'));
});

test('importing a list, and phone numbers', async () => {
  const { r } = await demo();
  assert.equal(phone('(212) 555-0142'), '+12125550142');
  assert.equal(phone('+44 20 7946 0958'), '+442079460958');
  assert.equal(phone('555-0142'), null);
  const x = r.importList({ name: 'Test', csv: 'First Name,Last Name,Company,Phone,Time zone\nAna,Lim,Ace,212 555 0150,\nBo,Ng,Bee,212 555 0150,\nCy,Ox,Cee,12,\nDi,Po,Dee,2125550151,Mars/Base\nEd,Wu,Eff,+1 212 555 0230,America/Chicago\n' });
  assert.equal(x.added, 2);
  assert.deepEqual(x.skipped.map((s) => s.slice(0, 6)), ['Row 3:', 'Row 4:', 'Row 5:']);
  const ed = r.data.contacts.find((c) => c.list === x.list.id && c.name === 'Ed Wu');
  assert.equal(ed.status, 'dnc', 'already on the do-not-call list');
  assert.equal(ed.tz, 'America/Chicago');
});

test('reps can only call; settings and other reps\' sessions are the owner\'s', async () => {
  const { r, reps, list } = await demo({ fate: () => 'none' });
  const alex = { role: 'rep', rep: reps[0].id };
  let res = await dashboard(r, 'POST', '/api/settings', { company: 'X' }, alex);
  assert.equal(res.status, 403);
  res = await dashboard(r, 'POST', '/api/sessions', { list: list.id, lines: 2, rep: reps[1].id }, alex);
  assert.equal(res.status, 200);
  assert.equal(r.data.sessions.at(-1).rep, reps[0].id, 'a rep always rings their own phone');
  const other = await r.startSession(reps[1].id, list.id, 1);
  res = await dashboard(r, 'POST', `/api/sessions/${other.id}/end`, {}, alex);
  assert.equal(res.status, 403);
  const st = r.state(alex);
  assert.equal(st.reps.length, 1);
  assert.equal(st.settings.twilio, undefined);
  assert.deepEqual(st.dnc, []);
});

test('finished calls go to your webhook, and Twilio calls are made with background machine detection', async () => {
  const { r, run, reps, list, view, sent } = await demo({ fate: (p) => (p.endsWith('0100') ? 'human' : 'none'), webhook: 'https://hooks.example/rf' });
  const s = await r.startSession(reps[0].id, list.id, 3);
  await run(5000);
  assert.equal(view(s.id).state, 'connected');
  await r.wrapUp(s.id, { outcome: 'callback', callbackAt: '2026-12-17T15:00:00Z', notes: 'Call after the board meeting', pause: true });
  await run(300);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.outcome, 'callback');
  assert.equal(sent[0].body.rep, 'Alex Kim');
  assert.equal(sent[0].body.callbackAt, '2026-12-17T15:00:00.000Z');
  assert.equal(view(s.id).paused, true);
  const forms = [];
  const tw = twilio({ sid: 'AC' + '0'.repeat(32), token: 't', from: '+12125550100' }, async (url, o) => { forms.push(Object.fromEntries(new URLSearchParams(o.body))); return new Response('{"sid":"CA1"}', { status: 201 }); });
  await tw.call({ to: '+12125550100', url: 'https://dial.example/twilio/answer?d=1', statusCallback: 'https://dial.example/twilio/status?d=1', amd: true, amdCallback: 'https://dial.example/twilio/amd?d=1', timeout: 25 });
  assert.equal(forms[0].MachineDetection, 'DetectMessageEnd');
  assert.equal(forms[0].AsyncAmd, 'true');
  assert.equal(forms[0].Timeout, '25');
  await tw.end('CA1', false);
  assert.equal(forms[1].Status, 'canceled');
});
