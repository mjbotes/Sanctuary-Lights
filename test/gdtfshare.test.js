'use strict';
// GDTF Share: account, list, search with the Open Fixture Library, download, session renewal, caching
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeZip } = require('./helpers/zip');
const { GDTF_XML } = require('./helpers/gdtf');
const { GdtfShare } = require('../lib/gdtfshare');
const { loadConfig } = require('../lib/server/config');
const { App } = require('../lib/server/app');

const quiet = { log() {}, warn() {}, error() {} };
const LIST = [
  // Two revisions of the same fixture type: only the newest is shown
  { rid: 101, fixture: 'Spot 300', manufacturer: 'Example Lighting', revision: 'v1', uploader: 'Manuf.', rating: '4.0', uuid: 'A', lastModified: '1600000000', version: '1.1', modes: [{ name: 'Standard', dmxfootprint: 8 }] },
  { rid: 102, fixture: 'Spot 300', manufacturer: 'Example Lighting', revision: 'v2', uploader: 'Manuf.', rating: '4.5', uuid: 'A', lastModified: '1700000000', version: '1.2', modes: [{ name: 'Standard', dmxfootprint: 8 }, { name: 'Basic', dmxfootprint: 1 }] },
  { rid: 200, fixture: 'Spot 300 Copy', manufacturer: 'Example Lighting', revision: 'x', uploader: 'User', rating: '2', uuid: 'B', lastModified: '1700000000', version: '1.1', modes: [{ name: 'Mode 1', dmxfootprint: 8 }] },
  { rid: 300, fixture: 'SlimPAR 64', manufacturer: 'Chauvet DJ', revision: 'r', uploader: 'Manuf.', rating: '5', uuid: 'C', lastModified: '1700000000', version: '1.2', modes: [{ name: '7ch', dmxfootprint: 7 }] },
];

