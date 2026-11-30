// Lighting extras: importing fixture types (GDTF / Open Fixture Library), tracking cue list switch,
// timecode display and the status of input from another desk.
import { $, S, act, authHeaders, h, on, toast } from './core.js';

// ----- timecode text <-> seconds (30 fps display) -------------------------------------
const FPS = 30;
function fmtTc(seconds, fps = FPS) {
  const s = Math.max(0, seconds || 0);
  const t = Math.floor(s);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}:${p(Math.floor((s % 1) * fps))}`;
}
// "01:02:03:12", "1:02:03", "2:30" or "62.5" -> seconds; null if it cannot be read
function parseTc(text, fps = FPS) {
  const s = String(text || '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(/[:;.]/).map(Number);
  if (!parts.length || parts.length > 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [hh, mm, ss, ff] = parts.length === 4 ? parts : parts.length === 3 ? [...parts, 0] : [0, ...parts, 0];
  return hh * 3600 + mm * 60 + ss + ff / fps;
}

// ----- fixture import ----------------------------------------------------------------
$('#fixtureFile').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const found = [];
  for (const file of files) {
    try {
      const r = await fetch(`/api/upload/fixture?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: authHeaders() });
      const j = await r.json();
      if (!j.ok) toast(`${file.name}: ${j.error}`, true);
      else found.push(...j.profiles);
    } catch {
      toast(`Could not read ${file.name}`, true);
    }
  }
  chooseModes(found);
});

// Tick the modes to add (from files or the library)
export function chooseModes(found, onDone) {
  if (!found.length) return;
  $('#fixtureList').replaceChildren(...found.map((p, i) => {
    const box = h('input', { type: 'checkbox', checked: found.length <= 3 });
    box.dataset.i = i;
    return h('label', {}, box, h('span', {}, p.name), h('small', {}, p.source));
  }));
  const dlg = $('#fixtureDialog');
  dlg.returnValue = '';
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    const chosen = [...$('#fixtureList').querySelectorAll('input:checked')].map((b) => found[b.dataset.i]);
    if (!chosen.length) return;
    const r = await act('profile.import', { profiles: chosen });
    if (r) toast(`${r.added.length} fixture type${r.added.length === 1 ? '' : 's'} added. Choose them when you add lights.`);
    if (r && onDone) onDone(r.added);
  };
  dlg.showModal();
}

// ----- fixture library search (Open Fixture Library + GDTF Share) ------------------------
// One result row: name, maker, where it comes from (GDTF Share files say who made them)
export function fixtureRow(f, onclick) {
  const src = f.source === 'gdtf'
    ? h('span', { className: `src gdtf${f.madeBy === 'manufacturer' ? ' manuf' : ''}`, title: f.madeBy === 'manufacturer' ? 'GDTF Share: made by the manufacturer' : 'GDTF Share: made by a user' }, f.madeBy === 'manufacturer' ? 'GDTF · manufacturer' : 'GDTF · user')
    : h('span', { className: 'src ofl', title: 'Open Fixture Library' }, 'OFL');
  const extra = [f.categories && f.categories.length ? f.categories.join(', ') : '', `${f.modes.length} mode${f.modes.length === 1 ? '' : 's'}`, f.rating ? `★ ${f.rating.toFixed(1)}` : ''].filter(Boolean).join(' · ');
  return h('button', { type: 'button', className: 'oflrow', title: f.modes.join(', '), onclick },
    h('b', {}, f.name), h('span', {}, f.manufacturer), h('small', {}, src, ' ', extra));
}

export async function searchFixtures(q) {
  return fetch(`/api/fixtures/search?q=${encodeURIComponent(q)}`, { headers: authHeaders() }).then((r) => r.json());
}

