/**
 * What each tool reads from CODEs, and how it is joined and summarised.
 * Everything here goes through the read-only FileMakerClient, which has
 * already removed sensitive fields.
 *
 * Numbers worked out here (hours, monthly points) are estimates; FileMaker's
 * own reports are the record (spec section 0.4).
 */

'use strict';

const { layoutInfo, LAYOUT_NAMES } = require('./layouts');
const { SENSITIVE_FIELDS, MEMBER_PATTERN, stripRecord, isSensitiveKey } = require('./sensitive');
const D = require('./dates');
const { log, logWarn } = require('./log');

/** An error whose message is meant for the chief (shown as the tool result). */
class UserError extends Error {}

const CACHE_MS = 30 * 60 * 1000;
const MAX_RANGE_DAYS = 400;
const KIND_ORDER = ['Incident Day', 'Incident Night', 'Single Company', 'Drill', 'Meeting', 'Special', 'Duty Crew', 'Standby'];
const CONTAINER_URL = /\/Streaming(_SSL)?\//i;
const DUTY_HOURS_KEY = /^DutyHours( (Friday|Saturday|Sunday|Holiday))?$/;

/* ---------------- small helpers ---------------- */

const baseName = (key) => { const i = key.lastIndexOf('::'); return i === -1 ? key : key.slice(i + 2); };

/**
 * A record's fields without empties, globals (g_), department settings
 * (Setup...), container URLs, and (unless asked) details about members of
 * the public.
 */
function compact(fieldData, layout, { includePublic = false } = {}) {
  const info = layoutInfo(layout) || {};
  const out = {};
  for (const [key, value] of Object.entries(fieldData || {})) {
    if (value === '' || value === null || value === undefined) continue;
    const name = baseName(key);
    if (/^(g_|Setup)/.test(name)) continue;
    if (typeof value === 'string' && CONTAINER_URL.test(value)) continue;
    if (!includePublic && info.publicInfo && info.publicInfo.test(name)) continue;
    out[key] = value;
  }
  return out;
}

