import { Store } from '../src/store.js';
import { Rapidfire } from '../src/core.js';
import * as sim from '../src/sim.js';

/** Rapidfire with the demo company, a fake phone line and a clock you move by hand. */
export async function demo({ fate, setup = true, webhook = null } = {}) {
  const clock = { t: sim.DEMO_NOW };
  const queue = [];
  const schedule = (fn, ms) => queue.push({ at: clock.t + ms, fn });
  let r;
  const line = sim.fakeLine(() => r, { schedule, fate });
  const sent = [];
  const fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return new Response('{}', { status: 200 }); };
  r = await Rapidfire.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', publicUrl: 'https://dial.example', phoneLine: line, later: schedule, fetch, demo: true });
  let reps = [], list = null;
  if (setup) ({ reps, list } = await sim.demoSetup(r));
  r.demo = false;
  if (webhook) r.settings.webhook = webhook;
  /** Moves the clock on, running everything due on the way. */
  const run = async (ms) => {
    const end = clock.t + ms;
    for (;;) {
      queue.sort((a, b) => a.at - b.at);
      if (!queue.length || queue[0].at > end) break;
      const e = queue.shift();
      clock.t = Math.max(clock.t, e.at);
      await e.fn();
    }
    clock.t = end;
  };
  return { r, line, clock, run, reps, list, sent, view: (id) => r.sessionView(r.store.session(id)) };
}
