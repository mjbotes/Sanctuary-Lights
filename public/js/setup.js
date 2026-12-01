// Setup tab: output, network, MIDI, show file, DMX monitor.
import { on, $, S, act, authHeaders, h, selected, toast } from './core.js';
import { renderOscStatus } from './palette.js';
import { renderPpStatus } from './propresenter.js';
import { renderMidiSettings } from './songs.js';

// ----- setup tab ----------------------------------------------------------
let ifaces = [];
function renderSettings() {
  const f = $('#setForm');
  if (f.contains(document.activeElement)) return;
  const s = S.show.settings;
  f.name.value = S.show.name || '';
  f.artnet.checked = s.artnet;
  f.artnetTarget.value = s.artnetTarget;
  f.artnetBase.value = String(s.artnetBase || 0);
  f.sacn.checked = s.sacn;
  f.sacnUnicast.value = s.sacnUnicast || '';
  f.sacnPriority.value = s.sacnPriority;
  f.enttec.checked = s.enttec;
  f.fps.value = s.fps;
  f.tcEnabled.checked = !!s.tcEnabled;
  const inp = s.input || {};
  f.inputEnabled.checked = !!inp.enabled;
  f.inputProtocol.value = inp.protocol || 'artnet';
  f.inputMode.value = inp.mode || 'merge';
  f.noteBase.value = s.noteBase ?? 36;
  const pp = s.pp || {};
  f.ppEnabled.checked = !!pp.enabled;
  f.ppHost.value = pp.host || '';
  f.ppPort.value = pp.port || 1025;
  f.ppSections.checked = pp.sections !== false;
  f.ppSongs.checked = pp.songs !== false;
  f.ppColorMode.value = pp.colorMode || 'off';
  f.screenProtect.value = s.screenProtect || 'warn';
  f.ppColorTarget.value = pp.colorTarget || 'primary';
  f.oscEnabled.checked = !s.osc || s.osc.enabled !== false;
  f.oscPort.value = (s.osc && s.osc.port) || 8000;
  renderOscStatus();
  $('#ppColorGroups').replaceChildren(...S.show.groups.map((g) => {
    const on = (pp.colorGroups || []).includes(g.id);
    return h('button', { type: 'button', className: `chip${on ? ' on' : ''}`, style: on ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}, onclick: () => {
      const list = new Set(pp.colorGroups || []);
      on ? list.delete(g.id) : list.add(g.id);
      act('settings.update', { settings: { pp: { colorGroups: [...list] } } });
    } }, `${on ? '✓ ' : ''}${g.name}`);
  }));
  renderPpStatus();
  f.pcSelectsSong.checked = s.pcSelectsSong !== false;
  renderIfaces();
  renderMidiSettings();
}
function renderIfaces() {
  const s = S.show.settings;
  $('#ifaceSelect').replaceChildren(
    h('option', { value: '' }, 'Automatic'),
    ...ifaces.map((i) => h('option', { value: i.address, selected: i.address === s.sacnInterface }, `${i.name} – ${i.address}`))
  );
}
async function loadInfo() {
  try {
    const info = await (await fetch('/api/info')).json();
    ifaces = info.interfaces;
    if (S.show) renderIfaces();
    $('#dataDir').textContent = `Saved automatically to ${info.dataDir} on the lighting computer. Backups are kept in its "backups" folder.`;
    $('#urls').replaceChildren(
      ...(ifaces.length
        ? ifaces.map((i) => h('div', {}, h('code', {}, `http://${i.address}:${info.port}`), ` (${i.name})`))
        : [h('div', {}, 'No network found.')]),
      h('p', {}, 'Connect the iPad to the same Wi-Fi as the lighting computer, open this address in Safari, then use Share → Add to Home Screen.')
    );
    $('#outErr').textContent = info.outputError || '';
  } catch {}
}
$('#setForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const settings = {
    artnet: f.artnet.checked, artnetTarget: f.artnetTarget.value, artnetBase: Number(f.artnetBase.value),
    sacn: f.sacn.checked, sacnInterface: f.sacnInterface.value, sacnUnicast: f.sacnUnicast.value, sacnPriority: f.sacnPriority.value,
    enttec: f.enttec.checked, fps: f.fps.value,
    tcEnabled: f.tcEnabled.checked,
    input: { enabled: f.inputEnabled.checked, protocol: f.inputProtocol.value, mode: f.inputMode.value },
    pp: { enabled: f.ppEnabled.checked, host: f.ppHost.value, port: f.ppPort.value, sections: f.ppSections.checked, songs: f.ppSongs.checked, colorMode: f.ppColorMode.value, colorTarget: f.ppColorTarget.value },
    osc: { enabled: f.oscEnabled.checked, port: f.oscPort.value },
    screenProtect: f.screenProtect.value,
    midiInput: f.midiInput.value, midiOutput: f.midiOutput.value, midiChannel: f.midiChannel.value, noteBase: f.noteBase.value, pcSelectsSong: f.pcSelectsSong.checked,
  };
  if (await act('settings.update', { settings, name: f.name.value })) toast('Settings saved');
  document.activeElement.blur();
});
$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const show = JSON.parse(await file.text());
    if (confirm(`Load "${show.name || file.name}"? This replaces the current show (a backup of the current one was kept when the app started; download one first to be safe).`))
      if (await act('show.load', { show })) toast('Show loaded');
  } catch {
    toast('That file could not be read', true);
  }
});
$('#newShow').onclick = () => confirm('Start an empty show? Download a backup first if you want to keep the current one.') && act('show.new');
$('#demoShow').onclick = () => confirm('Replace the current show with the demo show?') && act('show.new', { demo: true });