function num(value) {
  const n = parseFloat(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** "2:30:00" / "2:30" / "2.5" → hours. */
function toHours(value) {
  const text = String(value ?? '').trim();
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (m) return Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600;
  return num(text);
}

const round = (n, places = 2) => Math.round(n * 10 ** places) / 10 ** places;
const truthy = (v) => !['', '0', 'no', 'false', 'n'].includes(String(v ?? '').trim().toLowerCase());
const exact = (v) => `==${v}`;

function dutyHoursOf(fd) {
  return Object.entries(fd).filter(([k]) => DUTY_HOURS_KEY.test(k)).reduce((s, [, v]) => s + num(v), 0);
}

/** The first key of obj (or field name in a list) matching one of the patterns, in pattern order. */
function pickKey(keys, patterns, exclude = /slack/i) {
  for (const re of patterns) {
    const hit = keys.find(k => re.test(baseName(k)) && !exclude.test(k));
    if (hit) return hit;
  }
  return null;
}

function checkRange(start, end) {
  if (!D.parseIso(start) || !D.parseIso(end)) throw new UserError('Dates must be YYYY-MM-DD.');
  const days = D.daysBetween(start, end);
  if (days < 0) throw new UserError('The end date is before the start date.');
  if (days > MAX_RANGE_DAYS) throw new UserError(`Keep date ranges to ${MAX_RANGE_DAYS} days or less (this server is shared with other departments).`);
}

/* ---------------- the data layer ---------------- */

function createCodesData(client, { now = () => new Date() } = {}) {
  const cache = new Map();
  const checked = new Map(); // layout -> Promise<meta>

  async function cached(key, load) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Layout metadata, after checking the key fields the tools rely on are there (spec section 10). */
  function ensureLayout(layout) {
    if (!checked.has(layout)) {
      const p = (async () => {
        const meta = await client.layoutMeta(layout);
        const names = new Set(meta.rawFieldNames);
        const missing = (layoutInfo(layout).keys || []).filter(k => !names.has(k));
        if (missing.length) {
          throw new UserError(`CODEs layout "${layout}" is missing ${missing.map(m => `"${m}"`).join(', ')}. The layout may have changed; ask Chris before trusting joins on it.`);
        }
        return meta;
      })();
      p.catch(() => checked.delete(layout)); // try again next time
      checked.set(layout, p);
    }
    return checked.get(layout);
  }

  async function find(layout, query, opts) {
    await ensureLayout(layout);
    return client.collect(layout, query, opts);
  }

  /* ----- start-up self-check ----- */

  let filterOk = null;
  async function selfCheck(layouts = ['Personnel_DEV', 'Department Years of Service', 'Events_API', 'Events_DEV', 'Attendance_DEV', 'Attendance_API', 'Apparatus_API']) {
    const results = {};
    for (const layout of layouts) {
      try {
        const meta = await ensureLayout(layout);
        results[layout] = { ok: true, fields: meta.fieldCount };
        // The filter is a deny-list: on layouts the name pattern doesn't
        // cover, flag field names that look personal so a person can review
        // them (e.g. a new field added to the file).
        if (!layoutInfo(layout).memberData) {
          const review = meta.fields.map(f => f.name).filter(n => MEMBER_PATTERN.test(baseName(n)));
          if (review.length) results[layout].fieldsToReview = review;
        }
      } catch (error) {
        results[layout] = { ok: false, error: error.message };
      }
    }
    // The filter must remove SSN (and every section 7 field) from Personnel_DEV
    try {
      const meta = await client.layoutMeta('Personnel_DEV');
      const raw = meta.rawFieldNames;
      const fake = { recordId: '0', fieldData: Object.fromEntries(raw.map(n => [n, 'x'])), portalData: {} };
      const survived = Object.keys(stripRecord(fake, true).fieldData).filter(k => SENSITIVE_FIELDS.has(k));
      const shown = meta.fields.map(f => f.name);
      filterOk = survived.length === 0 && !shown.includes('Social Security Number');
      results.sensitiveFilter = {
        ok: filterOk,
        personnelHasSSNField: raw.includes('Social Security Number'),
        note: raw.includes('Social Security Number') ? 'Social Security Number is on Personnel_DEV and the filter removes it.' : 'Social Security Number is no longer on Personnel_DEV (layout changed?). The filter is still on.'
      };
      if (!filterOk) logWarn('Sensitive-field filter check FAILED; member tools are off', { survived });
    } catch (error) {
      results.sensitiveFilter = { ok: false, error: error.message };
    }
    log('Start-up check done', { ok: Object.values(results).every(r => r.ok) });
    return results;
  }

  function requireFilter() {
    if (filterOk === false) throw new UserError('Member tools are off: the start-up check could not confirm sensitive fields are removed. Run codes_status for details.');
  }

  /* ----- members ----- */

  async function members() {
    requireFilter();
    return cached('members', async () => {
      const [pers, dys] = [
        await find('Personnel_DEV', null, { pageSize: 100, max: 2000 }),
        await find('Department Years of Service', null, { pageSize: 500, max: 2000 })
      ];
      const statusByNumber = new Map();
      for (const r of dys.records) {
        const fd = r.fieldData;
        const number = String(fd['Full Name Last First wID'] || '').split(' - ')[0].trim();
        if (number) statusByNumber.set(number, fd.MembershipStatus || '');
      }
      return pers.records.map(r => {
        const fd = r.fieldData;
        const number = String(fd['Company ID #'] ?? '').trim();
        const first = String(fd['First Name'] || '').trim();
        const last = String(fd['Last Name'] || '').trim();
        return {
          id: String(fd.ID ?? '').trim(),
          number,
          name: `${first} ${last}`.trim() || String(fd['Full Name Last First'] || '').trim(),
          lastFirst: String(fd['Full Name Last First'] || `${last}, ${first}`).trim(),
          rank: fd.Rank || '',
          status: statusByNumber.get(number) || '',
          email: fd.Email || '',
          mobile: fd['Mobile Phone'] || '',
          inactive: truthy(fd.Innactive),
          hired: D.fromFm(fd['Date of Hire']),
          record: fd
        };
      });
    });
  }

  const summary = (m) => ({
    id: m.id, number: m.number, name: m.name, rank: m.rank, status: m.status,
    email: m.email, mobile: m.mobile, inactive: m.inactive || undefined, hired: m.hired || undefined
  });

  /**
   * A member from a name, a member number or an internal ID.
   * "id:57" and "#57" pick which kind of number is meant.
   */
  async function resolveMember(input) {
    const list = await members();
    const text = String(input ?? '').trim();
    if (!text) throw new UserError('Say which member: a name, member number or ID.');
    const idOnly = /^id[:\s]*(\d+)$/i.exec(text);
    const numOnly = /^(?:#|no\.?\s*|number\s*|badge\s*)(\S+)$/i.exec(text);
    let hits;
    if (idOnly) hits = list.filter(m => m.id === idOnly[1]);
    else if (numOnly) hits = list.filter(m => m.number === numOnly[1]);
    else if (/^\d+$/.test(text)) {
      hits = list.filter(m => m.id === text || m.number === text);
    } else {
      const words = text.toLowerCase().replace(/[^a-z0-9' -]/g, ' ').split(/\s+/).filter(Boolean);
      const full = (m) => `${m.name} ${m.lastFirst}`.toLowerCase();
      hits = list.filter(m => words.every(w => full(m).includes(w)));
      const exactName = hits.filter(m => m.name.toLowerCase() === text.toLowerCase());
      if (exactName.length === 1) hits = exactName;
    }
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new UserError(`No member matches "${text}".`);
    const lines = hits.slice(0, 10).map(m => `${m.name} (member #${m.number}, ID ${m.id}${m.status ? `, ${m.status}` : ''})`);
    throw new UserError(`"${text}" matches more than one member: ${lines.join('; ')}. Use a member number as "#57" or an ID as "id:57".`);
  }

  async function memberById(id) {
    return (await members()).find(m => m.id === String(id).trim()) || null;
  }

  async function listMembers({ status, rank, includeFormer = false } = {}) {
    let list = await members();
    if (!includeFormer && !status) list = list.filter(m => m.status !== 'Former Member');
    if (status) list = list.filter(m => m.status.toLowerCase() === status.toLowerCase());
    if (rank) list = list.filter(m => m.rank.toLowerCase().includes(rank.toLowerCase()));
    list = [...list].sort((a, b) => a.lastFirst.localeCompare(b.lastFirst));
    return { count: list.length, members: list.map(summary) };
  }

  async function getMember(input) {
    const m = await resolveMember(input);
    const id = m.id;
    const [training, classes, life, officer, yos, driver] = [
      await find('Training Database Copy', [{ 'kf_Firefighter Name': exact(id) }], { max: 2000 }),
      await classNames(),
      await find('Life Member Credit', [{ kf_firefighter: exact(id) }], { max: 2000 }),
      await find('Officer Positions', [{ kf_firefighter: exact(id) }], { max: 500 }),
      await find('Years of Service', [{ ID_Member: exact(id) }], { max: 200 }),
      await find('Driver Training', [{ 'kf_FF Name': exact(id) }], { max: 2000 })
    ];
    const trainingRows = training.records.map(r => {
      const fd = r.fieldData;
      return compact({ date: D.fromFm(fd['Class Date']) || fd['Class Date'], class: classes.get(String(fd['Class ID'])) || fd['Class ID'], ...fd }, 'Training Database Copy');
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const driverHours = driver.records.reduce((s, r) => s + num(r.fieldData.Hours ?? r.fieldData['Total Hours']), 0);
    return {
      member: summary(m),
      record: compact(m.record, 'Personnel_DEV'),
      lifeMemberCredit: { creditedMonths: life.records.length, of: 84 },
      officerPositions: officer.records.map(r => compact(r.fieldData, 'Officer Positions')),
      priorService: yos.records.map(r => compact(r.fieldData, 'Years of Service')),
      training: { classes: training.records.length, mostRecent: trainingRows.slice(0, 40) },
      driverTraining: { entries: driver.records.length, hours: round(driverHours) || undefined },
      note: 'Sensitive fields (SSN, date of birth, medical, insurance, emergency contacts) are never returned.'
    };
  }

  async function classNames() {
    return cached('classes', async () => {
      const { records } = await find('Training Class Name List', null, { max: 5000 });
      const map = new Map();
      for (const r of records) {
        const fd = r.fieldData;
        const keys = Object.keys(fd);
        const idKey = pickKey(keys, [/^id$/i]);
        const nameKey = pickKey(keys, [/class ?name/i, /name/i, /title/i]);
        if (idKey && nameKey) map.set(String(fd[idKey]), fd[nameKey]);
      }
      return map;
    });
  }

  /* ----- apparatus ----- */

  async function apparatus() {
    return cached('apparatus', async () => {
      const { records } = await find('Apparatus_API', null, { max: 200 });
      return records.map(r => {
        const fd = r.fieldData;
        const nameKey = pickKey(Object.keys(fd), [/^name$/i, /apparatus ?name/i, /name/i, /unit/i]);
        return { id: String(fd.ID ?? ''), name: nameKey ? fd[nameKey] : String(fd.ID), fields: compact(fd, 'Apparatus_API') };
      });
    });
  }

  async function apparatusName(id) {
    if (!id) return '';
    const hit = (await apparatus()).find(a => a.id === String(id));
    return hit ? hit.name : String(id);
  }

  async function resolveApparatus(input) {
    const list = await apparatus();
    const text = String(input).trim().toLowerCase();
    const hits = list.filter(a => a.id.toLowerCase() === text || String(a.name).toLowerCase() === text);
    if (hits.length) return hits[0];
    const loose = list.filter(a => String(a.name).toLowerCase().includes(text) || text.includes(String(a.name).toLowerCase()));
    if (loose.length === 1) return loose[0];
    throw new UserError(loose.length ? `"${input}" matches ${loose.map(a => a.name).join(', ')}.` : `No apparatus matches "${input}". Known: ${list.map(a => a.name).join(', ')}.`);
  }

  /* ----- events ----- */

  async function listEvents({ start, end, kind, type, limit = 300 }) {
    checkRange(start, end);
    const q = { Date: D.fmRange(start, end) };
    if (kind) q['Incident Type'] = exact(kind);
    if (type) q['Type of Event'] = type;
    const { records, foundCount, truncated } = await find('Events_API', [q], {
      sort: [{ fieldName: 'Date', sortOrder: 'ascend' }], max: Math.min(limit, 1000)
    });
    const byKind = {};
    for (const r of records) {
      const k = r.fieldData['Incident Type'] || '(none)';
      byKind[k] = (byKind[k] || 0) + 1;
    }
    return {
      range: { start, end },
      foundCount,
      returned: records.length,
      truncated: truncated || undefined,
      byKind,
      events: records.map(r => ({ date: D.fromFm(r.fieldData.Date), ...compact(r.fieldData, 'Events_API') }))
    };
  }

  async function getEvent({ kp, includePublicInfo = false }) {
    const key = String(kp).trim();
    if (!/^\d+$/.test(key)) throw new UserError('kp is the event id, a number (from list_events).');
    const [dev, api, att] = [
      await find('Events_DEV', [{ kp: exact(key) }], { max: 1 }),
      await find('Events_API', [{ kp: exact(key) }], { max: 1 }),
      await find('Attendance_DEV', [{ kf_event: exact(key) }], { sort: [{ fieldName: 'Firefighter_Name_LastFirst', sortOrder: 'ascend' }], max: 500 })
        .catch(() => find('Attendance_DEV', [{ kf_event: exact(key) }], { max: 500 }))
    ];
    if (!dev.records.length) throw new UserError(`No event with kp ${key}.`);
    const ev = dev.records[0].fieldData;
    const credits = api.records[0]?.fieldData || {};
    const attendance = [];
    for (const r of att.records) attendance.push(await attendanceRow(r.fieldData));
    return {
      event: {
        kp: key,
        date: D.fromFm(ev.Date),
        kind: ev['Incident Type'],
        type: ev['Type of Event'],
        stipendEventCredits: credits.Stipend_EventCredits || undefined,
        extraCreditNumber: credits.ExtraCreditNumber || undefined,
        fields: compact(ev, 'Events_DEV', { includePublic: includePublicInfo })
      },
      attendance: { count: attendance.length, rows: attendance },
      note: includePublicInfo ? undefined : 'Details about members of the public (owners, occupants, drivers, phone numbers) are hidden; ask with include_public_info to see them.'
    };
  }

  async function attendanceRow(fd) {
    const m = fd.kf_personnel ? await memberById(fd.kf_personnel).catch(() => null) : null;
    const pending = !fd.kf_type;
    return {
      kp: fd.kp,
      event: fd.kf_event,
      date: D.fromFm(fd.Date),
      member: fd.Firefighter_Name || m?.name || '',
      memberId: fd.kf_personnel,
      number: m?.number || undefined,
      kind: fd.kf_type || undefined,
      pending: pending || undefined,
      requestedKind: pending ? (fd['kf_type Temp'] || undefined) : undefined,
      position: fd.Position || undefined,
      apparatus: fd.Apparatus ? await apparatusName(fd.Apparatus) : undefined,
      start: fd.Time_Start || undefined,
      finish: fd.Time_Finish || undefined,
      total: fd.TotalTime || fd.Time_Total || undefined
    };
  }

  /* ----- attendance ----- */

  /** Duty hours from Attendance_API for the given attendance row ids (kp). */
  async function dutyHoursByKp(kps) {
    const out = new Map();
    const ids = [...new Set(kps.map(String))];
    for (let i = 0; i < ids.length; i += 50) {
      const batch = ids.slice(i, i + 50);
      const { records } = await find('Attendance_API', batch.map(kp => ({ kp: exact(kp) })), { max: batch.length + 10 });
      for (const r of records) out.set(String(r.fieldData.kp), dutyHoursOf(r.fieldData));
    }
    return out;
  }

  async function memberAttendance({ member, start, end, includeRows = true }) {
    checkRange(start, end);
    const m = await resolveMember(member);
    const { records, foundCount, truncated } = await find('Attendance_DEV', [{ kf_personnel: exact(m.id), Date: D.fmRange(start, end) }], {
      sort: [{ fieldName: 'Date', sortOrder: 'ascend' }], max: 3000
    });
    const dutyKps = records.filter(r => r.fieldData.kf_type === 'Duty Crew').map(r => r.fieldData.kp);
    const duty = dutyKps.length ? await dutyHoursByKp(dutyKps) : new Map();

    const byKind = {};
    const months = {};
    let pending = 0;
    let hours = 0;
    let dutyHours = 0;
    for (const r of records) {
      const fd = r.fieldData;
      hours += toHours(fd.TotalTime || fd.Time_Total);
      if (!fd.kf_type) { pending += 1; continue; }
      byKind[fd.kf_type] = (byKind[fd.kf_type] || 0) + 1;
      const month = (D.fromFm(fd.Date) || '').slice(0, 7) || 'unknown';
      const mo = months[month] || (months[month] = { calls: 0, drills: 0, meetings: 0, specials: 0, dutyHours: 0 });
      if (fd.kf_type === 'Incident Day' || fd.kf_type === 'Incident Night') mo.calls += 1;
      if (fd.kf_type === 'Drill') mo.drills += 1;
      if (fd.kf_type === 'Meeting') mo.meetings += 1;
      if (fd.kf_type === 'Special') mo.specials += 1;
      const dh = duty.get(String(fd.kp)) || 0;
      mo.dutyHours += dh;
      dutyHours += dh;
    }
    for (const mo of Object.values(months)) {
      mo.dutyHours = round(mo.dutyHours);
      mo.estimatedPoints = Math.round(mo.calls * 4 + mo.drills * 8 + mo.meetings * 8 + mo.specials * 3 + mo.dutyHours * 0.5);
      mo.metTarget = mo.estimatedPoints >= 50;
    }
    const sortedKinds = Object.fromEntries(Object.entries(byKind).sort(([a], [b]) => (KIND_ORDER.indexOf(a) + 99) % 99 - (KIND_ORDER.indexOf(b) + 99) % 99));
    const rows = [];
    if (includeRows) for (const r of records.slice(0, 300)) rows.push(await attendanceRow(r.fieldData));
    return {
      member: summary(m),
      range: { start, end },
      rows: foundCount,
      truncated: truncated || undefined,
      byKind: sortedKinds,
      pendingRequests: pending,
      timeOnEventsHours: round(hours),
      dutyCrewHours: round(dutyHours),
      monthlyPoints: months,
      note: 'Monthly points are estimates (calls x4, drills x8, meetings x8, specials x3, duty hours x0.5; each special counted as 1 credit; target 50). CODEs reports are the official numbers. Pending requests earn nothing until a chief approves them.',
      attendance: includeRows ? rows : undefined
    };
  }

  async function dutyCrewHours({ start, end }) {
    checkRange(start, end);
    const { records, truncated } = await find('Attendance_DEV', [{ kf_type: exact('Duty Crew'), Date: D.fmRange(start, end) }], { max: 5000 });
    const duty = await dutyHoursByKp(records.map(r => r.fieldData.kp));
    const per = new Map();
    for (const r of records) {
      const fd = r.fieldData;
      const id = String(fd.kf_personnel);
      const row = per.get(id) || { memberId: id, member: fd.Firefighter_Name || '', shifts: 0, hours: 0 };
      row.shifts += 1;
      row.hours += duty.get(String(fd.kp)) || 0;
      per.set(id, row);
    }
    const list = [...per.values()];
    for (const row of list) {
      const m = await memberById(row.memberId).catch(() => null);
      if (m) { row.member = m.name; row.number = m.number; }
      row.hours = round(row.hours);
    }
    list.sort((a, b) => b.hours - a.hours);
    return {
      range: { start, end },
      members: list.length,
      totalHours: round(list.reduce((s, r) => s + r.hours, 0)),
      truncated: truncated || undefined,
      byMember: list,
      note: 'Hours are DutyHours plus the per-day DutyHours columns on Attendance_API. Estimate; CODEs reports are the record.'
    };
  }

  /* ----- stipend ----- */

  async function slackIdFor(m) {
    const meta = await ensureLayout('Attendance_API');
    if (!meta.rawFieldNames.includes('FF_SlackID_Import')) return null;
    const { records } = await client.find('Attendance_API', [{ kf_personnel: exact(m.id), FF_SlackID_Import: '*' }], {
      sort: [{ fieldName: 'kp', sortOrder: 'descend' }], limit: 1
    });
    return records[0]?.fieldData?.FF_SlackID_Import || null;
  }

  async function stipendForMember({ member, slackMemberId, period, start, end, creditValue }) {
    let range;
    if (start || end) {
      if (!start || !end) throw new UserError('Give both start and end, or a period.');
      checkRange(start, end);
      range = { start, end, label: 'Custom' };
    } else {
      range = D.stipendPeriod(period || 'this_quarter', D.today(now()));
    }
    let m = null;
    let slack = slackMemberId ? String(slackMemberId).trim() : null;
    if (member) m = await resolveMember(member);
    if (!slack && m) slack = await slackIdFor(m);
    if (!slack) {
      throw new UserError(m
        ? `Couldn't find ${m.name}'s Slack member ID in CODEs (it is only on attendance rows the Duty Crew app sent). Give slack_member_id; the Duty Crew connector's find_members tool or their Slack profile has it.`
        : 'Say which member (member) or give slack_member_id.');
    }
    if (!/^[UW][A-Z0-9]{6,}$/.test(slack)) throw new UserError(`"${slack}" doesn't look like a Slack member ID (e.g. U0123ABC).`);
    const param = { slackMemberID: slack, startDate: D.toFmShort(range.start), endDate: D.toFmShort(range.end) };
    if (creditValue) param.creditValue = Number(creditValue);
    const report = await client.stipendReport(param);
    if (report?.status === 'not_found') {
      throw new UserError(`CODEs has no member with Slack ID ${slack} (Personnel Records::SLACKMemberID is blank or different).`);
    }
    if (report?.status && report.status !== 'ok') throw new UserError(`The stipend script said: ${report.message || report.error || report.status}`);
    return {
      period: range,
      member: m ? summary(m) : undefined,
      slackMemberId: slack,
      report,
      note: 'From CODEs\' StipendReport_API_SlackID script. It does not apply a member\'s guaranteed minimum; the CODEs stipend report is the official figure.'
    };
  }

  /* ----- trucks ----- */

  async function dateFieldOf(layout, patterns = [/date/i, /time ?stamp/i, /created/i]) {
    const meta = await ensureLayout(layout);
    const dated = meta.fields.filter(f => /date|timestamp/i.test(f.result || ''));
    return pickKey(dated.map(f => f.name), patterns, /^$/) || pickKey(meta.fields.map(f => f.name), patterns, /slack/i);
  }

  const SEVERITY = { 'out of service': 3, 'limited service': 2, 'in service': 1 };

  async function openTruckIssues({ includeNotes = false } = {}) {
    const { records } = await find('Truck Issue Report', [{ ID: '*' }, { Status: exact('CLOSED'), omit: 'true' }], { max: 500, portals: includeNotes });
    return records;
  }

  function issueView(r, appKey) {
    const fd = r.fieldData;
    const notes = Object.values(r.portalData || {}).flat().map(row => compact(row, 'Truck Issue Report')).filter(n => Object.keys(n).length);
    return {
      id: fd.ID,
      status: fd.Status,
      responseStatus: fd['Response Status'] || undefined,
      apparatus: appKey ? fd[appKey] : undefined,
      fields: compact(fd, 'Truck Issue Report'),
      notes: notes.length ? notes : undefined
    };
  }

  async function truckStatus() {
    const trucks = await apparatus();
    const issues = await openTruckIssues();
    const appKey = issues.length ? pickKey(Object.keys(issues[0].fieldData), [/^apparatus$/i, /apparatus/i, /truck/i, /^unit/i]) : null;

    let checks = [];
    let checkNote;
    const checkDate = await dateFieldOf('Truck Check Configurable DEV');
    if (checkDate) {
      const since = D.addDays(D.today(now()), -60);
      const res = await find('Truck Check Configurable DEV', [{ [checkDate]: `>=${D.toFm(since)}` }], { sort: [{ fieldName: checkDate, sortOrder: 'descend' }], max: 500 });
      checks = res.records;
    } else {
      checkNote = 'Could not tell which field on Truck Check Configurable DEV holds the check date, so last checks are not shown.';
    }
    const checkAppKey = checks.length ? pickKey(Object.keys(checks[0].fieldData), [/^apparatus ?id$/i, /apparatus/i, /truck/i, /^unit/i]) : null;

    const matches = (value, truck) => {
      const v = String(value ?? '').trim().toLowerCase();
      return v && (v === truck.id.toLowerCase() || v === String(truck.name).toLowerCase());
    };
    const fleet = trucks.map(t => {
      const mine = issues.filter(r => appKey && matches(r.fieldData[appKey], t));
      const statuses = mine.map(r => String(r.fieldData['Response Status'] || '').trim()).filter(Boolean);
      const worst = statuses.sort((a, b) => (SEVERITY[b.toLowerCase()] || 0) - (SEVERITY[a.toLowerCase()] || 0))[0];
      const lastCheck = checks.find(r => checkAppKey && matches(r.fieldData[checkAppKey], t));
      return {
        apparatus: t.name,
        id: t.id,
        status: worst || (mine.length ? 'Open issues, no response status set' : 'In Service (no open issues)'),
        openIssues: mine.length,
        lastTruckCheck: lastCheck ? (D.fromFm(lastCheck.fieldData[checkDate]) || lastCheck.fieldData[checkDate]) : (checkDate ? 'none in the last 60 days' : undefined)
      };
    });
    const unmatched = issues.filter(r => !trucks.some(t => appKey && matches(r.fieldData[appKey], t)));
    return {
      fleet,
      openIssues: issues.map(r => issueView(r, appKey)),
      unmatchedIssues: unmatched.length || undefined,
      note: checkNote
    };
  }

  async function truckIssues({ apparatus: appInput, status = 'open', since }) {
    const query = status === 'closed' ? [{ Status: exact('CLOSED') }]
      : status === 'all' ? [{ ID: '*' }]
        : [{ ID: '*' }, { Status: exact('CLOSED'), omit: 'true' }];
    if (since) {
      if (!D.parseIso(since)) throw new UserError('since must be YYYY-MM-DD.');
      const dateKey = await dateFieldOf('Truck Issue Report');
      if (!dateKey) throw new UserError('Could not tell which field on Truck Issue Report holds the date; leave out since.');
      for (const q of query) if (!q.omit) q[dateKey] = `>=${D.toFm(since)}`;
    }
    const { records, foundCount, truncated } = await find('Truck Issue Report', query, { max: 300, portals: true });
    let rows = records;
    let truck;
    const appKey = rows.length ? pickKey(Object.keys(rows[0].fieldData), [/^apparatus$/i, /apparatus/i, /truck/i, /^unit/i]) : null;
    if (appInput) {
      truck = await resolveApparatus(appInput);
      rows = rows.filter(r => {
        const v = String(r.fieldData[appKey] ?? '').trim().toLowerCase();
        return v && (v === truck.id.toLowerCase() || v === String(truck.name).toLowerCase());
      });
    }
    return {
      apparatus: truck ? truck.name : undefined,
      status,
      count: rows.length,
      foundBeforeApparatusFilter: appInput ? foundCount : undefined,
      truncated: truncated || undefined,
      issues: rows.map(r => issueView(r, appKey)),
      note: 'Read only. To file or update a truck issue, use the Maintenance app.'
    };
  }

  /* ----- SCBA ----- */

  async function scbaStatus({ days = 90 } = {}) {
    const todayIso = D.today(now());
    const horizon = D.addDays(todayIso, days);
    const retired = /retired|write ?off|condemn|out of service|lost|stolen/i;

    const bottles = (await find('SCBA Bottle list Copy', null, { max: 2000 })).records.map(r => r.fieldData);
    const bKeys = bottles.length ? Object.keys(bottles[0]) : [];
    const hydroKey = pickKey(bKeys, [/hydro/i]);
    const serialKey = pickKey(bKeys, [/serial/i, /cylinder ?(number|#)/i]);
    const statusKey = pickKey(bKeys, [/status/i]);
    const locKey = pickKey(bKeys, [/location/i, /apparatus/i]);
    const cylinders = bottles.map(fd => {
      const last = D.fromFm(fd[hydroKey]);
      const due = last ? D.addYears(last, 5) : null;
      return { serial: fd[serialKey], status: fd[statusKey], location: fd[locKey], lastHydro: last || fd[hydroKey] || null, hydroDue: due };
    });
    const inUse = cylinders.filter(c => !retired.test(String(c.status || '')));
    const hydroDue = inUse.filter(c => c.hydroDue && c.hydroDue <= horizon).sort((a, b) => a.hydroDue.localeCompare(b.hydroDue))
      .map(c => ({ ...c, overdue: c.hydroDue < todayIso || undefined }));
    const noHydroDate = inUse.filter(c => !c.hydroDue).length;

    const packs = (await find('SCBA Pack list', null, { max: 500 })).records.map(r => r.fieldData);
    const pKeys = packs.length ? Object.keys(packs[0]) : [];
    const flowKey = pickKey(pKeys, [/flow/i]);
    const packKey = pickKey(pKeys, [/pack ?(number|#|no)/i, /pak ?(number|#|no)/i, /number/i]);
    const pLocKey = pickKey(pKeys, [/location/i, /apparatus/i]);
    const packRows = packs.map(fd => {
      const last = D.fromFm(fd[flowKey]);
      return { pack: fd[packKey], location: fd[pLocKey], lastFlowTest: last || fd[flowKey] || null, flowTestDue: last ? D.addYears(last, 1) : null };
    });
    const flowDue = packRows.filter(p => p.flowTestDue && p.flowTestDue <= horizon).sort((a, b) => a.flowTestDue.localeCompare(b.flowTestDue))
      .map(p => ({ ...p, overdue: p.flowTestDue < todayIso || undefined }));

    let recentChecks;
    const checkDate = await dateFieldOf('SCBA Pak CheckReports 2');
    if (checkDate) {
      const since = D.addDays(todayIso, -30);
      const { records } = await find('SCBA Pak CheckReports 2', [{ [checkDate]: `>=${D.toFm(since)}` }], { sort: [{ fieldName: checkDate, sortOrder: 'descend' }], max: 300 });
      const byLocation = {};
      for (const r of records) {
        const loc = r.fieldData.LocationApparatus || '(none)';
        if (!byLocation[loc]) byLocation[loc] = D.fromFm(r.fieldData[checkDate]) || r.fieldData[checkDate];
      }
      recentChecks = { last30Days: records.length, latestByLocation: byLocation };
    }

    return {
      asOf: todayIso,
      window: `${days} days`,
      cylinders: { total: cylinders.length, inService: inUse.length, hydroDueOrOverdue: hydroDue, noHydroDate },
      packs: { total: packRows.length, flowTestDueOrOverdue: flowDue },
      packChecks: recentChecks,
      note: `Assumes a hydrostatic test every 5 years and a flow test every year, counted from the last date in CODEs (fields used: ${hydroKey || 'none found'}, ${flowKey || 'none found'}). Check against your SOP.`
    };
  }

  /* ----- certifications ----- */

  async function expiringCerts({ days = 60, includeOverdue = true } = {}) {
    const list = (await members()).filter(m => m.status !== 'Former Member' && !m.inactive);
    const todayIso = D.today(now());
    const horizon = D.addDays(todayIso, days);
    const fieldNames = new Set();
    const items = [];
    for (const m of list) {
      for (const [key, value] of Object.entries(m.record)) {
        let due = null;
        const date = D.fromFm(value);
        if (!date) continue;
        if (/recert|expir|renew|due/i.test(key)) due = date;
        else if (/mask ?fit/i.test(key)) due = D.addYears(date, 1);
        else continue;
        fieldNames.add(key);
        if (due > horizon) continue;
        if (due < todayIso && !includeOverdue) continue;
        items.push({ member: m.name, number: m.number, item: key, due, daysLeft: D.daysBetween(todayIso, due) });
      }
    }
    items.sort((a, b) => a.due.localeCompare(b.due));
    return {
      asOf: todayIso,
      window: `${days} days`,
      count: items.length,
      items,
      fieldsChecked: [...fieldNames].sort(),
      note: 'Fields with recert/expiration/renewal/due in the name are read as due dates; Mask Fit Date is treated as due one year later. Active members only. Other certification dates (e.g. Firefighter 1 Date) are when the cert was earned and are not checked.'
    };
  }

  /* ----- escape hatch ----- */

  async function findRecords({ layout, query, sort, limit = 50, includePortals = false, includePublicInfo = false }) {
    if (!layoutInfo(layout)) throw new UserError(`"${layout}" isn't on the read list. Readable layouts: ${LAYOUT_NAMES.join(', ')}.`);
    if (!Array.isArray(query) || !query.length) throw new UserError('query is a list of find requests, e.g. [{"Date": "12/01/2026...12/31/2026"}].');
    if (layoutInfo(layout).memberData) requireFilter();
    const criteria = [...query.flatMap(q => Object.keys(q || {})), ...(sort || []).map(s => s.fieldName)];
    const bad = criteria.filter(k => k !== 'omit' && isSensitiveKey(k, !!layoutInfo(layout).memberData));
    if (bad.length) throw new UserError(`Can't find or sort on sensitive field${bad.length > 1 ? 's' : ''} ${bad.map(b => `"${b}"`).join(', ')}.`);
    const { records, foundCount, truncated } = await find(layout, query.map(q => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)]))), {
      sort, max: Math.min(Math.max(1, limit), 100), portals: includePortals
    });
    return {
      layout,
      foundCount,
      returned: records.length,
      truncated: truncated || undefined,
      records: records.map(r => ({
        recordId: r.recordId,
        ...compact(r.fieldData, layout, { includePublic: includePublicInfo }),
        portals: includePortals ? Object.fromEntries(Object.entries(r.portalData).map(([p, rows]) => [p, rows.map(row => compact(row, layout, { includePublic: includePublicInfo }))])) : undefined
      }))
    };
  }

  async function layoutFields({ layout } = {}) {
    if (!layout) {
      const onServer = new Set(await client.listLayouts());
      return {
        readable: LAYOUT_NAMES.filter(n => onServer.has(n)),
        missingFromServer: LAYOUT_NAMES.filter(n => !onServer.has(n))
      };
    }
    if (!layoutInfo(layout)) throw new UserError(`"${layout}" isn't on the read list.`);
    const meta = await client.layoutMeta(layout);
    const hidden = meta.fieldCount - meta.fields.length;
    return {
      layout,
      fields: meta.fields.filter(f => !/^(g_|Setup)/.test(baseName(f.name))).map(f => ({ name: f.name, type: f.type, result: f.result })),
      portals: Object.fromEntries(Object.entries(meta.portals).map(([p, fs]) => [p, fs.map(f => f.name)])),
      hiddenSensitiveFields: hidden || undefined
    };
  }

  return {
    selfCheck,
    listMembers,
    getMember,
    resolveMember,
    listEvents,
    getEvent,
    memberAttendance,
    dutyCrewHours,
    stipendForMember,
    truckStatus,
    truckIssues,
    scbaStatus,
    expiringCerts,
    findRecords,
    layoutFields
  };
}

module.exports = { createCodesData, UserError, compact, toHours, dutyHoursOf, pickKey };
