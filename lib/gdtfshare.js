'use strict';
// GDTF Share (gdtf-share.com): the manufacturers' own fixture files, thousands more lights than the
// bundled Open Fixture Library list. Powered by GDTF.
//
// Needs a free GDTF Share account (Setup is on the Patch tab). Public API:
//   POST login.php {user, password} -> session cookie (expires after 2 hours idle)
//   GET  getList.php -> { list: [{ rid, fixture, manufacturer, revision, uploader, rating, uuid, lastModified, modes: [{name, dmxfootprint}] }] }
//   GET  downloadFile.php?rid= -> the .gdtf file
// Their terms: cached files at most 24 hours old (the list is refreshed every 2 hours), and every
// result shows whether the manufacturer or a user made it.
const fs = require('fs');
const path = require('path');
const { readGdtf } = require('./fixtures');
const { rank, searchable } = require('./ofl');

const BASE = 'https://gdtf-share.com/apis/public/';
const REFRESH = 2 * 3600000; // refresh the list after 2 hours
const MAX_AGE = 24 * 3600000; // never use a list or file older than this

class GdtfShare {
  constructor(file, cacheDir, base = BASE) {
    this.file = file;
    this.cacheDir = cacheDir;
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.cookies = new Map();
    this.error = null;
    this.refreshing = null;
    try { this.account = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.account = null; }
    this.cache = null; // { at, list }
    try { this.cache = JSON.parse(fs.readFileSync(path.join(cacheDir, 'list.json'), 'utf8')); } catch {}
    this.index();
  }

  get connected() {
    return !!(this.account && this.account.user);
  }

  status() {
    return {
      connected: this.connected,
      user: this.connected ? this.account.user : null,
      count: this.items.length,
      updated: this.cache ? this.cache.at : null,
      error: this.error,
    };
  }

  // ----- HTTP with the session cookie -------------------------------------------------
  async http(file, opts = {}) {
    let r;
    try {
      r = await fetch(this.base + file, {
        ...opts,
        headers: { ...(opts.headers || {}), ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) },
        signal: AbortSignal.timeout(opts.timeout || 30000),
      });
    } catch {
      throw new Error('Could not reach GDTF Share. Is this computer on the internet?');
    }
    for (const c of r.headers.getSetCookie ? r.headers.getSetCookie() : []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    return r;
  }

