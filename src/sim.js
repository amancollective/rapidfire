// The demo: a made-up software company with four reps, a call list and a week of calls. A fake
// phone line stands in for Twilio and answers calls the way people do: most ring out, some go
// to voicemail, a few pick up. Used by the in-browser demo and the tests. Nothing is dialed.

export const DEMO_NOW = Date.parse('2026-12-16T15:20:00Z'); // a Wednesday, 10:20 in New York

const FIRST = ['Dana', 'Priya', 'Marcus', 'Elena', 'Tom', 'Grace', 'Omar', 'Hannah', 'Luis', 'Mei', 'Sam', 'Nora', 'Victor', 'Aisha', 'Ben', 'Carla', 'Derek', 'Fatima', 'Gus', 'Ivy', 'Jamal', 'Kira', 'Leo', 'Maria', 'Nate', 'Olga', 'Paul', 'Rosa', 'Sean', 'Tara', 'Uma', 'Wes', 'Yara', 'Zack', 'Abby', 'Cole'];
const LAST = ['Ortiz', 'Nair', 'Bell', 'Rossi', 'Walsh', 'Kim', 'Haddad', 'Berg', 'Mendez', 'Wong', 'Price', 'Quinn', 'Silva', 'Khan', 'Doyle', 'Reyes', 'Fox', 'Ali', 'Moreau', 'Stone', 'Brooks', 'Sato', 'Grant', 'Lopez', 'Hale', 'Petrov', 'Dunn', 'Vega', 'Burke', 'Shah', 'Iyer', 'Lund', 'Aziz', 'Cruz', 'Park', 'Reid'];
const CO = ['Halcyon Freight', 'Lumen Dental', 'Ridgeway Roofing', 'Bluebird Cafe', 'Northgate Plumbing', 'Cedar Hill Vets', 'Harbor Fitness', 'Maple Street Bakery', 'Summit Electric', 'Juniper Florists', 'Ironwood Auto', 'Brightside Tutoring', 'Oakline Movers', 'Pinecrest Clinic', 'Riverbend Dental', 'Copperleaf Salon', 'Westfield Glass', 'Lakeshore Realty', 'Granite Landscaping', 'Willow Physio', 'Redwood HVAC', 'Silverline Cleaners', 'Foxglove Studio', 'Keystone Pest', 'Meadow Pharmacy', 'Anchor Marine', 'Hillside Daycare', 'Saffron Kitchen', 'Bayview Optical', 'Evergreen Lawn', 'Ember Coffee', 'Atlas Storage', 'Birch Chiropractic', 'Crescent Yoga', 'Driftwood Inn', 'Elm Street Books'];
/** What happens when each demo number is called: 'human', 'machine', 'none' (rings out) or 'busy'. */
export const fateOf = (p) => { const n = Number(String(p).slice(-2)); return n % 8 === 1 ? 'human' : n % 4 === 3 ? 'machine' : n % 13 === 0 ? 'busy' : 'none'; };
const contactCsv = (n, offset = 0) => 'name,company,title,phone,notes\n' + Array.from({ length: n }, (_, i) => {
  const k = (i + offset) % 36;
  return `${FIRST[k]} ${LAST[k]},${CO[k]},Owner,+1 212 555 01${String(i + offset).padStart(2, '0')},${i % 5 === 0 ? 'Downloaded the scheduling guide' : ''}`;
}).join('\n');

/**
 * A pretend phone line with the same calls as Rapidfire's Twilio line. It answers by calling
 * Rapidfire's own webhook handlers, on the schedule you give it (real time in the demo, a
 * queue in the tests). speed shortens every wait.
 */
export function fakeLine(getCore, { schedule = (fn, ms) => setTimeout(fn, ms), fate = fateOf, speed = 1 } = {}) {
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
export async function demoSetup(r) {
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
