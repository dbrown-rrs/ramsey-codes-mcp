/**
 * Read-only FileMaker Data API client for the Ramsey Rescue CODEs file.
 *
 * Every request goes through send(), which refuses anything that isn't on the
 * read-only list (spec section 0): sessions, layout metadata, GET records,
 * _find, and the one read-only stipend script. No record is ever created,
 * edited or deleted, and no other script can run (the script / prerequest /
 * presort options are refused on reads and finds).
 *
 * Every record is passed through stripRecord() before it leaves this file,
 * so sensitive member fields never reach a tool.
 */

'use strict';

const { layoutInfo } = require('./layouts');
const { stripRecord, stripDeep, stripFieldMeta, isSensitiveKey } = require('./sensitive');
const { log, logWarn } = require('./log');

const STIPEND_SCRIPT = 'StipendReport_API_SlackID';
const STIPEND_LAYOUT = 'Events_API';
const SESSION_TTL_MS = 14 * 60 * 1000; // FileMaker idles a session out after ~15 minutes
const TIMEOUT_MS = 60 * 1000;

class FileMakerError extends Error {
  constructor(code, message, httpStatus) {
    super(`CODEs error ${code}: ${message}`);
    this.code = String(code);
    this.httpStatus = httpStatus;
  }
}

/**
 * The read-only allow-list. Paths are relative to the database URL, with the
 * layout segment URL-encoded.
 */
const ALLOWED = [
  { method: 'POST', re: /^\/sessions$/ },
  { method: 'DELETE', re: /^\/sessions\/[A-Za-z0-9]+$/ },
  { method: 'GET', re: /^\/layouts$/ },
  { method: 'GET', re: /^\/layouts\/[^/]+$/ },
  { method: 'GET', re: /^\/layouts\/[^/]+\/records$/ },
  { method: 'GET', re: /^\/layouts\/[^/]+\/records\/\d+$/ },
  { method: 'POST', re: /^\/layouts\/[^/]+\/_find$/ },
  // The only route that may carry script.param (see assertReadOnly)
  { method: 'GET', re: new RegExp(`^/layouts/${STIPEND_LAYOUT}/script/${STIPEND_SCRIPT}$`), script: true }
];

const QUERY_KEYS = new Set(['_offset', '_limit', '_sort', 'portal']);

/**
 * Throws unless the request is a read on the allow-list.
 * @returns {void}
 */
function assertReadOnly(method, path, query = {}, body = undefined) {
  const rule = ALLOWED.find(r => r.method === method && r.re.test(path));
  if (!rule) throw new Error(`Refused: ${method} ${path} is not a read-only CODEs call`);
  for (const key of Object.keys(query || {})) {
    if (/^script/i.test(key) && !(rule.script && key === 'script.param')) {
      throw new Error(`Refused: "${key}" would run a FileMaker script`);
    }
    // Only the query options this client uses
    if (!QUERY_KEYS.has(key) && key !== 'script.param') throw new Error(`Refused: query option "${key}"`);
  }
  if (body && typeof body === 'object') {
    for (const key of Object.keys(body)) {
      if (/^script/i.test(key)) throw new Error(`Refused: "${key}" would run a FileMaker script`);
    }
    if (method === 'POST' && !/\/_find$/.test(path) && path !== '/sessions') {
      throw new Error('Refused: only finds may send a body');
    }
  }
}

class FileMakerClient {
  /**
   * @param {Object} opts
   * @param {string} opts.host - e.g. codes03.firecodes.app
   * @param {string} opts.database - e.g. Ramsey Rescue
   * @param {string} opts.username
   * @param {string} opts.password
   * @param {Function} [opts.fetch] - for tests
   */
  constructor({ host, database, username, password, fetch: fetchImpl }) {
    if (!host || !database || !username || !password) {
      throw new Error('CODEs host, database, username and password are all required');
    }
    this.baseUrl = `https://${host}/fmi/data/vLatest/databases/${encodeURIComponent(database)}`;
    this.username = username;
    // Kept out of enumerable properties so it can't end up in a JSON dump
    Object.defineProperty(this, 'password', { value: password, enumerable: false });
    this.fetch = fetchImpl || globalThis.fetch;
    this.token = null;
    this.tokenExpiry = 0;
    this.loginPromise = null;
    this.metaCache = new Map();
  }

  /* ---------------- transport ---------------- */

