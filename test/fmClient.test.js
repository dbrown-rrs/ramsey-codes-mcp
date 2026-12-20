'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FileMakerClient, assertReadOnly } = require('../src/fmClient');

/** A fetch that answers from a handler and records every call. */
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    const u = new URL(url);
    const call = { method: init.method, path: decodeURIComponent(u.pathname.replace(/^.*\/databases\/[^/]+/, '')), query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers };
    calls.push(call);
    const { status = 200, body } = await handler(call, calls);
    return { status, ok: status < 400, statusText: String(status), json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

const ok = (response = {}) => ({ body: { response, messages: [{ code: '0', message: 'OK' }] } });
const client = (fetch) => new FileMakerClient({ host: 'codes.example', database: 'Ramsey Rescue', username: 'chief', password: 'pw', fetch });

test('refuses every write and every script but the stipend one', () => {
  assert.throws(() => assertReadOnly('POST', '/layouts/Events_API/records', {}, { fieldData: {} }), /not a read-only/);
  assert.throws(() => assertReadOnly('PATCH', '/layouts/Events_API/records/5', {}, { fieldData: {} }), /not a read-only/);
  assert.throws(() => assertReadOnly('DELETE', '/layouts/Events_API/records/5'), /not a read-only/);
  assert.throws(() => assertReadOnly('PUT', '/layouts/Events_API/records/5/containers/Photo/1'), /not a read-only/);
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/script/DeleteEverything'), /not a read-only/);
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/records', { script: 'X' }), /script/);
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/records', { 'script.prerequest': 'X' }), /script/);
  assert.throws(() => assertReadOnly('POST', '/layouts/Events_API/_find', {}, { query: [], 'script.presort': 'X' }), /script/);
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/records', { 'script.param': '{}' }), /script/);
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/records/5', { 'script.param': '{}' }), /script/);
  assert.throws(() => assertReadOnly('POST', '/layouts/Events_API/_find', {}, { query: [{}], 'script.param': '{}' }), /script/);
  assert.throws(() => assertReadOnly('POST', '/layouts/Events_API/_find', { 'script.param': '{}' }, { query: [{}] }), /script/);
  assert.doesNotThrow(() => assertReadOnly('GET', '/layouts/Events_API/script/StipendReport_API_SlackID', { 'script.param': '{}' }));
  assert.doesNotThrow(() => assertReadOnly('POST', '/layouts/Events_API/_find', {}, { query: [{}] }));
});

test('refuses layouts that are not on the read list', async () => {
  const fetch = fakeFetch(() => ok());
  await assert.rejects(client(fetch).find('Personnel_API', [{ ID: '*' }]), /not on this server's read list/);
  assert.equal(fetch.calls.length, 0);
});

test('logs in with Basic auth, reuses the session, treats 401 as no records', async () => {
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') return ok({ token: 'abc123' });
    return { status: 401, body: { response: {}, messages: [{ code: '401', message: 'No records match the request' }] } };
  });
  const c = client(fetch);
  const first = await c.find('Events_API', [{ Date: '12/01/2026' }]);
  const second = await c.find('Events_API', [{ Date: '12/02/2026' }]);
  assert.deepEqual(first, { records: [], foundCount: 0 });
  assert.deepEqual(second, { records: [], foundCount: 0 });
  const logins = fetch.calls.filter(c2 => c2.path === '/sessions');
  assert.equal(logins.length, 1);
  assert.equal(logins[0].headers.Authorization, `Basic ${Buffer.from('chief:pw').toString('base64')}`);
  assert.equal(fetch.calls[1].headers.Authorization, 'Bearer abc123');
  assert.deepEqual(fetch.calls[1].body.portal, []);
});

test('logs in again once on an invalid token (952)', async () => {
  let n = 0;
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') { n += 1; return ok({ token: `tok${n}` }); }
    if (call.headers.Authorization === 'Bearer tok1') return { status: 401, body: { messages: [{ code: '952', message: 'Invalid FileMaker Data API token' }] } };
    return ok({ data: [{ recordId: '1', fieldData: { kp: 1 } }], dataInfo: { foundCount: 1 } });
  });
  const res = await client(fetch).find('Events_API', [{ kp: '==1' }]);
  assert.equal(res.records.length, 1);
  assert.equal(n, 2);
});

test('strips sensitive fields from every record it returns', async () => {
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') return ok({ token: 't' });
    return ok({ data: [{ recordId: '7', fieldData: { ID: 1, 'Social Security Number': '000', 'Spouse Date of Birth': 'x', Rank: 'Captain' }, portalData: { P: [{ 'Personnel Records::Medications': 'x', 'P::ok': 1 }] } }], dataInfo: { foundCount: 1 } });
  });
  const { records } = await client(fetch).getRecords('Personnel_DEV');
  assert.deepEqual(records[0].fieldData, { ID: 1, Rank: 'Captain' });
  assert.deepEqual(records[0].portalData.P, [{ 'P::ok': 1 }]);
});