// A pretend GDTF Share
async function fakeShare() {
  const s = { logins: 0, lists: 0, downloads: 0, session: null, down: false };
  const srv = http.createServer(async (req, res) => {
    if (s.down) return req.socket.destroy();
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    const authed = s.session && (req.headers.cookie || '').includes(`PHPSESSID=${s.session}`);
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/login.php' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const j = JSON.parse(body);
      if (j.user !== 'church' || j.password !== 'secret') return send(401, { result: false, error: 'No valid user or password provided.' });
      s.logins++;
      s.session = `s${s.logins}`;
      res.setHeader('Set-Cookie', `PHPSESSID=${s.session}; path=/; HttpOnly`);
      return send(200, { result: true, notice: 'ok' });
    }
    if (!authed) return send(401, { result: false, error: 'Unauthorized.' });
    if (url.pathname === '/getList.php') { s.lists++; return send(200, { result: true, list: LIST }); }
    if (url.pathname === '/downloadFile.php') {
      s.downloads++;
      if (url.searchParams.get('rid') === '999') return send(404, { result: false, error: 'File does not exist.' });
      return send(200, makeZip([['description.xml', GDTF_XML, true]]), 'application/octet-stream');
    }
    send(404, { result: false });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  s.base = `http://127.0.0.1:${srv.address().port}/`;
  s.close = () => srv.close();
  return s;
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sl-gdtf-'));

test('connect: wrong password is refused, the account is kept privately, the list is fetched', async () => {
  const share = await fakeShare();
  const dir = tmp();
  try {
    const g = new GdtfShare(path.join(dir, 'gdtf-share.json'), path.join(dir, 'gdtf'), share.base);
    assert.strictEqual(g.connected, false);
    assert.deepStrictEqual(await g.search('spot'), [], 'nothing without an account');
    await assert.rejects(g.connect('church', 'nope'), /did not accept/);
    assert.strictEqual(fs.existsSync(path.join(dir, 'gdtf-share.json')), false);
    const st = await g.connect('church', 'secret');
    assert.strictEqual(st.connected, true);
    assert.strictEqual(st.user, 'church');
    assert.strictEqual(st.count, 3, 'one entry per fixture type');
    assert.strictEqual(fs.statSync(path.join(dir, 'gdtf-share.json')).mode & 0o777, 0o600);
    // A restart remembers the account and the list
    const again = new GdtfShare(path.join(dir, 'gdtf-share.json'), path.join(dir, 'gdtf'), share.base);
    assert.strictEqual(again.status().count, 3);
    const r = await again.search('example spot 300');
    assert.strictEqual(r[0].key, 'gdtf:102', 'the newest revision');
    assert.strictEqual(r[0].madeBy, 'manufacturer');
    assert.strictEqual(r[0].rating, 4.5);
    assert.deepStrictEqual(r[0].modes, ['Standard (8ch)', 'Basic (1ch)']);
    assert.strictEqual(r[1].madeBy, 'user', "a user's file is marked as such");
    assert.strictEqual(share.lists, 1, 'a fresh list is not fetched again');
    // Disconnect forgets everything
    again.disconnect();
    assert.strictEqual(fs.existsSync(path.join(dir, 'gdtf-share.json')), false);
    assert.deepStrictEqual(await again.search('spot'), []);
  } finally {
    share.close();
  }
});

test('download: modes as fixture types, cached, signs in again when the session ran out', async () => {
  const share = await fakeShare();
  const dir = tmp();
  try {
    const g = new GdtfShare(path.join(dir, 'gdtf-share.json'), path.join(dir, 'gdtf'), share.base);
    await g.connect('church', 'secret');
    share.session = 'expired'; // GDTF Share forgot us (2 hours idle)
    const p = await g.profiles('gdtf:102');
    assert.deepStrictEqual(p.map((x) => x.mode), ['Standard', 'Basic']);
    assert.strictEqual(p[0].source, 'GDTF Share (manufacturer)');
    assert.strictEqual(share.logins, 2, 'signed in again by itself');
    await g.profiles('gdtf:102');
    assert.strictEqual(share.downloads, 1, 'second time from the cache');
    await assert.rejects(g.profiles('gdtf:999'), /File does not exist/);
    await assert.rejects(g.profiles('gdtf:abc'), /Not a GDTF Share fixture/);
    // Files older than a day are fetched again (their terms)
    const old = (Date.now() - 25 * 3600000) / 1000;
    fs.utimesSync(path.join(dir, 'gdtf', '102.gdtf'), old, old);
    await g.profiles('gdtf:102');
    assert.strictEqual(share.downloads, 3);
  } finally {
    share.close();
  }
});

test('the list: refreshed after 2 hours, never used when older than a day', async () => {
  const share = await fakeShare();
  const dir = tmp();
  try {
    const g = new GdtfShare(path.join(dir, 'gdtf-share.json'), path.join(dir, 'gdtf'), share.base);
    await g.connect('church', 'secret');
    g.cache.at = Date.now() - 3 * 3600000;
    await g.search('spot');
    await g.refreshing;
    assert.strictEqual(share.lists, 2, 'refreshed in the background');
    // Offline with an old list: still used within a day…
    share.down = true;
    g.cache.at = Date.now() - 3 * 3600000;
    assert.ok((await g.search('spot')).length);
    await g.refreshing?.catch(() => {});
    // …but not after
    g.cache.at = Date.now() - 25 * 3600000;
    assert.deepStrictEqual(await g.search('spot'), []);
    assert.match(g.status().error, /Could not reach GDTF Share/);
    assert.strictEqual(g.status().count, 0);
  } finally {
    share.close();
  }
});

test('one search over both libraries; adding through the app', async () => {
  const share = await fakeShare();
  const dir = tmp();
  const app = new App(loadConfig({ LIGHTS_DATA: dir, PORT: '0', SL_GDTF_BASE: share.base }), quiet);
  try {
    let r = await app.findFixtures('slimpar 64');
    assert.ok(r.length && r.every((f) => f.source === 'ofl'), 'Open Fixture Library only, before connecting');
    await app.gdtf.connect('church', 'secret');
    assert.strictEqual(app.fullState().gdtf.count, 3);
    assert.strictEqual(app.fullState().gdtf.password, undefined, 'the password never goes to the screens');
    r = await app.findFixtures('chauvet slimpar 64');
    assert.strictEqual(r[0].source, 'gdtf', "the manufacturer's GDTF file first");
    assert.ok(r.some((f) => f.source === 'ofl' && f.name === 'SlimPAR 64'), 'the OFL one too');
    const profiles = await app.fixtureProfiles('gdtf:102');
    const out = app.run({ type: 'profile.import', profiles: [profiles[0]] }, 'admin');
    assert.match(out.added[0].name, /Spot 300 · Standard \(8ch\)/);
  } finally {
    app.close();
    share.close();
  }
});