  async send(method, path, { query, body, auth = true, timeoutMs = TIMEOUT_MS } = {}) {
    assertReadOnly(method, path, query, body);
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    const headers = { 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = `Bearer ${await this.session()}`;
    else if (path === '/sessions') {
      headers.Authorization = `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}`;
    }
    let res;
    try {
      res = await this.fetch(url.toString(), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      const why = error.name === 'TimeoutError' ? 'it took too long to answer' : (error.cause?.code || error.message);
      throw new Error(`Couldn't reach CODEs at ${url.host} (${why})`);
    }
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    const message = data?.messages?.[0];
    return { httpStatus: res.status, fromFileMaker: !!message, code: message ? String(message.code) : (res.ok ? '0' : `HTTP ${res.status}`), message: message?.message || res.statusText, data };
  }

  /**
   * A read with the session token. Re-logs in once on an invalid token (952).
   * FileMaker "no records match" (401) comes back as { empty: true }.
   */
  async read(method, path, opts = {}, retried = false) {
    const r = await this.send(method, path, opts);
    if (r.code === '952') {
      if (retried) throw new FileMakerError(r.code, r.message, r.httpStatus);
      this.token = null;
      this.tokenExpiry = 0;
      return this.read(method, path, opts, true);
    }
    // FileMaker code 401 = "no records match", not an auth failure (that is
    // 952 here, or 212 / HTTP 401 at login). Only trust it from a FileMaker body.
    if (r.code === '401' && r.fromFileMaker) return { empty: true, response: {} };
    if (r.code !== '0') throw new FileMakerError(r.code, r.message, r.httpStatus);
    this.tokenExpiry = Date.now() + SESSION_TTL_MS; // sessions idle out; use keeps them alive
    return { empty: false, response: r.data?.response || {} };
  }

  async session() {
    if (this.token && Date.now() < this.tokenExpiry) return this.token;
    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => { this.loginPromise = null; });
    }
    return this.loginPromise;
  }

  async login() {
    const r = await this.send('POST', '/sessions', { body: {}, auth: false });
    const token = r.data?.response?.token;
    if (r.code !== '0' || !token) {
      if (r.code === '212' || r.httpStatus === 401) throw new FileMakerError(r.code, 'CODEs login failed: check your username and password', r.httpStatus);
      throw new FileMakerError(r.code, r.message, r.httpStatus);
    }
    this.token = token;
    this.tokenExpiry = Date.now() + SESSION_TTL_MS;
    log('Signed in to CODEs', { user: this.username });
    return token;
  }

  /** Ends the session (each open one holds a connection on the server). */
  async logout() {
    if (!this.token) return;
    const token = this.token;
    this.token = null;
    try {
      await this.send('DELETE', `/sessions/${token}`, { auth: false, timeoutMs: 5000 }); // don't hold up shutdown
      log('Signed out of CODEs');
    } catch (error) {
      logWarn('CODEs sign-out failed', { error: error.message });
    }
  }

  /* ---------------- reads ---------------- */

  layoutPath(layout) {
    const info = layoutInfo(layout);
    if (!info) throw new Error(`Layout "${layout}" is not on this server's read list`);
    return { info, path: `/layouts/${encodeURIComponent(layout)}` };
  }

  /**
   * Refuses a find or sort on a sensitive field: stripping only covers what
   * comes back, and matches on a hidden field would reveal its value.
   */
  assertNoSensitiveCriteria(info, query, sort) {
    const keys = [
      ...(query || []).flatMap(q => Object.keys(q || {}).filter(k => k !== 'omit')),
      ...(sort || []).map(s => s && s.fieldName)
    ];
    const bad = keys.filter(k => k && isSensitiveKey(k, !!info.memberData));
    if (bad.length) throw new Error(`Refused: can't find or sort on sensitive field${bad.length > 1 ? 's' : ''} ${bad.map(b => `"${b}"`).join(', ')}`);
  }

  clean(records, info) {
    return (records || []).map(r => stripRecord(r, !!info.memberData));
  }

  /** Every layout name on the server (folders flattened). */
  async listLayouts() {
    const { response } = await this.read('GET', '/layouts');
    const names = [];
    const walk = (items) => (items || []).forEach(i => (i.isFolder ? walk(i.folderLayoutNames) : names.push(i.name)));
    walk(response.layouts);
    return names;
  }

