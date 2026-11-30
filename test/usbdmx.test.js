'use strict';
// USB-DMX: packets, status, reconnect after unplugging (a temporary file stands in for the device).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UsbDmx, enttecProPacket } = require('../lib/usbdmx');

const quiet = { warn() {}, log() {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('Enttec Pro packet layout', () => {
  const data = new Uint8Array(512);
  data[0] = 255;
  data[511] = 7;
  const p = enttecProPacket(data);
  assert.strictEqual(p.length, 518);
  assert.deepStrictEqual([p[0], p[1], p[2], p[3], p[4], p[5], p[516], p[517]], [0x7e, 6, 0x01, 0x02, 0, 255, 7, 0xe7]);
});

test('sends the chosen universe to the device and reports its status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-usb-'));
  const dev = path.join(dir, 'cu.usbserial-EN000001');
  fs.writeFileSync(dev, '');
  const usb = new UsbDmx(quiet);
  try {
    assert.strictEqual(usb.status.state, 'off');
    usb.configure({ enabled: true, port: dev, universe: 2 });
    for (let i = 0; i < 50 && usb.status.state !== 'connected'; i++) await wait(20);
    assert.strictEqual(usb.status.state, 'connected');
    assert.match(usb.status.message, /Sending to cu\.usbserial-EN000001/);
    const u1 = new Uint8Array(512).fill(1), u2 = new Uint8Array(512).fill(2);
    usb.send(new Map([[1, u1], [2, u2]]));
    await wait(50);
    const written = fs.readFileSync(dev);
    assert.strictEqual(written.length, 518);
    assert.strictEqual(written[5], 2, 'universe 2 was sent');
    // A missing device is reported and looked for again
    usb.configure({ enabled: true, port: path.join(dir, 'not-there'), universe: 1 });
    await wait(50);
    assert.strictEqual(usb.status.state, 'searching');
    usb.configure({ enabled: false, port: '', universe: 1 });
    assert.strictEqual(usb.status.state, 'off');
  } finally {
    usb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('several interfaces: each automatic one takes its own box and sends its own universe', async () => {
  const { Output } = require('../lib/output');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-usb-'));
  const devs = ['cu.usbserial-EN000001', 'cu.usbserial-EN000002', 'cu.usbserial-EN000003'].map((n) => path.join(dir, n));
  let plugged = devs.slice(0, 2);
  for (const d of devs) fs.writeFileSync(d, '');
  const real = UsbDmx.findDevices;
  UsbDmx.findDevices = async () => plugged.map((p) => ({ path: p, name: path.basename(p) }));
  const out = new Output(quiet);
  const settings = { enttec: true, artnet: false, sacn: false, usb: [{ port: '', universe: 1 }, { port: '', universe: 2 }, { port: '', universe: 3 }] };
  try {
    out.configure(settings);
    for (let i = 0; i < 100 && out.usbs.filter((u) => u.status.state === 'connected').length < 2; i++) await wait(20);
    const st = out.usbStatus();
    assert.deepStrictEqual(st.list.map((x) => x.state), ['connected', 'connected', 'searching'], 'two boxes plugged in: the third waits');
    assert.match(st.list[2].message, /another USB-DMX interface/);
    assert.strictEqual(st.state, 'searching');
    assert.match(st.message, /Universe 1: Sending to .*EN000001 · Universe 2: Sending to .*EN000002/);
    // Plug in a third box: it is found by itself
    plugged = devs;
    await out.usbs[2].connect();
    for (let i = 0; i < 50 && out.usbs[2].status.state !== 'connected'; i++) await wait(20);
    assert.strictEqual(out.usbStatus().state, 'connected');
    out.send(new Map([[1, new Uint8Array(512).fill(11)], [2, new Uint8Array(512).fill(22)], [3, new Uint8Array(512).fill(33)]]));
    await wait(80);
    assert.deepStrictEqual(devs.map((d) => fs.readFileSync(d)[5]), [11, 22, 33], 'each box gets its own universe');
    // Fewer interfaces: the extra one is closed
    out.configure({ ...settings, usb: [{ port: devs[1], universe: 5 }] });
    assert.strictEqual(out.usbs.length, 1);
    out.configure({ ...settings, enttec: false });
    assert.strictEqual(out.usbStatus().state, 'off');
  } finally {
    UsbDmx.findDevices = real;
    out.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('old show files: the single interface becomes the first in the list', () => {
  const { cleanUsb } = require('../lib/usblist');
  const s = { enttecPort: '/dev/cu.usbserial-X', enttecUniverse: 3 };
  assert.deepStrictEqual(cleanUsb(s), [{ port: '/dev/cu.usbserial-X', universe: 3 }]);
  const t = { usb: [{ port: '', universe: 0 }, { universe: '7' }] };
  cleanUsb(t);
  assert.deepStrictEqual(t.usb, [{ port: '', universe: 1 }, { port: '', universe: 7 }]);
  assert.strictEqual(t.enttecUniverse, 1);
});
