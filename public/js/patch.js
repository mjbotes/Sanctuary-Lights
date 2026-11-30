// Patch tab: adding lights, fixture types.
import { $, S, act, fixtures, h, profOf, selected, toast } from './core.js';
import { cell } from './cues.js';
import { buildStage, renderLive } from './stage2d.js';

// ----- patch tab ----------------------------------------------------------
function profileOptions(selectedId) {
  return Object.values(S.profiles).map((p) => h('option', { value: p.id, selected: p.id === selectedId }, `${p.name}`));
}
function renderPatch() {
  const keep = S.addProfileNext || $('#addProfile').value;
  S.addProfileNext = null;
  $('#addProfile').replaceChildren(...profileOptions(keep || 'drgbw'));
  // Find address clashes
  const owners = new Map();
  const clash = new Set();
  for (const f of fixtures()) {
    for (let i = 0; i < profOf(f).footprint; i++) {
      const key = `${f.universe}:${f.address + i}`;
      if (owners.has(key)) { clash.add(f.id); clash.add(owners.get(key)); }
      else owners.set(key, f.id);
    }
  }
  // Lights that clash or run past 512: say so, with a one-tap fix
  const over = fixtures().filter((f) => f.address + profOf(f).footprint - 1 > 512);
  const bad = clash.size + over.length;
  $('#patchWarn').replaceChildren(bad ? h('div', { className: 'patchwarn' },
    h('span', {}, `⚠ ${clash.size ? `${clash.size} lights share DMX channels` : ''}${clash.size && over.length ? ' and ' : ''}${over.length ? `${over.length} run past address 512` : ''}: they will not work properly.`),
    h('button', { className: 'btn small primary', onclick: fixAddresses }, 'Fix addresses')) : '');
  addPreview();
  const tb = $('#fixTable');
  if (!fixtures().length) {
    tb.replaceChildren(h('tr', {}, h('td', { colSpan: 5, className: 'hint' }, 'Nothing patched yet. Add your lights above.')));
  } else {
    tb.replaceChildren(
      ...fixtures().map((f) =>
        h('tr', { className: clash.has(f.id) ? 'clash' : '', title: clash.has(f.id) ? 'This light shares DMX channels with another light' : '' },
          cell(h('input', { value: f.name, onchange: (e) => act('fixture.edit', { id: f.id, name: e.target.value }) })),
          cell(h('select', { onchange: (e) => act('fixture.edit', { id: f.id, profile: e.target.value }) }, ...profileOptions(f.profile))),
          cell(h('input', { type: 'number', min: 1, value: f.universe, onchange: (e) => act('fixture.edit', { id: f.id, universe: e.target.value }) })),
          cell(h('input', { type: 'number', min: 1, max: 512, value: f.address, title: `Uses ${f.address}–${f.address + profOf(f).footprint - 1}`, onchange: (e) => act('fixture.edit', { id: f.id, address: e.target.value }) })),
          h('td', { className: 'acts' }, h('button', { className: 'btn warn', onclick: () => confirm(`Remove "${f.name}"? It will also be removed from all cues and scenes.`) && act('fixture.delete', { fixtures: [f.id] }) }, '✕'))
        )
      )
    );
  }
}
// Where new lights will go, before you tap Add (same rules as the lighting computer)
function plan(profileId, count, universe, address) {
  const p = S.profiles[profileId];
  if (!p) return null;
  const n = p.footprint;
  const used = new Map();
  const usedIn = (u) => {
    if (!used.has(u)) {
      const m = new Uint8Array(513);
      for (const f of fixtures()) if (f.universe === u) for (let i = 0; i < profOf(f).footprint; i++) m[f.address + i] = 1;
      used.set(u, m);
    }
    return used.get(u);
  };
  const fits = (m, at, k) => { if (at < 1 || at + k - 1 > 512) return false; for (let i = 0; i < k; i++) if (m[at + i]) return false; return true; };
  const first = (m, k) => { for (let at = 1; at + k - 1 <= 512; at++) if (fits(m, at, k)) return at; return null; };
  let u = universe;
  let next = address || first(usedIn(u), n * count) || first(usedIn(u), n);
  for (let x = u + 1; !next && !address && x <= u + 16; x++) if ((next = first(usedIn(x), n))) u = x;
  if (!next) return { full: true, n };
  const out = [];
  for (let i = 0; i < count; i++) {
    let m = usedIn(u);
    if (!address && !fits(m, next, n)) {
      next = first(m, n);
      while (!next) { u++; m = usedIn(u); next = first(m, n); }
    }
    for (let c = 0; c < n; c++) m[next + c] = 1;
    out.push({ universe: u, address: next });
    next += n;
  }
  return { list: out, n };
}
const span = (list) => {
  const byU = new Map();
  for (const x of list) byU.set(x.universe, [...(byU.get(x.universe) || []), x.address]);
  return [...byU].map(([u, as]) => `universe ${u}, ${as.length === 1 ? `address ${as[0]}` : `addresses ${Math.min(...as)}–${Math.max(...as)}`}`).join(' and ');
};
function addPreview() {
  const f = $('#addForm');
  const el = $('#addPreview');
  if (!f || !el || !S.show) return;
  const count = Math.max(1, Math.min(128, Number(f.count.value) || 1));
  const r = plan(f.profile.value, count, Math.max(1, Number(f.universe.value) || 1), Number(f.address.value) || 0);
  if (!r) return el.replaceChildren();
  if (r.full) return el.replaceChildren(h('span', { className: 'warn' }, 'No room left on that universe.'));
  const p = S.profiles[f.profile.value];
  el.replaceChildren(
    h('span', {}, `${count} × ${r.n} channel${r.n === 1 ? '' : 's'} → ${span(r.list)}.`),
    count > 1 ? h('span', {}, ` They become the group "${(f.name.value.trim() || p.name.replace(/\s*\(.*\)$/, ''))}".`) : '',
    h('br'), h('small', {}, `Set each light to its address and to its ${r.n}-channel mode (the light's menu or DIP switches).`));
}
for (const n of ['profile', 'count', 'universe', 'address', 'name']) $('#addForm')[n].addEventListener('input', addPreview);

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (!d.address) delete d.address;
  const r = await act('fixture.add', d);
  if (r) {
    toast(`Added ${r.added.length} light${r.added.length === 1 ? '' : 's'}: ${span(r.added)}${r.group ? ` · group "${r.group}"` : ''}. Set each light to its address.`);
    e.target.name.value = '';
    e.target.address.value = '';
  }
});
$('#findLightType').onclick = () => {
  $('#oflQuery').scrollIntoView({ block: 'center', behavior: 'smooth' });
  $('#oflQuery').focus();
};