  /** Field and portal metadata, sensitive names removed. Cached for the session. */
  async layoutMeta(layout) {
    if (this.metaCache.has(layout)) return this.metaCache.get(layout);
    const { info, path } = this.layoutPath(layout);
    const { response } = await this.read('GET', path);
    const rawFields = response.fieldMetaData || [];
    const meta = {
      layout,
      fieldCount: rawFields.length,
      fields: stripFieldMeta(rawFields, !!info.memberData),
      portals: Object.fromEntries(Object.entries(response.portalMetaData || {})
        .map(([name, fields]) => [name, stripFieldMeta(fields, !!info.memberData)])),
      // Kept for the start-up check that the filter is working (names only)
      rawFieldNames: rawFields.map(f => f.name)
    };
    this.metaCache.set(layout, meta);
    return meta;
  }

  /** GET one page of records. */
  async getRecords(layout, { offset = 1, limit = 100, sort, portals = false } = {}) {
    const { info, path } = this.layoutPath(layout);
    const query = { _offset: String(offset), _limit: String(limit) };
    if (sort) {
      let parsed = sort;
      if (typeof sort === 'string') {
        try { parsed = JSON.parse(sort); } catch (_) { throw new Error('Refused: sort is not valid JSON'); }
      }
      this.assertNoSensitiveCriteria(info, null, parsed);
      query._sort = JSON.stringify(parsed);
    }
    if (!portals) query.portal = [];
    const { empty, response } = await this.read('GET', `${path}/records`, { query });
    if (empty) return { records: [], foundCount: 0 };
    return { records: this.clean(response.data, info), foundCount: Number(response.dataInfo?.foundCount ?? response.data?.length ?? 0) };
  }

  async getRecord(layout, recordId, { portals = true } = {}) {
    const { info, path } = this.layoutPath(layout);
    const query = portals ? {} : { portal: [] };
    const { empty, response } = await this.read('GET', `${path}/records/${Number(recordId)}`, { query });
    if (empty || !response.data?.length) return null;
    return this.clean(response.data, info)[0];
  }

  /**
   * One page of a find.
   * @param {Object[]} query - find requests (OR'd); { omit: 'true' } excludes
   */
  async find(layout, query, { sort, limit = 500, offset = 1, portals = false } = {}) {
    const { info, path } = this.layoutPath(layout);
    this.assertNoSensitiveCriteria(info, query, sort);
    const body = { query, limit: String(limit), offset: String(offset) };
    if (sort) body.sort = sort;
    if (!portals) body.portal = [];
    const { empty, response } = await this.read('POST', `${path}/_find`, { body });
    if (empty) return { records: [], foundCount: 0 };
    return { records: this.clean(response.data, info), foundCount: Number(response.dataInfo?.foundCount ?? response.data?.length ?? 0) };
  }

  /** Pages through a find (or the whole table when query is null), up to max rows. */
  async collect(layout, query, { sort, pageSize = 500, max = 5000, portals = false } = {}) {
    const rows = [];
    let offset = 1;
    let foundCount = 0;
    for (;;) {
      const limit = Math.min(pageSize, max - rows.length);
      if (limit <= 0) break;
      const page = query
        ? await this.find(layout, query, { sort, limit, offset, portals })
        : await this.getRecords(layout, { offset, limit, portals, sort: sort ? JSON.stringify(sort) : undefined });
      foundCount = page.foundCount;
      rows.push(...page.records);
      if (page.records.length < limit || rows.length >= foundCount) break;
      offset += page.records.length;
    }
    return { records: rows, foundCount, truncated: rows.length < foundCount };
  }

  /**
   * The read-only stipend script (spec section 8), the only script this
   * server may run.
   * @param {{slackMemberID: string, startDate: string, endDate: string, creditValue?: number}} param
   */
  async stipendReport(param) {
    if (!/^[UW][A-Z0-9]{6,}$/.test(String(param?.slackMemberID || ''))) throw new Error('Refused: not a Slack member ID');
    if (![param.startDate, param.endDate].every(d => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(d)))) throw new Error('Refused: stipend dates must be M/D/YYYY');
    const { path } = this.layoutPath(STIPEND_LAYOUT);
    const { response } = await this.read('GET', `${path}/script/${STIPEND_SCRIPT}`, { query: { 'script.param': JSON.stringify(param) } });
    if (response.scriptError && response.scriptError !== '0') {
      throw new FileMakerError(response.scriptError, 'the stipend script failed');
    }
    let result = null;
    try {
      result = JSON.parse(response.scriptResult || '');
    } catch (_) {
      throw new Error('The stipend script returned something that is not JSON');
    }
    // Who was looked up, never the figures
    log('Stipend lookup', { slackMemberID: param.slackMemberID, startDate: param.startDate, endDate: param.endDate, status: result?.status });
    return stripDeep(result, true);
  }
}

module.exports = { FileMakerClient, FileMakerError, assertReadOnly, STIPEND_SCRIPT };