  async login(user = this.account && this.account.user, password = this.account && this.account.password) {
    if (!user || !password) throw new Error('Connect a GDTF Share account first (Patch → Fixture types)');
    this.cookies.clear();
    const r = await this.http('login.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
    let j = {};
    try { j = await r.json(); } catch {}
    if (r.status === 401 || j.result === false) throw new Error('GDTF Share did not accept that user name and password');
    if (!r.ok) throw new Error(`GDTF Share answered ${r.status}`);
  }

  // A request that logs in (again) when the session has run out
  async authed(file, opts) {
    if (!this.cookies.size) await this.login();
    let r = await this.http(file, opts);
    if (r.status === 401) {
      await this.login();
      r = await this.http(file, opts);
    }
    return r;
  }

  // ----- account ------------------------------------------------------------------------
  async connect(user, password) {
    user = String(user || '').trim();
    password = String(password || '');
    if (!user || !password) throw new Error('Type your GDTF Share user name and password');
    await this.login(user, password);
    this.account = { user, password };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.account), { mode: 0o600 });
    try { fs.chmodSync(this.file, 0o600); } catch {}
    this.error = null;
    await this.refresh(true);
    return this.status();
  }

  disconnect() {
    this.account = null;
    this.cookies.clear();
    this.cache = null;
    this.items = [];
    try { fs.unlinkSync(this.file); } catch {}
    try { fs.rmSync(this.cacheDir, { recursive: true, force: true }); } catch {}
  }

  // ----- the list -----------------------------------------------------------------------
  // One entry per fixture type (uuid): its newest revision
  index() {
    const best = new Map();
    for (const x of (this.cache && this.cache.list) || []) {
      if (!x || !x.rid || !x.fixture) continue;
      const k = x.uuid || `${x.manufacturer}|${x.fixture}`;
      const cur = best.get(k);
      if (!cur || Number(x.lastModified) > Number(cur.lastModified)) best.set(k, x);
    }
    this.items = [...best.values()].map((x) => ({
      x,
      ...searchable(x.manufacturer || '', x.fixture, (x.modes || []).map((m) => m.name).join(' ')),
      boost: (x.uploader === 'Manuf.' ? 1 : 0) + (Number(x.rating) || 0) / 10, // manufacturer files first when equal
    }));
  }

  fresh(max = MAX_AGE) {
    return !!(this.cache && Date.now() - this.cache.at < max);
  }

  async refresh(force = false) {
    if (!this.connected) return;
    if (!force && this.fresh(REFRESH)) return;
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        const r = await this.authed('getList.php', { timeout: 120000 });
        let j = {};
        try { j = await r.json(); } catch {}
        if (!r.ok || !j.result || !Array.isArray(j.list)) throw new Error(j.error || `GDTF Share answered ${r.status}`);
        this.cache = { at: Date.now(), list: j.list.map((x) => ({ rid: x.rid, fixture: x.fixture, manufacturer: x.manufacturer, revision: x.revision, uploader: x.uploader, rating: x.rating, uuid: x.uuid, lastModified: x.lastModified, version: x.version, modes: (x.modes || []).map((m) => ({ name: m.name, dmxfootprint: m.dmxfootprint })) })) };
        fs.mkdirSync(this.cacheDir, { recursive: true });
        fs.writeFileSync(path.join(this.cacheDir, 'list.json'), JSON.stringify(this.cache));
        this.index();
        this.error = null;
      } catch (e) {
        this.error = e.message;
        if (!this.fresh()) { this.cache = null; this.items = []; } // too old to use (their terms)
        throw e;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  // Search: waits for the list when there is none (or it is too old), else refreshes in the background
  async search(q, limit = 30) {
    if (!this.connected) return [];
    if (!this.fresh()) await this.refresh(true).catch(() => {});
    else this.refresh().catch(() => {});
    return rank(this.items, q, limit).map(([f, exact]) => ({
      key: `gdtf:${f.x.rid}`,
      manufacturer: f.x.manufacturer,
      name: f.x.fixture,
      categories: [],
      modes: (f.x.modes || []).map((m) => `${m.name} (${m.dmxfootprint}ch)`),
      exact,
      source: 'gdtf',
      madeBy: f.x.uploader === 'Manuf.' ? 'manufacturer' : 'user',
      rating: Number(f.x.rating) || 0,
      revision: f.x.revision || '',
    }));
  }

  // The fixture's modes as fixture types
  async profiles(rid) {
    rid = String(rid).replace(/^gdtf:/, '');
    if (!/^\d+$/.test(rid)) throw new Error('Not a GDTF Share fixture');
    const file = path.join(this.cacheDir, `${rid}.gdtf`);
    let buf = null;
    try {
      if (Date.now() - fs.statSync(file).mtimeMs < MAX_AGE) buf = fs.readFileSync(file);
    } catch {}
    if (!buf) {
      const r = await this.authed(`downloadFile.php?rid=${rid}`, { timeout: 120000 });
      if (!r.ok) {
        let j = {};
        try { j = await r.json(); } catch {}
        throw new Error(j.error || `GDTF Share answered ${r.status}`);
      }
      buf = Buffer.from(await r.arrayBuffer());
      try {
        fs.mkdirSync(this.cacheDir, { recursive: true });
        fs.writeFileSync(file, buf);
      } catch {}
    }
    const item = ((this.cache && this.cache.list) || []).find((x) => String(x.rid) === rid);
    const by = item && item.uploader === 'Manuf.' ? 'GDTF Share (manufacturer)' : 'GDTF Share';
    return readGdtf(buf, by).map((p) => ({ ...p, gdtfRid: Number(rid) }));
  }
}

module.exports = { GdtfShare, REFRESH, MAX_AGE };
