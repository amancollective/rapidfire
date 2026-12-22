/* Rapidfire's dashboard: the calling screen, call lists, calls, the team, the do-not-call list
   and settings. On GitHub Pages (or with #demo) it runs a demo: the same code, with a made-up
   company and a pretend phone line that answers the way people do. Nobody is called. */
(function () {
  'use strict';
  var E = window.RapidfireEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('rapidfire-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('rapidfire-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, started = Date.now();
  var ui = { busy: false, outcome: null, notes: '', callbackAt: '', forCall: null, calls: null, callsTalked: false, list: null, contacts: null, start: {} };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k === 'width') n.style.width = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function nowMs() { return S ? S.now : Date.now(); }
  function ago(iso) { if (!iso) return 'never'; var s = Math.round((nowMs() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function secs(n) { n = Math.max(0, Math.round(n)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); }
  function admin() { return S.who.role === 'admin'; }
  function mySession() { return S.sessions.find(function (s) { return admin() ? s.rep === (ui.start.rep || s.rep) : s.rep === S.who.rep; }) || (admin() ? S.sessions[0] : null); }
  var LINE = { queued: 'Dialing', ringing: 'Ringing', connected: 'Connected', 'no-answer': 'No answer', busy: 'Busy', failed: 'Didn\'t go through', canceled: 'Hung up: someone else answered', abandoned: 'Answered while you were busy', completed: 'Ended', voicemail: 'Voicemail left' };

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {}, { role: 'admin' });
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Rapidfire': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.sessions && r.data.lists) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    var now = function () { return E.sim.DEMO_NOW + (Date.now() - started); };
    var line = E.sim.fakeLine(function () { return D; }, {});
    D = await E.core.Rapidfire.create({ store: new E.store.Store({ now: now }), now: now, secret: 'demo-secret', publicUrl: 'https://dial.tallgrass.example', phoneLine: line, demo: true });
    await E.sim.demoSetup(D);
    S = D.state({ role: 'admin' });
    // The pretend line answers on its own, so the screen follows it.
    setInterval(function () { if (ui.busy) return; S = D.state({ role: 'admin' }); if (route()[0] === 'call' || route()[0] === '') render(); }, 600);
  }
  // In a real account, the calling screen follows Twilio's reports while a session runs.
  function poll() { if (DEMO || !S || ui.busy) return; if ((route()[0] === 'call' || route()[0] === '') && S.sessions.length) call('GET', '/api/state').then(render, function () {}); }
  setInterval(poll, 1500);

  function route() { return (location.hash.replace(/^#\/?/, '').split('?')[0] || 'call').split('/'); }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route();
    document.querySelectorAll('[data-admin]').forEach(function (a) { a.hidden = !admin(); });
    var nav = v[0] === 'list' ? 'lists' : v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav || (nav === '' && a.getAttribute('data-nav') === 'call')); });
    var main = $('main');
    var act0 = document.activeElement, keep = act0 && main.contains(act0) ? act0.id : null, sel = keep && act0.selectionStart !== undefined ? [act0.selectionStart, act0.selectionEnd] : null;
    main.textContent = '';
    var page;
    if (v[0] === 'lists') page = listsPage();
    else if (v[0] === 'list') page = listPage(v[1]);
    else if (v[0] === 'calls') page = callsPage();
    else if (v[0] === 'team') page = teamPage();
    else if (v[0] === 'dnc' && admin()) page = dncPage();
    else if (v[0] === 'settings' && admin()) page = settingsPage();
    else if (v[0] === 'logs' && admin()) page = logsPage();
    else page = callPage();
    main.appendChild(page);
    if (keep && $(keep)) { $(keep).focus(); if (sel) try { $(keep).setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text box */ } }
  }

  /* ------------------------------------------------------------ the calling screen */
  function callPage() {
    var s = mySession();
    if (!s) return startPage();
    var stateText = { 'calling-rep': 'Calling ' + s.repName + '\'s phone. Answer it to start.', ready: s.paused ? 'Paused.' : 'Getting the next numbers ready.', dialing: 'Dialing ' + s.lineList.length + ' line' + (s.lineList.length === 1 ? '' : 's') + '. You\'ll hear whoever answers first.', connected: 'On a call.', wrapup: 'Call ended. Save what happened.', idle: 'No one to call right now.' }[s.state] || s.state;
    var acts = [
      s.paused ? el('button', { class: 'btn', type: 'button', text: 'Start dialing again', onclick: function () { act('POST', '/api/sessions/' + s.id + '/resume', {}); } }) : ['dialing', 'connected', 'wrapup', 'ready'].indexOf(s.state) >= 0 ? el('button', { class: 'btn', type: 'button', text: 'Pause after this call', onclick: function () { act('POST', '/api/sessions/' + s.id + '/pause', {}); } }) : null,
      s.state === 'idle' ? el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: function () { act('POST', '/api/sessions/' + s.id + '/resume', {}); } }) : null,
      el('button', { class: 'btn danger', type: 'button', text: 'End session', onclick: function () { if (confirm('End this session? Any line still ringing is hung up.')) act('POST', '/api/sessions/' + s.id + '/end', {}); } }),
    ];
    var page = el('div', {}, [head(s.listName, acts),
      el('div', { class: 'state-line', role: 'status' }, [el('span', { class: 'st ' + (s.state === 'dialing' ? 'ringing pulse' : s.state === 'connected' ? 'connected pulse' : ''), text: s.repName }), el('b', { text: stateText }), s.linesNow < s.lines ? el('span', { class: 'meta', text: 'One line at a time for now: this list\'s abandoned calls are at your limit.' }) : null]),
      s.note ? el('p', { class: 'note', text: s.note }) : null,
      el('div', { class: 'counters' }, [el('div', {}, [el('b', { text: s.counts.dialed }), el('span', { text: 'dialed' })]), el('div', {}, [el('b', { text: s.counts.conversations }), el('span', { text: 'conversations' })]), el('div', {}, [el('b', { text: s.counts.voicemails }), el('span', { text: 'voicemails left' })]), el('div', {}, [el('b', { text: s.counts.abandoned }), el('span', { text: 'answered while busy' })])]),
    ]);
    if (s.lineList.length && s.state !== 'calling-rep') page.appendChild(el('div', { class: 'lines', 'aria-label': 'Lines' }, s.lineList.map(function (l) {
      var cls = l.status === 'connected' ? 'connected' : l.status;
      return el('div', { class: 'ln ' + cls }, [el('b', { text: l.name }), el('span', { class: 'meta', text: [l.company, l.phone].filter(Boolean).join(' · ') }), el('span', { class: 'st ' + cls + (['queued', 'ringing'].indexOf(l.status) >= 0 ? ' pulse' : ''), text: l.status === 'connected' && l.machine ? 'Voicemail answered' : LINE[l.status] || l.status })]);
    })));
    if (s.call && (s.state === 'connected' || s.state === 'wrapup')) page.appendChild(liveCall(s));
    return page;
  }
  function liveCall(s) {
    var c = s.call;
    if (ui.forCall !== c.id) { ui.forCall = c.id; ui.outcome = null; ui.notes = ''; ui.callbackAt = ''; }
    var notes = el('textarea', { id: 'call-notes', rows: 4, value: ui.notes, placeholder: 'What they said, next steps', oninput: function () { ui.notes = notes.value; } });
    var since = c.answeredAt ? (nowMs() - Date.parse(c.answeredAt)) / 1000 : 0;
    var outs = el('div', { class: 'outs', role: 'group', 'aria-label': 'What happened' }, Object.keys(S.outcomes).map(function (k) {
      return el('button', { type: 'button', class: ui.outcome === k ? 'on' : '', 'aria-pressed': String(ui.outcome === k), text: S.outcomes[k].name, onclick: function () { ui.outcome = k; render(); } });
    }));
    var when = ui.outcome === 'callback' ? field('Call back on', el('input', { type: 'datetime-local', id: 'call-back', value: ui.callbackAt, onchange: function (e) { ui.callbackAt = e.target.value; } }), 'Your computer\'s time') : null;
    var save = function (pause) { if (!ui.outcome) { toast('Choose what happened first.'); return; } act('POST', '/api/sessions/' + s.id + '/wrapup', { outcome: ui.outcome, notes: ui.notes, callbackAt: ui.callbackAt ? new Date(ui.callbackAt).toISOString() : '', pause: pause }); };
    return el('div', { class: 'live' }, [
      el('section', { class: 'card stack wide' }, [
        el('div', { class: 'who row' }, [el('div', {}, [el('h2', { text: c.name }), el('p', { class: 'meta', text: [c.title, c.company, c.phone].filter(Boolean).join(' · ') })]), s.state === 'connected' ? el('span', { class: 'st connected pulse mono', text: secs(since) }) : el('span', { class: 'st', text: 'Ended' })]),
        s.voicemail ? el('p', { class: 'note', text: 'This sounds like voicemail. Leave your saved message after the beep, or hang up.' }) : null,
        s.state === 'connected' ? el('div', { class: 'acts' }, [el('button', { class: 'btn', type: 'button', text: 'Leave voicemail', onclick: function () { act('POST', '/api/sessions/' + s.id + '/voicemail', {}); } }), el('button', { class: 'btn danger', type: 'button', text: 'Hang up', onclick: function () { act('POST', '/api/sessions/' + s.id + '/hangup', {}); } })]) : null,
        field('Notes', notes, 'Saved with the call and sent to your CRM'),
        el('div', {}, [el('b', { class: 'lbl', text: 'What happened' }), outs]), when,
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: s.state === 'connected' ? 'Hang up, save and call next' : 'Save and call next', onclick: function () { save(false); } }), el('button', { class: 'btn', type: 'button', text: 'Save and pause', onclick: function () { save(true); } })]),
      ]),
      el('section', { class: 'card stack' }, [el('h2', { text: 'About them' }), el('p', { class: 'meta', text: 'Called ' + c.attempts + ' time' + (c.attempts === 1 ? '' : 's') }), c.notes ? el('p', { class: 'pre', text: c.notes }) : el('p', { class: 'meta', text: 'No notes yet.' })]),
    ]);
  }
  function startPage() {
    var st = ui.start;
    var lists = S.lists;
    if (!lists.length) return el('div', {}, [head('Call'), el('div', { class: 'card stack' }, [el('p', { text: 'Add a call list first.' }), admin() ? el('a', { class: 'btn primary', href: '#/lists', text: 'Add a call list' }) : el('p', { class: 'meta', text: 'Ask the account owner to add one.' })])]);
    if (!st.list || !lists.some(function (l) { return l.id === st.list; })) st.list = lists.slice().sort(function (a, b) { return b.callable - a.callable; })[0].id;
    if (admin() && !st.rep && S.reps.length) st.rep = S.reps[0].id;
    if (!st.lines) st.lines = Math.min(3, S.settings.maxLines);
    var listSel = el('select', { id: 'start-list', onchange: function () { st.list = listSel.value; render(); } }, lists.map(function (l) { return el('option', { value: l.id, selected: l.id === st.list, text: l.name + ' (' + l.callable + ' to call now)' }); }));
    var repSel = admin() ? el('select', { id: 'start-rep', onchange: function () { st.rep = repSel.value; } }, S.reps.filter(function (r) { return r.active; }).map(function (r) { return el('option', { value: r.id, selected: r.id === st.rep, text: r.name + ' (' + r.phone + ')' }); })) : null;
    var lines = el('select', { id: 'start-lines', onchange: function () { st.lines = Number(lines.value); } }, [1, 2, 3, 4, 5].filter(function (n) { return n <= S.settings.maxLines; }).map(function (n) { return el('option', { value: String(n), selected: n === st.lines, text: n + (n === 1 ? ' line (no one waits)' : ' lines') }); }));
    var L = lists.find(function (l) { return l.id === st.list; });
    var wk = S.week.stats.find(function (x) { return x.id === (admin() ? st.rep : S.who.rep); });
    return el('div', {}, [head('Call'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/sessions', { rep: st.rep, list: st.list, lines: st.lines }); } }, [
        el('h2', { text: 'Start a session' }),
        el('p', { text: 'Rapidfire rings your phone first. Answer it and stay on the line: it dials the list, and you hear the first person who picks up. The other lines are hung up.' }),
        repSel ? field('Whose phone to ring', repSel) : null, field('Call list', listSel), field('Lines at once', lines, 'More lines means more conversations, and more people who answer when you\'re already talking'),
        L ? el('p', { class: 'meta', text: L.callable + ' of ' + L.total + ' can be called now, inside your calling hours. Abandoned calls on this list in the last 30 days: ' + L.abandon.rate.toFixed(1) + '%.' }) : null,
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Start calling' })]),
      ]),
      wk ? el('div', { class: 'card' }, [el('h2', { text: (admin() ? wk.name + '\'s' : 'Your') + ' last 7 days' }), el('div', { class: 'figures' }, [el('div', {}, [el('b', { text: wk.dials }), el('span', { text: 'dialed' })]), el('div', {}, [el('b', { text: wk.conversations }), el('span', { text: 'conversations' })]), el('div', {}, [el('b', { text: wk.meetings }), el('span', { text: 'meetings booked' })]), el('div', {}, [el('b', { text: wk.minutes }), el('span', { text: 'minutes talking' })])])]) : null,
    ]);
  }

  /* ------------------------------------------------------------ lists and contacts */
  function listsPage() {
    var name = el('input', { id: 'list-name', placeholder: 'Such as Dental clinics, New York' }), tz = el('input', { id: 'list-tz', value: S.settings.tz }), csv = el('textarea', { id: 'list-csv', rows: 5, placeholder: 'name,company,title,phone,timezone,notes\nDana Ortiz,Halcyon Freight,Owner,+1 212 555 0142,America/New_York,' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var f = file.files[0]; if (f) f.text().then(function (t) { csv.value = t; if (!name.value) name.value = f.name.replace(/\.csv$/i, ''); }); } });
    return el('div', {}, [head('Call lists'),
      el('div', { class: 'card table-wrap' }, [S.lists.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'List' }), el('th', { class: 'num', text: 'People' }), el('th', { class: 'num', text: 'Call now' }), el('th', { class: 'num', text: 'Meetings' }), el('th', { class: 'num', text: 'Abandoned, 30 days' })])]), el('tbody', {}, S.lists.map(function (l) {
        return el('tr', {}, [el('td', {}, [el('a', { href: '#/list/' + l.id, text: l.name })]), el('td', { class: 'num', text: l.total }), el('td', { class: 'num', text: l.callable }), el('td', { class: 'num', text: l.meetings }), el('td', { class: 'num ' + (l.abandon.rate >= S.settings.abandonLimit && l.abandon.live >= 10 ? 'bad-text' : ''), text: l.abandon.rate.toFixed(1) + '%' })]);
      }))]) : el('p', { class: 'meta', text: 'No lists yet.' })]),
      admin() ? el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/lists', { name: name.value, tz: tz.value, csv: csv.value }); } }, [el('h2', { text: 'Add a list' }),
        el('p', { class: 'meta', text: 'A CSV with a phone column, and name (or first name and last name), company, title, timezone and notes if you have them. Export it from your CRM. Numbers need their country code, except 10-digit North American ones. Check the list against the national do-not-call registry first.' }),
        el('div', { class: 'two-col' }, [field('Name', name), field('Time zone', tz, 'For people without their own time zone in the file')]), file, csv, el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add list' })])]) : null,
    ]);
  }
  function listPage(id) {
    var l = S.lists.find(function (x) { return x.id === id; });
    if (!l) return el('p', { text: 'That list isn\'t here any more.' });
    if (!ui.contacts || ui.contacts.id !== id) { ui.contacts = { id: id, rows: null }; call('GET', '/api/lists/' + id).then(function (r) { ui.contacts.rows = r.contacts; render(); }, function (e) { toast(e.message); }); }
    var STATUS = { new: 'Not called', called: 'Called', callback: 'Call back', meeting: 'Meeting booked', done: 'Done', bad: 'Wrong number', dnc: 'Do not call' };
    var rows = ui.contacts.rows || [];
    return el('div', {}, [head(l.name, [admin() ? el('button', { class: 'btn danger', type: 'button', text: 'Remove list', onclick: function () { if (confirm('Remove "' + l.name + '" and its people? Your calls stay in Calls.')) act('DELETE', '/api/lists/' + id, undefined).then(function (r) { if (r) location.hash = '#/lists'; }); } }) : null]),
      el('div', { class: 'card table-wrap' }, [ui.contacts.rows ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'Name' }), el('th', { text: 'Company' }), el('th', { text: 'Phone' }), el('th', { text: 'Status' }), el('th', { class: 'num', text: 'Tries' })])]), el('tbody', {}, rows.map(function (c) {
        return el('tr', {}, [el('td', { text: c.name }), el('td', { text: c.company }), el('td', { class: 'mono', text: c.phone }), el('td', { text: STATUS[c.status] + (c.status === 'callback' ? ', ' + new Date(c.callbackAt).toLocaleString() : '') }), el('td', { class: 'num', text: c.attempts })]);
      }))]) : el('p', { class: 'meta', text: 'Loading…' })])]);
  }

  /* ------------------------------------------------------------ calls, team, do not call, settings, logs */
  function callsPage() {
    if (!ui.calls) { ui.calls = []; call('POST', '/api/calls', { talked: ui.callsTalked }).then(function (r) { ui.calls = r.calls; render(); }, function (e) { toast(e.message); }); }
    var talked = el('input', { type: 'checkbox', id: 'calls-talked', checked: ui.callsTalked, onchange: function () { ui.callsTalked = talked.checked; ui.calls = null; render(); } });
    var exportCsv = function () {
      var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var text = 'started,rep,name,company,phone,status,outcome,notes,seconds,recording\n' + ui.calls.map(function (c) { return [c.startedAt, c.rep, c.name, c.company, c.phone, c.status, c.outcomeName, c.notes, c.seconds, c.recordingUrl || ''].map(q).join(','); }).join('\n');
      var a = el('a', { href: 'data:text/csv;charset=utf-8,' + encodeURIComponent(text), download: 'rapidfire-calls.csv' }); document.body.appendChild(a); a.click(); a.remove();
    };
    return el('div', {}, [head('Calls', [check('Conversations only', talked), el('button', { class: 'btn', type: 'button', text: 'Download CSV', onclick: exportCsv })]),
      el('div', { class: 'card table-wrap' }, [ui.calls.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'When' }), el('th', { text: 'Rep' }), el('th', { text: 'Who' }), el('th', { text: 'What happened' }), el('th', { class: 'num', text: 'Length' }), el('th', { text: 'Recording' })])]), el('tbody', {}, ui.calls.slice(0, 200).map(function (c) {
        return el('tr', {}, [el('td', { text: c.when }), el('td', { text: c.rep }), el('td', {}, [el('b', { text: c.name }), el('br'), el('span', { class: 'meta', text: c.company })]), el('td', {}, [c.outcomeName ? el('span', { text: c.outcomeName }) : el('span', { class: 'st ' + c.status, text: LINE[c.status] || c.status }), c.notes ? el('p', { class: 'meta', text: c.notes }) : null]), el('td', { class: 'num mono', text: c.seconds ? secs(c.seconds) : '' }), el('td', {}, [c.recordingUrl ? el('audio', { controls: true, preload: 'none', src: c.recordingUrl + '.mp3' }) : null])]);
      }))]) : el('p', { class: 'meta', text: 'No calls yet.' })])]);
  }
  function teamPage() {
    var stats = S.week.stats, max = Math.max.apply(null, stats.map(function (x) { return x.conversations; }).concat([1]));
    var name = el('input', { id: 'rep-name' }), ph = el('input', { id: 'rep-phone', placeholder: '+1 212 555 0100' });
    return el('div', {}, [head('Team'),
      el('div', { class: 'card' }, [el('h2', { text: 'Conversations, last 7 days' }), el('div', { class: 'bars' }, stats.map(function (x) { return el('div', { class: 'bar' }, [el('span', { text: x.name }), el('i', { width: Math.max(2, Math.round((x.conversations / max) * 100)) + '%' }), el('b', { text: x.conversations })]); }))]),
      el('div', { class: 'card table-wrap' }, [el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'Rep' }), el('th', { class: 'num', text: 'Dialed' }), el('th', { class: 'num', text: 'Conversations' }), el('th', { class: 'num', text: 'Meetings' }), el('th', { class: 'num', text: 'Voicemails' }), el('th', { class: 'num', text: 'Minutes talking' })])]), el('tbody', {}, stats.map(function (x) { return el('tr', {}, [el('td', { text: x.name }), el('td', { class: 'num', text: x.dials }), el('td', { class: 'num', text: x.conversations }), el('td', { class: 'num', text: x.meetings }), el('td', { class: 'num', text: x.voicemails }), el('td', { class: 'num', text: x.minutes })]); }))])]),
      admin() ? el('div', { class: 'card stack wide' }, [el('h2', { text: 'Reps' }), el('ul', { class: 'plain' }, S.reps.map(function (r) {
        var on = el('input', { type: 'checkbox', checked: r.active, onchange: function () { act('POST', '/api/reps/' + r.id, { active: on.checked }); } });
        return el('li', { class: 'card stack' }, [el('div', { class: 'row' }, [el('b', { text: r.name + ' · ' + r.phone }), check('Can call', on)]),
          el('div', { class: 'linkbox' }, [el('span', { class: 'meta', text: 'Sign-in link:' }), el('code', { text: r.signIn }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { navigator.clipboard.writeText(r.signIn).then(function () { toast('Copied. Send it to ' + r.name + ' only.'); }, function () { toast('Your browser didn\'t allow copying. Select the link instead.'); }); } }), el('button', { class: 'btn small', type: 'button', text: 'Make a new link', onclick: function () { if (confirm('Make a new link for ' + r.name + '? The old one stops working, and signs them out.')) act('POST', '/api/reps/' + r.id + '/link', {}); } })])]);
      })), el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/reps', { name: name.value, phone: ph.value }); } }, [el('h3', { text: 'Add a rep' }), el('div', { class: 'two-col' }, [field('Name', name), field('Their phone', ph, 'Rapidfire rings it to start each session')]), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add rep' })])])]) : null,
    ]);
  }
  function dncPage() {
    var nums = el('textarea', { id: 'dnc-add', rows: 3, placeholder: 'One number a line' });
    return el('div', {}, [head('Do not call'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/dnc', { phones: nums.value, why: 'Added by hand' }); } }, [el('p', { text: 'Rapidfire never dials these numbers. People are added when they press 9 on the message for calls answered while every rep was busy, or when a rep saves "Asked not to be called".' }), field('Add numbers', nums), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add' })])]),
      el('div', { class: 'card table-wrap' }, [S.dnc.length ? el('table', {}, [el('tbody', {}, S.dnc.map(function (x) { return el('tr', {}, [el('td', { class: 'mono', text: x.phone }), el('td', { text: x.why }), el('td', { class: 'meta', text: ago(x.at) }), el('td', {}, [el('button', { class: 'link', type: 'button', text: 'Remove', onclick: function () { if (confirm('Remove ' + x.phone + '? Rapidfire may call them again.')) act('POST', '/api/dnc/remove', { phone: x.phone }); } })])]); }))]) : el('p', { class: 'meta', text: 'No numbers yet.' })])]);
  }
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v }, extra || {})); };
    var f = { company: inp('set-company', s.company), callback: inp('set-callback', s.callback, { placeholder: '+1 212 555 0100' }), tz: inp('set-tz', s.tz), from: inp('set-from', s.hours.from, { type: 'time' }), to: inp('set-to', s.hours.to, { type: 'time' }), weekends: el('input', { type: 'checkbox', id: 'set-weekends', checked: s.hours.weekends }),
      maxLines: inp('set-lines', s.maxLines, { type: 'number', min: 1, max: 5, class: 'w90' }), ringSeconds: inp('set-ring', s.ringSeconds, { type: 'number', min: 15, max: 60, class: 'w90' }), maxAttempts: inp('set-tries', s.maxAttempts, { type: 'number', min: 1, max: 10, class: 'w90' }), retryHours: inp('set-retry', s.retryHours, { type: 'number', min: 1, max: 168, class: 'w90' }), abandonLimit: inp('set-abandon', s.abandonLimit, { type: 'number', min: 0, max: 3, step: '0.5', class: 'w90' }),
      rec: el('input', { type: 'checkbox', id: 'set-rec', checked: s.recording.on }), announce: inp('set-announce', s.recording.announce), voicemail: el('textarea', { id: 'set-vm', rows: 3, value: s.voicemail }), webhook: inp('set-webhook', s.webhook, { placeholder: 'https://hooks.zapier.com/...' }),
      sid: inp('set-sid', s.twilio.sid, { placeholder: 'AC...' }), token: el('input', { id: 'set-token', type: 'password', autocomplete: 'off', placeholder: s.twilio.token ? 'Saved. Paste a new one to change it.' : 'Auth token' }), num: inp('set-num', s.twilio.from, { placeholder: '+1 212 555 0199' }) };
    var save = function (e) { e.preventDefault(); act('POST', '/api/settings', { company: f.company.value, callback: f.callback.value, tz: f.tz.value, hours: { from: f.from.value, to: f.to.value, weekends: f.weekends.checked }, maxLines: f.maxLines.value, ringSeconds: f.ringSeconds.value, maxAttempts: f.maxAttempts.value, retryHours: f.retryHours.value, abandonLimit: f.abandonLimit.value, recording: { on: f.rec.checked, announce: f.announce.value }, voicemail: f.voicemail.value, webhook: f.webhook.value, twilio: DEMO ? undefined : { sid: f.sid.value, token: f.token.value, from: f.num.value } }); };
    return el('form', { onsubmit: save }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your company' }), el('div', { class: 'two-col' }, [field('Company name', f.company, 'Said to anyone who answers while every rep is busy'), field('Callback number', f.callback, 'Said in the same message. Needed before anyone can call')]), field('Your time zone', f.tz)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Calling rules' }), el('div', { class: 'two-col' }, [field('Call people from', f.from, 'Their own local time'), field('Until', f.to)]), check('Call on weekends too', f.weekends),
        el('div', { class: 'inline' }, [field('Most lines at once', f.maxLines), field('Ring for (seconds)', f.ringSeconds, '15 or more'), field('Tries per person', f.maxAttempts), field('Hours between tries', f.retryHours), field('Abandoned-call limit (%)', f.abandonLimit, '3 or lower')]),
        el('p', { class: 'meta', text: 'When more than this share of answered calls on a list in the last 30 days were answered while every rep was busy, that list is dialed one line at a time until it\'s back under.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Recording and voicemail' }), check('Record conversations', f.rec), field('Said first when recording', f.announce, 'Some places need everyone on the call to agree to recording'), field('Voicemail message', f.voicemail, 'Read out by Twilio when a rep presses Leave voicemail. {rep}, {company} and {callback} are filled in')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'CRM' }), field('Webhook for finished calls', f.webhook, 'Each saved call is sent here as JSON. Connect it to HubSpot, Salesforce or Pipedrive with Zapier or Make, or your own code')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Twilio' }), DEMO ? el('p', { class: 'note', text: 'In the demo, a pretend phone line stands in for Twilio.' }) : null, el('div', { class: 'two-col' }, [field('Account SID', f.sid), field('Auth token', f.token)]), field('Number to call from', f.num, 'One of your Twilio numbers'), el('p', { class: 'meta', text: 'Your number needs no webhook: Rapidfire tells Twilio where to report on each call it makes, at ' + (S.publicUrl || 'your RAPIDFIRE_PUBLIC_URL') + '/twilio/.' })]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rapidfire': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { if (route()[0] === 'calls') ui.calls = null; render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
