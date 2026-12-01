'use strict';
// Adding lights: free room, the next universe when full, a group; fixing clashing addresses;
// USB-DMX interface settings.
const test = require('node:test');
const assert = require('node:assert');
const { Engine, emptyShow } = require('../lib/engine');

const overlaps = (e) => {
  const seen = new Map();
  for (const f of e.show.fixtures) {
    const n = e.profiles[f.profile].footprint;
    for (let i = 0; i < n; i++) {
      const k = `${f.universe}:${f.address + i}`;
      if (seen.has(k)) return `${f.name} and ${seen.get(k)} at ${k}`;
      seen.set(k, f.name);
    }
  }
  return null;
};

test('new lights never land on top of other lights', () => {
  const e = new Engine(emptyShow());
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 2, name: 'A' }); // 1-10
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', name: 'B', address: 14 }); // 14-18: a gap of 3 before it
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 4, name: 'Front' });
  assert.strictEqual(overlaps(e), null);
  assert.deepStrictEqual(e.lastResult.added.map((x) => x.address), [19, 24, 29, 34], 'side by side after B, not in the small gap');
  assert.strictEqual(e.lastResult.group, 'Front');
  const g = e.show.groups.find((x) => x.name === 'Front');
  assert.strictEqual(g.fixtures.length, 4);
  // More of the same name join the group
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 2, name: 'Front' });
  assert.strictEqual(g.fixtures.length, 6);
  assert.strictEqual(e.show.groups.filter((x) => x.name === 'Front').length, 1);
  // One light: no group; group: false: no group
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', name: 'Solo' });
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 2, name: 'Side', group: false });
  assert.ok(!e.show.groups.some((x) => x.name === 'Solo' || x.name === 'Side'));
  // A gap that fits one light is used when the block does not fit anywhere else… only if needed
  assert.strictEqual(overlaps(e), null);
});

test('a full universe carries on in the next one', () => {
  const e = new Engine(emptyShow());
  e.dispatch({ type: 'fixture.add', profile: 'wash', count: 45, name: 'Movers' }); // 12 ch: 42 fit in 512
  assert.deepStrictEqual(e.lastResult.universes, [1, 2]);
  assert.strictEqual(e.show.fixtures.filter((f) => f.universe === 1).length, 42);
  assert.deepStrictEqual(e.show.fixtures.filter((f) => f.universe === 2).map((f) => f.address), [1, 13, 25]);
  assert.strictEqual(overlaps(e), null);
  // Everything after a full universe goes straight to the next
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 2, name: 'Pars' });
  assert.deepStrictEqual(e.lastResult.added.map((x) => `${x.universe}.${x.address}`), ['1.505', '2.37'], 'the last free room on 1, then 2');
  // A typed address is kept as it is
  assert.throws(() => e.dispatch({ type: 'fixture.add', profile: 'wash', name: 'X', address: 510 }), /runs past 512/);
});

test('Fix addresses: clashing lights move to free room and you are told where', () => {
  const e = new Engine(emptyShow());
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', count: 3, name: 'Front' }); // 1, 6, 11
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', name: 'Clash', address: 3 });
  e.dispatch({ type: 'fixture.add', profile: 'drgbw', name: 'Fine', address: 100 });
  assert.ok(overlaps(e));
  e.dispatch({ type: 'fixture.readdress' });
  assert.strictEqual(overlaps(e), null);
  const moved = e.lastResult.moved;
  assert.deepStrictEqual(moved.map((m) => [m.name, m.from.address, m.universe, m.address]), [['Clash', 3, 1, 16]], 'only the clashing one moves, to the first free room');
  assert.strictEqual(e.show.fixtures.find((f) => f.name === 'Fine').address, 100, 'others stay');
  // Nothing to do
  assert.strictEqual(e.dispatch({ type: 'fixture.readdress' }).show, false, 'nothing changed');
  assert.deepStrictEqual(e.lastResult.moved, []);
  // Pack everything
  e.dispatch({ type: 'fixture.readdress', all: true });
  assert.deepStrictEqual(e.show.fixtures.map((f) => f.address), [1, 6, 11, 16, 21]);
});

test('USB-DMX interfaces in the settings', () => {
  const e = new Engine(emptyShow());
  assert.deepStrictEqual(e.show.settings.usb, [{ port: '', universe: 1 }]);
  e.dispatch({ type: 'settings.update', settings: { usb: [{ port: '', universe: 1 }, { port: '/dev/cu.usbserial-EN2', universe: 2 }] } });
  assert.strictEqual(e.show.settings.usb.length, 2);
  assert.throws(() => e.dispatch({ type: 'settings.update', settings: { usb: [{ universe: 1 }, { universe: 1 }] } }), /its own universe/);
  assert.throws(() => e.dispatch({ type: 'settings.update', settings: { usb: [{ port: 'COM3', universe: 1 }, { port: 'COM3', universe: 2 }] } }), /same device/);
  // The old single-interface fields change the first one
  e.dispatch({ type: 'settings.update', settings: { enttecUniverse: 4 } });
  assert.deepStrictEqual(e.show.settings.usb.map((u) => u.universe), [4, 2]);
});
