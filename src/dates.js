/**
 * Dates. Tools take and return YYYY-MM-DD; FileMaker wants and returns
 * MM/DD/YYYY (timestamps "MM/DD/YYYY HH:MM:SS"). "Today" is America/New_York.
 */

'use strict';

const TIMEZONE = 'America/New_York';
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's date in New York as YYYY-MM-DD. */
function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** "2026-12-01" → { y, m, d } or null when not a real date. */
function parseIso(text) {
  const m = ISO.exec(String(text || '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

const pad = (n) => String(n).padStart(2, '0');

/** "2026-12-01" → "12/01/2026" (throws on a bad date). */
function toFm(iso) {
  const p = parseIso(iso);
  if (!p) throw new Error(`"${iso}" is not a date in YYYY-MM-DD form`);
  return `${pad(p.m)}/${pad(p.d)}/${p.y}`;
}

/** "2026-12-01" → "12/1/2026" (the stipend script's M/D/YYYY). */
function toFmShort(iso) {
  const p = parseIso(iso);
  if (!p) throw new Error(`"${iso}" is not a date in YYYY-MM-DD form`);
  return `${p.m}/${p.d}/${p.y}`;
}

/** "12/01/2026" or "12/01/2026 14:05:00" → "2026-12-01"; anything else → null. */
function fromFm(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(text || '').trim());
  if (!m) return null;
  return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
}

/** A FileMaker find range "MM/DD/YYYY...MM/DD/YYYY". */
function fmRange(startIso, endIso) {
  return `${toFm(startIso)}...${toFm(endIso)}`;
}

/** Whole days from a to b (YYYY-MM-DD). */
function daysBetween(a, b) {
  const pa = parseIso(a);
  const pb = parseIso(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

function addDays(iso, days) {
  const p = parseIso(iso);
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function addYears(iso, years) {
  const p = parseIso(iso);
  const dt = new Date(Date.UTC(p.y + years, p.m - 1, p.d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function lastDayOfMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Stipend periods (quarters start in December: Dec-Feb, Mar-May, Jun-Aug,
 * Sep-Nov; the stipend year starts Dec 1).
 * @param {'this_quarter'|'last_quarter'|'ytd'} key
 * @returns {{start: string, end: string, label: string}}
 */
function stipendPeriod(key, todayIso = today()) {
  const t = parseIso(todayIso);
  // Quarter index counted from December: Dec/Jan/Feb = 0, Mar-May = 1, ...
  const startMonthOf = (y, m) => {
    const offset = m % 12; // Dec=0, Jan=1, ...
    const q = Math.floor(offset / 3);
    const sm = ((q * 3) + 11) % 12 + 1; // 12, 3, 6, 9
    const sy = sm === 12 && m !== 12 ? y - 1 : y;
    return { y: sy, m: sm };
  };
  const quarterOf = ({ y, m }) => {
    const endM = (m + 1) % 12 + 1;
    const endY = m === 12 ? y + 1 : y;
    return {
      start: `${y}-${pad(m)}-01`,
      end: `${endY}-${pad(endM)}-${pad(lastDayOfMonth(endY, endM))}`
    };
  };
  const cur = startMonthOf(t.y, t.m);
  if (key === 'this_quarter') return { ...quarterOf(cur), label: 'This quarter' };
  if (key === 'last_quarter') {
    const prev = cur.m === 3 ? { y: cur.y - 1, m: 12 } : { y: cur.y, m: cur.m - 3 };
    return { ...quarterOf(prev), label: 'Last quarter' };
  }
  if (key === 'ytd') {
    const y = t.m === 12 ? t.y : t.y - 1;
    return { start: `${y}-12-01`, end: todayIso, label: 'Stipend year to date' };
  }
  throw new Error(`Unknown period "${key}"`);
}

module.exports = { TIMEZONE, today, parseIso, toFm, toFmShort, fromFm, fmRange, daysBetween, addDays, addYears, stipendPeriod };
