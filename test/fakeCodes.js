'use strict';

/**
 * An in-memory stand-in for FileMakerClient with a small FileMaker find
 * matcher ("==x", "a...b" date ranges, ">=date", "*", omit), so the data
 * layer can be tested without a server.
 */

const { stripRecord, stripFieldMeta } = require('../src/sensitive');
const { layoutInfo } = require('../src/layouts');

const fmToIso = (t) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(t || ''));
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

function matchValue(value, crit) {
  const v = String(value ?? '');
  crit = String(crit);
  if (crit === '*') return v !== '';
  if (crit.startsWith('==')) return v === crit.slice(2);
  if (crit.includes('...')) {
    const [a, b] = crit.split('...').map(fmToIso);
    const d = fmToIso(v);
    return !!d && d >= a && d <= b;
  }
  if (crit.startsWith('>=')) {
    const d = fmToIso(v);
    return !!d && d >= fmToIso(crit.slice(2));
  }
  return v.toLowerCase().startsWith(crit.toLowerCase());
}

function createFakeClient(tables, { dateFields = {}, stipend } = {}) {
  const calls = [];
  const rows = (layout) => (tables[layout] || []).map((fd, i) => ({ recordId: String(i + 1), fieldData: fd, portalData: fd.__portals || {} }));
  const clean = (layout, recs) => recs.map(r => {
    const { __portals, ...fieldData } = r.fieldData;
    return stripRecord({ ...r, fieldData }, !!layoutInfo(layout).memberData);
  });
  const check = (layout) => { if (!layoutInfo(layout)) throw new Error(`Layout "${layout}" is not on this server's read list`); };

  function run(layout, query) {
    let recs = rows(layout);
    if (!query) return recs;
    const finds = query.filter(q => q.omit !== 'true');
    const omits = query.filter(q => q.omit === 'true');
    const hit = (r, q) => Object.entries(q).filter(([k]) => k !== 'omit').every(([k, c]) => matchValue(r.fieldData[k], c));
    recs = recs.filter(r => finds.some(q => hit(r, q)));
    return recs.filter(r => !omits.some(q => hit(r, q)));
  }

  return {
    calls,
    async layoutMeta(layout) {
      check(layout);
      const names = new Set();
      for (const fd of tables[layout] || []) Object.keys(fd).filter(k => k !== '__portals').forEach(k => names.add(k));
      for (const k of (dateFields[layout] || [])) names.add(k);
      const raw = [...names].map(name => ({ name, type: 'normal', result: (dateFields[layout] || []).includes(name) ? 'date' : 'text' }));
      return { layout, fieldCount: raw.length, fields: stripFieldMeta(raw, !!layoutInfo(layout).memberData), portals: {}, rawFieldNames: raw.map(f => f.name) };
    },
    async listLayouts() { return Object.keys(tables); },
    async find(layout, query, { limit = 500 } = {}) {
      check(layout);
      calls.push({ layout, query });
      const recs = run(layout, query);
      return { records: clean(layout, recs.slice(0, limit)), foundCount: recs.length };
    },
    async collect(layout, query, { max = 5000 } = {}) {
      check(layout);
      calls.push({ layout, query });
      const recs = run(layout, query);
      return { records: clean(layout, recs.slice(0, max)), foundCount: recs.length, truncated: recs.length > max };
    },
    async stipendReport(param) {
      calls.push({ stipend: param });
      return stipend ? stipend(param) : { status: 'ok' };
    }
  };
}

module.exports = { createFakeClient };