let oflTimer = null;
async function oflSearch() {
  const q = $('#oflQuery').value.trim();
  const box = $('#oflResults');
  if (q.length < 2) return box.replaceChildren();
  box.replaceChildren(h('p', { className: 'hint' }, 'Searching…'));
  try {
    const j = await searchFixtures(q);
    if ($('#oflQuery').value.trim() !== q) return; // typed on
    if (!j.ok) return box.replaceChildren(h('p', { className: 'hint' }, j.error || 'Search failed'));
    if (!j.results.length) return box.replaceChildren(h('p', { className: 'hint' }, `Nothing found for "${q}". Try only the model name${j.gdtf && j.gdtf.connected ? '' : ', connect GDTF Share below for thousands more lights,'} or make the fixture type by hand below.`));
    box.replaceChildren(
      ...(!j.results[0].exact ? [h('p', { className: 'hint' }, `No exact match for "${q}". Close ones:`)] : []),
      ...j.results.slice(0, 15).map((f) => fixtureRow(f, (e) => oflPick(f, e.currentTarget, useForAdding))));
  } catch {
    box.replaceChildren(h('p', { className: 'hint' }, 'Search failed'));
  }
}
// After adding a type from the library on the Patch tab: it becomes the type to add lights with
function useForAdding(added) {
  if (!added || !added[0]) return;
  S.addProfileNext = added[0].id;
  const sel = $('#addProfile');
  if (sel && [...sel.options].some((o) => o.value === added[0].id)) {
    sel.value = added[0].id;
    sel.dispatchEvent(new Event('input'));
  }
  $('#addForm').scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(`"${added[0].name}" is ready: choose how many, and tap Add.`);
}
export async function oflPick(f, btn, onDone) {
  if (btn) btn.disabled = true;
  try {
    const j = await fetch('/api/fixtures/profiles', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ key: f.key }) }).then((r) => r.json());
    if (!j.ok) return toast(j.error, true);
    chooseModes(j.profiles, onDone);
  } catch {
    toast('Could not get that fixture', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}
$('#oflQuery').addEventListener('input', () => {
  clearTimeout(oflTimer);
  oflTimer = setTimeout(oflSearch, 250);
});

// GDTF Share account: connect once, then searches include the manufacturers' own files
function renderGdtf() {
  const box = $('#gdtfBox');
  if (!box || !S.show) return;
  const g = S.gdtf || {};
  if (g.connected) {
    const when = g.updated ? new Date(g.updated).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    return box.replaceChildren(h('div', { className: 'row wrap gdtf-on' },
      h('span', {}, `● GDTF Share: ${g.count.toLocaleString()} lights · signed in as ${g.user}${when ? ` · list from ${when}` : ''}`),
      g.error ? h('span', { className: 'err' }, g.error) : '',
      h('button', { type: 'button', className: 'btn tiny', onclick: () => post('/api/gdtf/disconnect', {}).then(() => toast('GDTF Share disconnected')) }, 'Disconnect'),
      h('small', { className: 'powered' }, 'Powered by GDTF')));
  }
  const user = h('input', { placeholder: 'User name', autocomplete: 'username' });
  const pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const go = h('button', { type: 'button', className: 'btn small', onclick: async () => {
    go.disabled = true;
    go.textContent = 'Connecting… (getting the list)';
    const j = await post('/api/gdtf/connect', { user: user.value, password: pass.value });
    go.disabled = false;
    go.textContent = 'Connect';
    if (j && j.ok) { toast(`GDTF Share connected: ${j.count.toLocaleString()} lights`); oflSearch(); } else toast((j && j.error) || 'Could not connect', true);
  } }, 'Connect');
  box.replaceChildren(h('details', { className: 'gdtf-off' },
    h('summary', {}, 'Not there? Add GDTF Share: thousands more lights, made by the manufacturers'),
    h('p', { className: 'hint' }, 'GDTF Share is free. Make an account at gdtf-share.com, then sign in here once. The password is kept only on this computer, so the app can sign in again when it needs to. Powered by GDTF.'),
    h('div', { className: 'row wrap' }, user, pass, go)));
}
async function post(url, body) {
  try {
    return await fetch(url, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  } catch {
    return null;
  }
}
on('state', renderGdtf);

// ----- tracking cue list --------------------------------------------------------------
$('#trackingToggle').addEventListener('change', (e) => act('settings.update', { settings: { tracking: e.target.checked } }));

// ----- status lines -------------------------------------------------------------------
function renderStatus() {
  if (!S.show) return;
  $('#trackingToggle').checked = !!S.show.settings.tracking;
  const di = S.dmxIn;
  const el = $('#dmxInStatus');
  if (el) {
    if (!di || !di.enabled) el.textContent = 'Off.';
    else if (di.error) el.textContent = `● ${di.error}`;
    else if (!di.universes.length) el.textContent = '● Listening… nothing received yet.';
    else el.textContent = di.universes.map((u) => `${u.live ? '●' : '○'} Universe ${u.universe} from ${u.source}${u.live ? '' : ' (stopped)'}`).join(' · ');
  }
}
function renderTc() {
  const el = $('#tcStatus');
  if (!el) return;
  const tc = S.live && S.live.tc;
  el.textContent = tc ? `${tc.running ? '▶' : '■'} ${fmtTc(tc.s, Math.round(tc.fps) || FPS)} (${tc.fps} fps)` : 'No timecode received.';
}

on('state', (d) => {
  S.dmxIn = d && d.dmxIn;
  renderStatus();
});
on('live', renderTc);

export { fmtTc, parseTc };