// Fix clashing addresses, and tell what to set on the lights that moved
async function fixAddresses() {
  const r = await act('fixture.readdress', {});
  if (!r) return;
  if (!r.moved.length) return toast('All addresses are fine');
  showSheet(r.moved.map((m) => m.id), `Moved ${r.moved.length} light${r.moved.length === 1 ? '' : 's'}: set ${r.moved.length === 1 ? 'it' : 'each one'} to its new address`);
}

// ----- address sheet: what to set on each light (print it for whoever is up the ladder) ----------
// DIP switches: switch 1 = 1, 2 = 2, 3 = 4 … 9 = 256 (switch 10 is often the mode)
const dip = (addr) => Array.from({ length: 9 }, (_, i) => (addr >> i) & 1);
function showSheet(onlyIds, title = 'Address sheet') {
  const list = fixtures().filter((f) => !onlyIds || onlyIds.includes(f.id)).sort((a, b) => a.universe - b.universe || a.address - b.address);
  const body = $('#sheetBody');
  body.replaceChildren(
    h('h3', {}, title),
    h('p', { className: 'hint' }, 'On each light, set the DMX address and the mode (number of channels). Lights with a display usually show it as A001 or d001. Lights with DIP switches: switch the ones marked ■ on.'),
    h('table', { className: 'tbl sheet' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Light'), h('th', {}, 'Type'), h('th', {}, 'Mode'), h('th', {}, 'Universe'), h('th', {}, 'Address'), h('th', {}, 'Display'), h('th', {}, 'DIP 1 – 9'))),
      h('tbody', {}, ...list.map((f) => {
        const p = profOf(f);
        return h('tr', {},
          h('td', {}, h('b', {}, f.name)), h('td', {}, (S.profiles[f.profile] || {}).name || f.profile), h('td', {}, `${p.footprint} ch`),
          h('td', {}, f.universe), h('td', {}, h('b', {}, f.address)), h('td', {}, h('code', {}, `A${String(f.address).padStart(3, '0')}`)),
          h('td', { className: 'dips' }, ...dip(f.address).map((on, i) => h('span', { className: on ? 'on' : '', title: `Switch ${i + 1} ${on ? 'on' : 'off'}` }, on ? '■' : '□'))));
      }))));
  $('#sheetDialog').showModal();
}
$('#sheetBtn').onclick = () => showSheet(null);
$('#sheetPrint').onclick = () => {
  document.body.classList.add('printing-sheet');
  window.print();
  setTimeout(() => document.body.classList.remove('printing-sheet'), 500);
};
$('#arrangeBtn').onclick = () => {
  S.arranging = !S.arranging;
  $('#arrangeWrap').hidden = !S.arranging;
  $('#arrangeBtn').textContent = S.arranging ? 'Done arranging' : 'Arrange stage';
  if (S.arranging) buildStage($('#arrangeStage'), 'arrange');
  renderLive();
};

function renderProfiles() {
  const list = Object.values(S.profiles);
  $('#profileList').replaceChildren(
    h('div', { className: 'proflist' },
      ...list.map((p) =>
        h('div', { className: 'profrow' },
          h('b', {}, p.name), p.source ? h('span', { className: 'src' }, p.source) : null,
          p.wheel ? h('span', { className: 'wheel', title: p.wheel.map((s) => s.name).join(', ') }, ...p.wheel.map((s) => h('i', { style: { background: s.color || '#888' } }))) : null,
          h('code', { title: p.channels }, p.channels),
          p.builtin ? null : h('select', { title: 'Intensity curve', onchange: (e) => act('profile.save', { id: p.id, name: p.name, curve: e.target.value, ...(p.imported ? {} : { channels: p.channels }) }) },
            ...[['linear', 'Linear'], ['square', 'Tungsten (square)'], ['scurve', 'S-curve'], ['led', 'LED (smooth)']].map(([v, l]) => h('option', { value: v, selected: (p.curve || 'linear') === v }, l))),
          p.builtin
            ? h('button', { className: 'btn small', title: 'Copy into a new custom type', onclick: () => editProfile({ name: `${p.name} (copy)`, channels: p.channels }) }, 'Copy')
            : [p.imported ? null : h('button', { className: 'btn small', onclick: () => editProfile(p) }, 'Edit'),
               h('button', { className: 'btn small warn', onclick: () => confirm(`Delete type "${p.name}"?`) && act('profile.delete', { id: p.id }) }, '✕')]
        )
      )
    )
  );
}
function editProfile(p) {
  const f = $('#profForm');
  f.id.value = p.id || '';
  f.name.value = p.name;
  f.channels.value = p.channels;
  $('#profFormTitle').textContent = p.id ? `Edit "${p.name}"` : 'New fixture type';
  f.name.focus();
}
$('#profCancel').onclick = () => editProfile({ name: '', channels: '' });
$('#profForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (await act('profile.save', d)) {
    toast('Fixture type saved');
    editProfile({ name: '', channels: '' });
  }
});

export { profileOptions, renderPatch, renderProfiles, editProfile };
