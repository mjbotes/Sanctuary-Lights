'use strict';
// Actions – Patch: fixtures, fixture types, groups, 3D stage, MVR import. Each action runs with `this` = the engine; return { show: true } when the saved show changed.
const { parseChannels } = require('../../profiles');
const { uid, clamp01, round4, num, ids } = require('../util');

module.exports = {

  // Patch
  // Add lights: { profile, count, name, universe, address?, group? }
  // Without an address, each light goes to the next free room (never on top of another light), and
  // when the universe is full the rest go on the next universe. Several lights become a group
  // with their name (group: false to skip). lastResult lists where each one went.
  'fixture.add'(a) {
    const prof = this.profiles[a.profile];
    if (!prof) throw new Error('Choose a fixture type');
    const count = Math.max(1, Math.min(128, Math.floor(num(a.count ?? 1, 'Count'))));
    let universe = Math.floor(num(a.universe ?? 1, 'Universe'));
    const baseName = String(a.name || '').trim() || prof.name.replace(/\s*\(.*\)$/, '');
    const rowY = Math.min(0.9, 0.15 + (new Set(this.show.fixtures.map((f) => f.y)).size % 6) * 0.15);
    const added = [];
    // Room taken so far, per universe (including the lights being added)
    const used = new Map();
    const usedIn = (u) => {
      if (!used.has(u)) {
        const m = new Uint8Array(513);
        for (const { fixture, prof: p } of this.fixtureMap.values()) if (fixture.universe === u) for (let i = 0; i < p.footprint; i++) m[fixture.address + i] = 1;
        used.set(u, m);
      }
      return used.get(u);
    };
    const fits = (m, at, n) => { if (at < 1 || at + n - 1 > 512) return false; for (let i = 0; i < n; i++) if (m[at + i]) return false; return true; };
    const firstFree = (m, n) => { for (let at = 1; at + n - 1 <= 512; at++) if (fits(m, at, n)) return at; return null; };
    const fixed = a.address ? Math.floor(num(a.address, 'Address')) : null;
    // Keep them side by side when there is room for all of them in one block
    let next = fixed || firstFree(usedIn(universe), prof.footprint * count) || firstFree(usedIn(universe), prof.footprint);
    if (!next && fixed === null) {
      // This universe is full: the next one with room
      for (let u = universe + 1; u <= universe + 16 && !next; u++) if ((next = firstFree(usedIn(u), prof.footprint))) universe = u;
    }
    if (!next) throw new Error(`No room left in universe ${universe}`);
    for (let i = 0; i < count; i++) {
      let m = usedIn(universe);
      if (fixed === null && !fits(m, next, prof.footprint)) {
        next = firstFree(m, prof.footprint);
        while (!next && universe < 63999) {
          universe++;
          m = usedIn(universe);
          next = firstFree(m, prof.footprint);
        }
      }
      const f = {
        id: uid(),
        name: count > 1 ? `${baseName} ${i + 1}` : baseName,
        profile: a.profile,
        universe,
        address: next,
        x: round4((i + 1) / (count + 1)),
        y: rowY,
      };
      this.validatePatch(f, prof);
      for (let c = 0; c < prof.footprint; c++) m[next + c] = 1;
      added.push(f);
      next += prof.footprint;
    }
    this.show.fixtures.push(...added);
    // A group with their name, so they can be faded, coloured and busked together
    let group = null;
    if (count > 1 && a.group !== false) {
      group = this.show.groups.find((g) => g.name.toLowerCase() === baseName.toLowerCase());
      if (group) group.fixtures.push(...added.map((f) => f.id));
      else this.show.groups.push((group = { id: uid(), name: baseName.slice(0, 40), fixtures: added.map((f) => f.id) }));
    }
    this.lastResult = {
      added: added.map((f) => ({ id: f.id, name: f.name, universe: f.universe, address: f.address, channels: prof.footprint })),
      group: group ? group.name : null,
      universes: [...new Set(added.map((f) => f.universe))],
    };
    return { show: true };
  },

  // Fix the addresses: lights that share channels with another light (or run past 512) move to free
  // room. With all: true, every light is packed in order (universe by universe, no gaps).
  // lastResult.moved tells you which lights to set to which address.
  'fixture.readdress'(a) {
    const order = [...this.show.fixtures];
    const moved = [];
    const used = new Map();
    const usedIn = (u) => (used.has(u) ? used.get(u) : (used.set(u, new Uint8Array(513)), used.get(u)));
    const fits = (m, at, n) => { if (at < 1 || at + n - 1 > 512) return false; for (let i = 0; i < n; i++) if (m[at + i]) return false; return true; };
    const take = (m, at, n) => { for (let i = 0; i < n; i++) m[at + i] = 1; };
    const later = [];
    for (const f of order) {
      const p = this.profiles[f.profile];
      if (!p) continue;
      if (!a.all && fits(usedIn(f.universe), f.address, p.footprint)) take(usedIn(f.universe), f.address, p.footprint);
      else later.push(f);
    }
    for (const f of later) {
      const p = this.profiles[f.profile];
      let u = f.universe, at = null;
      while (!at && u < 63999) {
        const m = usedIn(u);
        for (let x = 1; x + p.footprint - 1 <= 512; x++) if (fits(m, x, p.footprint)) { at = x; break; }
        if (!at) u++;
      }
      take(usedIn(u), at, p.footprint);
      if (u !== f.universe || at !== f.address) {
        moved.push({ id: f.id, name: f.name, from: { universe: f.universe, address: f.address }, universe: u, address: at });
        f.universe = u;
        f.address = at;
      }
    }
    this.lastResult = { moved };
    return moved.length ? { show: true } : undefined;
  },

  // Blink lights white to find them: fixtures = [] or on: false stops it.
  'fixture.identify'(a) {
    const list = ids(a).filter((id) => this.fixtureMap.has(id));
    this.rt.identify = a.on === false || !list.length ? null : { ids: list, until: Date.now() + Math.max(1, Math.min(60, Number(a.seconds) || 8)) * 1000 };
  },

  'fixture.edit'(a) {
    const f = this.show.fixtures[this.findIndex(this.show.fixtures, a.id)];
    const next = { ...f };
    if (a.name !== undefined) next.name = String(a.name).slice(0, 60) || f.name;
    if (a.profile !== undefined) next.profile = a.profile;
    if (a.universe !== undefined) next.universe = Math.floor(num(a.universe, 'Universe'));
    if (a.address !== undefined) next.address = Math.floor(num(a.address, 'Address'));
    if (a.x !== undefined) next.x = round4(clamp01(num(a.x, 'x')));
    if (a.y !== undefined) next.y = round4(clamp01(num(a.y, 'y')));
    const vec = (v, name) => {
      if (v === null) return undefined;
      const o = { x: num(v.x, name), y: num(v.y, name), z: num(v.z, name) };
      for (const k of 'xyz') if (Math.abs(o[k]) > 1000) throw new Error(`${name} is too far away`);
      return { x: round4(o.x), y: round4(o.y), z: round4(o.z) };
    };
    if (a.pos3d !== undefined) next.pos3d = vec(a.pos3d, 'Position');
    if (a.aim !== undefined) next.aim = vec(a.aim, 'Aim');
    if (a.beam !== undefined) next.beam = Math.max(2, Math.min(90, num(a.beam, 'Beam angle')));
    const prof = this.profiles[next.profile];
    if (!prof) throw new Error('Unknown fixture type');
    this.validatePatch(next, prof);
    Object.assign(f, next);
    if (a.profile !== undefined) delete this.programmer[f.id];
    return { show: true };
  },

  'fixture.delete'(a) {
    const del = new Set(ids(a));
    this.show.fixtures = this.show.fixtures.filter((f) => !del.has(f.id));
    for (const g of this.show.groups) g.fixtures = g.fixtures.filter((id) => !del.has(id));
    for (const list of [this.show.cues, this.show.scenes, this.show.looks]) for (const c of list) for (const id of del) delete c.values[id];
    for (const id of del) delete this.programmer[id];
    return { show: true };
  },

  'stage3d.set'(a) {
    const st = this.show.stage3d;
    if (a.stage) {
      const w = num(a.stage.w ?? st.stage.w, 'Width'), d = num(a.stage.d ?? st.stage.d, 'Depth'), h = num(a.stage.h ?? st.stage.h, 'Height');
      st.stage = { w: Math.max(1, Math.min(200, w)), d: Math.max(1, Math.min(200, d)), h: Math.max(0, Math.min(10, h)) };
    }
    if (a.screens) {
      if (!Array.isArray(a.screens)) throw new Error('screens must be a list');
      const n = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
      st.screens = a.screens.slice(0, 20).map((x) => ({
        id: x.id || uid(), name: String(x.name || 'Screen').slice(0, 40), kind: x.kind === 'led' ? 'led' : 'projector',
        x: n(x.x, 0, -200, 200), y: n(x.y, 3, -10, 60), z: n(x.z, -5.9, -200, 200),
        w: n(x.w, 4, 0.2, 60), h: n(x.h, 2.25, 0.2, 40), rotY: n(x.rotY, 0, -360, 360), rotX: n(x.rotX, 0, -90, 90),
        protect: x.protect !== false, slides: x.slides !== false,
      }));
    }
    if (a.models) {
      if (!Array.isArray(a.models)) throw new Error('models must be a list');
      st.models = a.models.slice(0, 200).map((m) => ({
        file: String(m.file).replace(/[^a-zA-Z0-9._\/-]/g, '').replace(/\.\.+/g, '.'),
        name: String(m.name || m.file).slice(0, 80),
        x: Number(m.x) || 0, y: Number(m.y) || 0, z: Number(m.z) || 0,
        rotX: Number(m.rotX) || 0, rotY: Number(m.rotY) || 0,
        scale: Number(m.scale) > 0 ? Number(m.scale) : 1,
        matrix: Array.isArray(m.matrix) && m.matrix.length === 16 ? m.matrix.map(Number) : null,
      }));
    }
    return { show: true };
  },

  // Apply an imported MVR (fixtures with positions and patch, plus stage geometry).
  'mvr.apply'(a) {
    if (!Array.isArray(a.fixtures)) throw new Error('Nothing to import');
    if (a.replace) {
      this.actions['fixture.delete'].call(this, { fixtures: this.show.fixtures.map((f) => f.id) });
      for (const g of this.show.groups.filter((x) => !x.fixtures.length)) delete this.rt.busk[g.id];
      this.show.groups = this.show.groups.filter((x) => x.fixtures.length);
      this.compile();
    }
    const xs = a.fixtures.map((f) => f.pos3d.x), zs = a.fixtures.map((f) => f.pos3d.z);
    const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const skipped = [];
    for (const f of a.fixtures) {
      const prof = this.profiles[f.profile];
      if (!prof) { skipped.push(f.name); continue; }
      const fx = {
        id: uid(), name: String(f.name).slice(0, 60), profile: f.profile,
        universe: Math.floor(num(f.universe || 1, 'Universe')), address: Math.floor(num(f.address || 1, 'Address')),
        x: round4(maxX > minX ? 0.05 + 0.9 * (f.pos3d.x - minX) / (maxX - minX) : 0.5),
        y: round4(maxZ > minZ ? 0.1 + 0.8 * (f.pos3d.z - minZ) / (maxZ - minZ) : 0.5),
        pos3d: f.pos3d, aim: f.aim || null, beam: f.beam || 25,
      };
      try {
        this.validatePatch(fx, prof);
      } catch {
        skipped.push(f.name);
        continue;
      }
      this.show.fixtures.push(fx);
    }
    if (Array.isArray(a.models)) this.actions['stage3d.set'].call(this, { models: [...(a.keepModels ? this.show.stage3d.models : []), ...a.models] });
    this.lastImportSkipped = skipped;
    return { show: true };
  },

  'profile.save'(a) {
    const id = a.id && this.show.profiles[a.id] ? a.id : `custom-${uid()}`;
    const old = this.show.profiles[id];
    const name = String(a.name ?? (old && old.name) ?? '').trim();
    if (!name) throw new Error('Give the fixture type a name');
    // Imported types keep their channel list; only name and curve can change
    const keepList = old && old.channelList && a.channels === undefined;
    const channels = keepList ? old.channelList : a.channels;
    parseChannels(channels); // throws if invalid
    if (old) {
      const footprint = parseChannels(channels).length;
      for (const f of this.show.fixtures) if (f.profile === id && f.address + footprint - 1 > 512) throw new Error(`${f.name} would run past channel 512`);
    }
    const curve = ['linear', 'square', 'scurve', 'led'].includes(a.curve) ? a.curve : (old && old.curve) || undefined;
    this.show.profiles[id] = keepList ? { ...old, name, curve } : { name, channels: String(channels).trim(), curve };
    return { show: true };
  },

  // Add fixture types from GDTF / Open Fixture Library files (parsed by lib/fixtures.js)
  'profile.import'(a) {
    const list = Array.isArray(a.profiles) ? a.profiles.slice(0, 100) : [];
    if (!list.length) throw new Error('No fixture types to import');
    const added = [];
    for (const p of list) {
      const channelList = parseChannels(p.channelList || []); // cleans and checks
      const name = String(p.name || 'Imported fixture').slice(0, 80);
      // Same name already imported: replace it (fixtures using it keep working)
      const existing = Object.entries(this.show.profiles).find(([, v]) => v.channelList && v.name === name);
      const id = existing ? existing[0] : `imp-${uid()}`;
      this.show.profiles[id] = { name, channelList, curve: p.curve || 'linear', source: String(p.source || '').slice(0, 40) || undefined };
      added.push({ id, name, key: p.key });
    }
    this.lastImportedProfiles = added;
    return { show: true };
  },

  'profile.delete'(a) {
    if (!this.show.profiles[a.id]) throw new Error('Only custom types can be deleted');
    if (this.show.fixtures.some((f) => f.profile === a.id)) throw new Error('Fixtures still use this type');
    delete this.show.profiles[a.id];
    return { show: true };
  },

  'group.save'(a) {
    const name = String(a.name || '').trim();
    if (!name) throw new Error('Give the group a name');
    const fixtures = ids(a).filter((id) => this.fixtureMap.has(id));
    if (!fixtures.length) throw new Error('Select some fixtures first');
    const existing = a.id && this.show.groups.find((g) => g.id === a.id);
    if (existing) Object.assign(existing, { name, fixtures });
    else this.show.groups.push({ id: uid(), name, fixtures });
    return { show: true };
  },

  'group.delete'(a) {
    this.show.groups.splice(this.findIndex(this.show.groups, a.id), 1);
    delete this.rt.busk[a.id];
    return { show: true };
  },
};