// DMX monitor (polls only while the Setup tab is open)
async function pollDmx() {
  if (S.tab === 'setup' && !document.hidden) {
    try {
      const sel = $('#monUniverse');
      const u = Number(sel.value) || 1;
      const d = await (await fetch(`/api/dmx?u=${u}`)).json();
      const opts = d.universes.length ? d.universes : [1];
      if (sel.options.length !== opts.length) sel.replaceChildren(...opts.map((x) => h('option', { value: x, selected: x === u }, `Universe ${x}`)));
      const mon = $('#dmxMon');
      if (mon.children.length !== 512) mon.replaceChildren(...Array.from({ length: 512 }, () => h('div', {}, '', h('i'))));
      d.data.forEach((v, i) => {
        const cellEl = mon.children[i];
        cellEl.firstChild.nodeValue = v ? String(v) : String(i + 1);
        cellEl.className = v ? 'v' : '';
        cellEl.title = `Channel ${i + 1}: ${v}`;
        cellEl.lastChild.style.width = `${(v / 255) * 100}%`;
      });
    } catch {}
  }
  setTimeout(pollDmx, 300);
}

export { ifaces, renderSettings, renderIfaces, loadInfo, pollDmx };

// USB-DMX interfaces: one row per interface (its universe, which box, and whether it is sending)
let usbDevices = [];
async function loadUsbDevices() {
  try {
    const j = await fetch('/api/usb/devices', { headers: authHeaders() }).then((r) => r.json());
    usbDevices = j.ok ? j.devices : [];
  } catch {
    usbDevices = [];
  }
  renderUsbStatus();
}
function saveUsb(list) {
  act('settings.update', { settings: { usb: list } });
}
function renderUsbStatus() {
  const box = $('#usbList');
  if (!box || !S.show) return;
  const s = S.show.settings;
  const list = s.usb || [{ port: '', universe: 1 }];
  const st = (S.usb && S.usb.list) || [];
  const universes = [...new Set(S.show.fixtures.map((f) => f.universe))].sort((a, b) => a - b);
  const rows = list.map((it, i) => {
    const now = st[i];
    const dot = !s.enttec ? '' : now && now.state === 'connected' ? 'ok' : 'wait';
    const dev = h('select', { title: 'Which box', onchange: (e) => saveUsb(list.map((x, j) => (j === i ? { ...x, port: e.target.value } : x))) },
      h('option', { value: '' }, 'Automatic'),
      ...usbDevices.map((d) => h('option', { value: d.path, selected: d.path === it.port }, d.name)),
      ...(it.port && !usbDevices.some((d) => d.path === it.port) ? [h('option', { value: it.port, selected: true }, `${it.port} (not plugged in)`)] : []));
    const uni = h('input', { type: 'number', min: 1, value: it.universe, style: { width: '70px' }, title: 'Universe this box sends',
      onchange: (e) => saveUsb(list.map((x, j) => (j === i ? { ...x, universe: Number(e.target.value) || 1 } : x))) });
    const count = S.show.fixtures.filter((f) => f.universe === it.universe).length;
    return h('div', { className: 'usbrow' },
      h('span', { className: `dot ${dot}` }),
      h('b', {}, `Interface ${i + 1}`),
      h('label', {}, 'Universe ', uni),
      dev,
      h('button', { type: 'button', className: 'btn tiny', title: 'Blink every light on this universe, to see which box drives them', disabled: !count,
        onclick: () => act('fixture.identify', { fixtures: S.show.fixtures.filter((f) => f.universe === it.universe).map((f) => f.id), seconds: 6 }) }, `Blink its ${count} light${count === 1 ? '' : 's'}`),
      list.length > 1 ? h('button', { type: 'button', className: 'btn tiny', title: 'Remove this interface', onclick: () => saveUsb(list.filter((_, j) => j !== i)) }, '×') : '',
      h('small', { className: 'usbmsg' }, s.enttec ? (now ? now.message : '') : 'Off'));
  });
  const free = universes.find((u) => !list.some((x) => x.universe === u)) || Math.max(...list.map((x) => x.universe)) + 1;
  box.replaceChildren(...rows,
    h('div', { className: 'row wrap', style: { gap: '8px', marginTop: '4px' } },
      list.length < 8 ? h('button', { type: 'button', className: 'btn small', onclick: () => saveUsb([...list, { port: '', universe: free }]) }, `+ Another interface (universe ${free})`) : '',
      h('button', { type: 'button', className: 'btn small', onclick: loadUsbDevices }, `↻ Look for boxes${usbDevices.length ? ` (${usbDevices.length} plugged in)` : ''}`)),
    universes.some((u) => !list.some((x) => x.universe === u)) && !s.artnet && !s.sacn
      ? h('p', { className: 'hint warn' }, `Lights on universe ${universes.filter((u) => !list.some((x) => x.universe === u)).join(', ')} are not sent by any interface. Add an interface for it, or move those lights.`) : '');
}
on('state', renderUsbStatus);
on('tab', () => S.tab === 'setup' && loadUsbDevices());
setTimeout(loadUsbDevices, 1500);

// Browsers without Web MIDI (Safari on iPad / Mac): hide the option instead of letting it fail
if (!navigator.requestMIDIAccess && $('#webMidi')) $('#webMidi').closest('label').hidden = true;
