// Shared state (S), DOM helpers, talking to the server (act, live updates) and small helpers.
// core.js imports nothing from the other modules: they listen to its events instead
// (on('state' | 'runtime' | 'live', fn)), so there are no start-up order problems.


const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
};
const pct = (v) => `${Math.round(v * 100)}%`;

const S = {
  show: null,
  profiles: {},
  runtime: { cueIndex: -1, gm: 1, blackout: false, programmer: {}, sceneLevels: {} },
  live: { fixtures: {}, cueProgress: 1, sceneLevels: {} },
  sel: new Set(),
  tab: 'live',
  arranging: false,
  midi: { available: false, ports: [], open: [] },
  editingSong: false,
};

// ----- server communication ----------------------------------------------
let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), bad ? 4000 : 2000);
}

// ----- login token (when PINs are set) ----------------------------------------
const TOKEN_KEY = 'slToken';
function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
function setToken(t) {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {}
}
// Headers for every request to the server (the token says who you are)
const authHeaders = (extra = {}) => ({ ...extra, 'x-sl-token': getToken() });

async function act(type, payload = {}) {
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ type, ...payload }) });
    const j = await r.json();
    if (j.auth) emit('auth', j);
    if (!j.ok) toast(j.error || 'Something went wrong', true);
    return j.ok ? j : false;
  } catch {
    toast('Cannot reach the lighting computer', true);
    return false;
  }
}

// Throttle continuous controls (faders) so we send at most ~25 updates/s per control.
const pending = new Map();
// Sends every 30 ms while you drag, without waiting for each answer (that made faders feel slow on
// Wi-Fi), at most 2 at a time. Because two requests can overtake each other, the final value is
// sent once more when the drag settles, so the lights always end where the fader is.
function actThrottled(key, type, payload) {
  let p = pending.get(key);
  if (!p) {
    p = { payload: null, type, inflight: 0, last: 0, timer: null, sent: null, overlapped: false };
    pending.set(key, p);
  }
  p.payload = payload;
  p.type = type;
  if (p.timer) return;
  const fire = () => {
    p.timer = null;
    if (!p.payload) return;
    if (p.inflight >= 2) {
      p.timer = setTimeout(fire, 15);
      return;
    }
    const pl = p.payload;
    p.payload = null;
    p.sent = pl;
    if (p.inflight) p.overlapped = true;
    p.inflight++;
    p.last = performance.now();
    act(p.type, pl).finally(() => {
      p.inflight--;
      if (p.inflight || p.payload || p.timer) return;
      if (p.overlapped) {
        p.overlapped = false;
        p.payload = p.sent;
        p.timer = setTimeout(fire, 60);
        return;
      }
      pending.delete(key);
    });
  };
  const wait = 30 - (performance.now() - p.last);
  if (wait <= 0 && p.inflight < 2) fire();
  else p.timer = setTimeout(fire, Math.max(wait, 10));
}

// Tiny event bus: other modules react to updates from the server.
const listeners = {};
function on(event, fn) {
  (listeners[event] ||= []).push(fn);
}
// window.SL_TIMING = {} in the browser console collects how long each handler takes (finding slowness)
function emit(event, data) {
  const timing = window.SL_TIMING;
  for (const fn of listeners[event] || []) {
    try {
      if (timing) {
        const t0 = performance.now();
        fn(data);
        const k = `${event}: ${fn.name || fn.toString().slice(0, 60)}`;
        timing[k] = (timing[k] || 0) + performance.now() - t0;
        continue;
      }
      fn(data);
    } catch (e) {
      console.error(`Error while handling "${event}":`, e);
    }
  }
}

// Updates from the server are drawn at most once per screen refresh: a burst of updates (dragging
// a fader, a busy cue stack, several saves at once) becomes one redraw with the newest data.
// Order is kept: state, then runtime, then live. A hidden window redraws a few times a second.
const ORDER = ['state', 'runtime', 'live'];
const pendingEmit = new Map();
let flushQueued = false;
function flushEmits() {
  flushQueued = false;
  const batch = new Map(pendingEmit);
  pendingEmit.clear();
  for (const ev of ORDER) if (batch.has(ev)) emit(ev, batch.get(ev));
}
function emitSoon(event, data) {
  pendingEmit.set(event, data);
  if (flushQueued) return;
  flushQueued = true;
  if (document.hidden) setTimeout(flushEmits, 250);
  else requestAnimationFrame(flushEmits);
}

function connect() {
  if (S.es) S.es.close();
  const es = new EventSource(`/api/events?token=${encodeURIComponent(getToken())}`);
  S.es = es;
  es.addEventListener('auth', () => {
    setToken('');
    es.close();
    emit('auth', { reauth: true });
  });
  es.addEventListener('state', (e) => {
    const d = JSON.parse(e.data);
    S.show = d.show;
    S.profiles = Object.fromEntries(d.profiles.map((p) => [p.id, p]));
    S.runtime = d.runtime;
    S.midi = d.midi || S.midi;
    S.ppConn = d.pp || null;
    S.oscConn = d.osc || null;
    S.usb = d.usb || null;
    S.role = d.role || 'admin';
    S.history = d.history || {};
    S.version = d.version || '';
    S.update = d.update || null;
    S.health = d.health || null;
    S.gdtf = d.gdtf || null;
    for (const id of [...S.sel]) if (!S.show.fixtures.some((f) => f.id === id)) S.sel.delete(id);
    $('#outErr').textContent = d.outputError || '';
    emitSoon('state', d);
  });
  es.addEventListener('runtime', (e) => {
    S.runtime = JSON.parse(e.data);
    emitSoon('runtime');
  });
  es.addEventListener('snapshot', (e) => emit('snapshot', JSON.parse(e.data)));
  es.addEventListener('live', (e) => {
    S.live = JSON.parse(e.data);
    emitSoon('live');
  });
  es.onopen = () => $('#conn').classList.remove('off');
  es.onerror = () => $('#conn').classList.add('off');
  // iPads and phones close the connection while asleep: reconnect when the screen comes back.
  if (!S.watchConn) {
    S.watchConn = true;
    const check = () => { if (S.es && S.es.readyState === 2 && !document.hidden) connect(); };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    setInterval(check, 5000);
  }
}

// ----- helpers ----------------------------------------------------------
const fixtures = () => (S.show ? S.show.fixtures : []);
const fixById = (id) => fixtures().find((f) => f.id === id);
const profOf = (f) => S.profiles[f.profile] || { attrs: [], footprint: 1, name: '?' };
const selected = () => fixtures().filter((f) => S.sel.has(f.id));
function selAttrs() {
  const set = new Set();
  for (const f of selected()) for (const a of profOf(f).attrs) set.add(a);
  return set;
}
function progValue(attr) {
  for (const f of selected()) {
    const p = S.runtime.programmer[f.id];
    if (p && attr in p) return p[attr];
  }
  return null;
}
function ask(title, value = '') {
  return new Promise((resolve) => {
    const d = $('#prompt');
    $('#promptTitle').textContent = title;
    const inp = $('#promptInput');
    inp.value = value;
    d.returnValue = '';
    d.onclose = () => resolve(d.returnValue === 'ok' ? inp.value : null);
    d.showModal();
    inp.select();
  });
}

export { getToken, setToken, authHeaders, on, emit, $, $$, h, pct, S, toastTimer, toast, act, pending, actThrottled, connect, fixtures, fixById, profOf, selected, selAttrs, progValue, ask };