test('collect pages through a find', async () => {
  const all = Array.from({ length: 7 }, (_, i) => ({ recordId: String(i + 1), fieldData: { kp: i + 1 } }));
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') return ok({ token: 't' });
    const offset = Number(call.body.offset);
    const limit = Number(call.body.limit);
    return ok({ data: all.slice(offset - 1, offset - 1 + limit), dataInfo: { foundCount: all.length } });
  });
  const res = await client(fetch).collect('Events_API', [{ kp: '*' }], { pageSize: 3 });
  assert.equal(res.records.length, 7);
  assert.equal(res.truncated, false);
  assert.equal(fetch.calls.filter(c => c.path.endsWith('_find')).length, 3);
});

test('runs the stipend script with its parameter and parses the result', async () => {
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') return ok({ token: 't' });
    assert.equal(call.path, '/layouts/Events_API/script/StipendReport_API_SlackID');
    assert.deepEqual(JSON.parse(call.query['script.param']), { slackMemberID: 'U01ABCDEF', startDate: '12/1/2026', endDate: '2/28/2027' });
    return ok({ scriptError: '0', scriptResult: JSON.stringify({ status: 'ok', totalCredits: 3, member: { name: 'Pat', 'Date of Birth': '01/01/1990', SSN: '000' } }) });
  });
  const res = await client(fetch).stipendReport({ slackMemberID: 'U01ABCDEF', startDate: '12/1/2026', endDate: '2/28/2027' });
  assert.equal(res.status, 'ok');
  assert.deepEqual(res.member, { name: 'Pat' }); // script results are filtered too
});

test('a non-952 401 is not retried as an expired session', async () => {
  let logins = 0;
  const fetch = fakeFetch((call) => {
    if (call.path === '/sessions') { logins += 1; return ok({ token: 't' }); }
    return { status: 401, body: null };
  });
  await assert.rejects(client(fetch).find('Events_API', [{ kp: '*' }]), /CODEs error HTTP 401/);
  assert.equal(logins, 1);
});

test('refuses unknown query options', () => {
  assert.throws(() => assertReadOnly('GET', '/layouts/Events_API/records', { _limit: '1', 'layout.response': 'Personnel_DEV' }), /query option/);
  assert.doesNotThrow(() => assertReadOnly('GET', '/layouts/Events_API/records', { _offset: '1', _limit: '1', _sort: '[]', portal: '[]' }));
});

test('refuses finds and sorts on sensitive fields (no query oracle)', async () => {
  const fetch = fakeFetch(() => ok({ token: 't' }));
  const c = client(fetch);
  await assert.rejects(c.find('Personnel_DEV', [{ 'Social Security Number': '123*' }]), /sensitive field/);
  await assert.rejects(c.find('Personnel_DEV', [{ ID: '*' }, { 'Spouse Date of Birth': '01/*', omit: 'true' }]), /sensitive field/);
  await assert.rejects(c.find('Personnel_DEV', [{ ID: '*' }], { sort: [{ fieldName: 'Date of Birth' }] }), /sensitive field/);
  await assert.rejects(c.find('Events_API', [{ 'Personnel Records::Medications': '*' }]), /sensitive field/);
  await assert.rejects(c.find('Events_DEV', [{ 'Patient DOB': '*' }]), /sensitive field/); // high-risk names on any layout
  await assert.rejects(c.find('Personnel_DEV', [{ weight: '>200' }]), /sensitive field/); // any case
  await assert.rejects(c.find('Attendance_DEV', [{ 'Attendance Slack::Medical Notes': '*' }]), /sensitive field/); // member-linked layout
  await assert.rejects(c.getRecords('Personnel_DEV', { sort: JSON.stringify([{ fieldName: 'Blood Type' }]) }), /sensitive field/);
  await assert.rejects(c.getRecords('Personnel_DEV', { sort: '[{bad' }), /not valid JSON/);
  assert.equal(fetch.calls.length, 0);
});

test('the stipend script refuses a malformed Slack ID or date', async () => {
  const fetch = fakeFetch(() => ok({ token: 't' }));
  await assert.rejects(client(fetch).stipendReport({ slackMemberID: 'x"}', startDate: '12/1/2026', endDate: '2/28/2027' }), /Slack member ID/);
  await assert.rejects(client(fetch).stipendReport({ slackMemberID: 'U01ABCDEF', startDate: '2026-12-01', endDate: '2/28/2027' }), /M\/D\/YYYY/);
  assert.equal(fetch.calls.length, 0);
});

test('logout deletes the session', async () => {
  const fetch = fakeFetch((call) => (call.path === '/sessions' ? ok({ token: 'abc' }) : ok()));
  const c = client(fetch);
  await c.session();
  await c.logout();
  assert.equal(fetch.calls.at(-1).method, 'DELETE');
  assert.equal(fetch.calls.at(-1).path, '/sessions/abc');
});
