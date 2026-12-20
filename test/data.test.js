'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCodesData, toHours } = require('../src/data');
const { stipendPeriod, toFm, fromFm } = require('../src/dates');
const { createFakeClient } = require('./fakeCodes');

const TABLES = {
  'Personnel_DEV': [
    { ID: 1, 'Company ID #': '57', 'First Name': 'Pat', 'Last Name': 'Example', 'Full Name Last First': 'Example, Pat', Rank: 'Captain', Email: 'pat@example.org', 'EMT Recert Date': '01/31/2027', 'Mask Fit Date': '02/01/2026', 'Firefighter 1 Date': '05/01/2016', 'Social Security Number': '000-00-0000', 'Date of Birth': '01/01/1990', 'Emergency Contact  Phone': '555', 'g_Filter': 'x', 'SetupPatch': 'x' },
    { ID: 57, 'Company ID #': '12', 'First Name': 'Sam', 'Last Name': 'Jones', 'Full Name Last First': 'Jones, Sam', Rank: 'Firefighter', 'EMT Recert Date': '06/30/2028' },
    { ID: 3, 'Company ID #': '99', 'First Name': 'Lee', 'Last Name': 'Jones', 'Full Name Last First': 'Jones, Lee', Rank: 'Resigned', 'EMT Recert Date': '12/25/2026' }
  ],
  'Department Years of Service': [
    { MembershipStatus: 'Regular', Rank: 'Captain', 'Full Name Last First wID': '57 - Example, Pat' },
    { MembershipStatus: 'Probationary', Rank: 'Firefighter', 'Full Name Last First wID': '12 - Jones, Sam' },
    { MembershipStatus: 'Former Member', Rank: 'Resigned', 'Full Name Last First wID': '99 - Jones, Lee' }
  ],
  'Events_API': [
    { kp: 100, Date: '12/05/2026', 'Incident Type': 'Duty Crew', Stipend_EventCredits: '1' },
    { kp: 101, Date: '12/10/2026', 'Incident Type': 'Incident Night', 'Type of Event': 'Alarm - Automatic' }
  ],
  'Events_DEV': [
    { kp: 100, Date: '12/05/2026', 'Incident Type': 'Duty Crew' },
    { kp: 101, Date: '12/10/2026', 'Incident Type': 'Incident Night', 'Type of Event': 'Alarm - Automatic', Address: '1 Main St', NameofOwnerOccupant: 'J. Public', Phone: '555-0199', 'Incident Summary': 'Detector activation' }
  ],
  'Attendance_DEV': [
    { kp: 1000, kf_event: 100, kf_personnel: 1, kf_type: 'Duty Crew', Date: '12/05/2026', Position: 'OFFICER', Firefighter_Name: 'Pat Example', SignaturePNG: 'x' },
    { kp: 1001, kf_event: 101, kf_personnel: 1, kf_type: 'Incident Night', Date: '12/10/2026', Position: 'DRIVER', Apparatus: 'A1', TotalTime: '1:30:00', Firefighter_Name: 'Pat Example' },
    { kp: 1002, kf_event: 102, kf_personnel: 1, kf_type: '', 'kf_type Temp': 'Drill', Date: '12/12/2026', Firefighter_Name: 'Pat Example' },
    { kp: 1003, kf_event: 100, kf_personnel: 57, kf_type: 'Duty Crew', Date: '12/05/2026', Firefighter_Name: 'Sam Jones' }
  ],
  'Attendance_API': [
    { kp: 1000, kf_event: 100, kf_personnel: 1, kf_type: 'Duty Crew', DutyHours: '1', 'DutyHours Friday': '', FF_SlackID_Import: 'U0PAT1234' },
    { kp: 1003, kf_event: 100, kf_personnel: 57, kf_type: 'Duty Crew', DutyHours: '2' }
  ],
  'Apparatus_API': [
    { ID: 'A1', Name: 'Rescue 423', Type: 'Rescue' },
    { ID: 'A2', Name: 'Ambulance 421', Type: 'Ambulance' }
  ],
  'Truck Issue Report': [
    { ID: 'TR1', Status: 'OPEN', 'Response Status': 'Out of Service', Apparatus: 'Rescue 423', Issue: 'Pump leak', 'Date Reported': '12/01/2026' },
    { ID: 'TR2', Status: 'CLOSED', 'Response Status': 'In Service', Apparatus: 'Ambulance 421', Issue: 'Light out', 'Date Reported': '11/01/2026' }
  ],
  'Truck Check Configurable DEV': [
    { id: 'C1', ApparatusID: 'A2', 'Check Date': '12/18/2026' }
  ],
  'Training Database Copy': [
    { 'kf_Firefighter Name': '1', 'Class ID': '7', 'Class Date': '11/02/2026' }
  ],
  'Training Class Name List': [{ id: '7', 'Class Name': 'Vehicle Extrication' }],
  'Life Member Credit': [{ kf_firefighter: '1', month: '1', year: '2026' }, { kf_firefighter: '1', month: '2', year: '2026' }],
  'Officer Positions': [{ kf_firefighter: '1', position: 'Captain', year: '2026' }],
  'Years of Service': [{ ID_Member: '57', Organization: 'Mahwah VAC', Start: '01/01/2010', End: '12/31/2014' }],
  'Driver Training': [{ 'kf_FF Name': '1', Apparatus: 'A1', Date: '10/01/2026', Hours: '2' }],
  'SCBA Bottle list Copy': [
    { 'Serial Number': 'S1', 'Hydro Date': '01/10/2022', Status: 'In Service', Location: 'Rescue 423' },
    { 'Serial Number': 'S2', 'Hydro Date': '01/10/2024', Status: 'In Service', Location: 'Rescue 423' },
    { 'Serial Number': 'S3', 'Hydro Date': '01/10/2020', Status: 'Retired/Write Off', Location: 'Shelf' }
  ],
  'SCBA Pack list': [{ 'Pack Number': 'P1', 'Last Flow Test': '01/05/2026', Location: 'Rescue 423' }],
  'SCBA Pak CheckReports 2': [{ id: 'R1', LocationApparatus: 'Rescue 423', 'Check Date': '12/15/2026' }]
};

const DATE_FIELDS = {
  'Truck Check Configurable DEV': ['Check Date'],
  'Truck Issue Report': ['Date Reported'],
  'SCBA Pak CheckReports 2': ['Check Date']
};

const NOW = () => new Date('2026-12-20T15:00:00Z');
const setup = (opts = {}) => {
  const client = createFakeClient(TABLES, { dateFields: DATE_FIELDS, ...opts });
  return { client, data: createCodesData(client, { now: NOW }) };
};

test('dates convert both ways and stipend quarters start in December', () => {
  assert.equal(toFm('2026-12-01'), '12/01/2026');
  assert.equal(fromFm('12/01/2026 14:05:00'), '2026-12-01');
  assert.throws(() => toFm('2026-02-30'));
  assert.deepEqual(stipendPeriod('this_quarter', '2026-12-20'), { start: '2026-12-01', end: '2027-02-28', label: 'This quarter' });
  assert.deepEqual(stipendPeriod('this_quarter', '2027-01-15'), { start: '2026-12-01', end: '2027-02-28', label: 'This quarter' });
  assert.deepEqual(stipendPeriod('this_quarter', '2028-02-10'), { start: '2027-12-01', end: '2028-02-29', label: 'This quarter' });
  assert.deepEqual(stipendPeriod('last_quarter', '2026-12-20'), { start: '2026-09-01', end: '2026-11-30', label: 'Last quarter' });
  assert.deepEqual(stipendPeriod('last_quarter', '2026-04-01'), { start: '2025-12-01', end: '2026-02-28', label: 'Last quarter' });
  assert.deepEqual(stipendPeriod('ytd', '2026-07-04'), { start: '2025-12-01', end: '2026-07-04', label: 'Stipend year to date' });
  assert.equal(toHours('1:30:00'), 1.5);
  assert.equal(toHours('2.25'), 2.25);
});

test('members resolve by name, number or ID, and ambiguity is reported', async () => {
  const { data } = setup();
  assert.equal((await data.resolveMember('#57')).name, 'Pat Example');
  assert.equal((await data.resolveMember('id:57')).name, 'Sam Jones');
  assert.equal((await data.resolveMember('Sam Jones')).id, '57');
  assert.equal((await data.resolveMember('example')).id, '1');
  await assert.rejects(data.resolveMember('57'), /more than one member.*Pat Example.*Sam Jones|more than one member.*Sam Jones.*Pat Example/);
  await assert.rejects(data.resolveMember('Jones'), /more than one member/);
  await assert.rejects(data.resolveMember('Nobody'), /No member matches/);
});

test('list_members joins membership status and leaves former members out', async () => {
  const { data } = setup();
  const res = await data.listMembers();
  assert.deepEqual(res.members.map(m => [m.name, m.status]), [['Pat Example', 'Regular'], ['Sam Jones', 'Probationary']]);
  assert.equal((await data.listMembers({ includeFormer: true })).count, 3);
  assert.equal((await data.listMembers({ status: 'former member' })).count, 1);
});

test('get_member never returns sensitive fields, and joins training and credits', async () => {
  const { data } = setup();
  const res = await data.getMember('#57');
  const text = JSON.stringify(res);
  for (const bad of ['Social Security', '000-00-0000', 'Date of Birth', '01/01/1990', 'Emergency Contact', 'g_Filter', 'SetupPatch']) {
    assert.ok(!text.includes(bad), `${bad} leaked`);
  }
  assert.equal(res.record['EMT Recert Date'], '01/31/2027');
  assert.equal(res.lifeMemberCredit.creditedMonths, 2);
  assert.equal(res.training.mostRecent[0].class, 'Vehicle Extrication');
  assert.equal(res.officerPositions[0].position, 'Captain');
  assert.equal(res.driverTraining.hours, 2);
  assert.deepEqual(res.priorService, []);
});

test('member_attendance counts kinds, pending requests, duty hours and estimated points', async () => {
  const { data } = setup();
  const res = await data.memberAttendance({ member: '#57', start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(res.byKind, { 'Incident Night': 1, 'Duty Crew': 1 });
  assert.equal(res.pendingRequests, 1);
  assert.equal(res.dutyCrewHours, 1);
  assert.equal(res.timeOnEventsHours, 1.5);
  assert.equal(res.monthlyPoints['2026-12'].estimatedPoints, 5); // 1 call x4 + 1 duty hour x0.5
  const pending = res.attendance.find(r => r.pending);
  assert.equal(pending.requestedKind, 'Drill');
  assert.equal(res.attendance.find(r => r.kind === 'Incident Night').apparatus, 'Rescue 423');
  assert.ok(!JSON.stringify(res).includes('SignaturePNG'));
  await assert.rejects(data.memberAttendance({ member: '#57', start: '2020-01-01', end: '2026-12-31' }), /400 days/);
});

test('duty_crew_hours sums Attendance_API hours per member', async () => {
  const { data } = setup();
  const res = await data.dutyCrewHours({ start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(res.byMember.map(r => [r.member, r.hours, r.shifts]), [['Sam Jones', 2, 1], ['Pat Example', 1, 1]]);
  assert.equal(res.totalHours, 3);
});

test('get_event hides public details unless asked and lists attendance', async () => {
  const { data } = setup();
  const res = await data.getEvent({ kp: 101 });
  assert.equal(res.event.fields.NameofOwnerOccupant, undefined);
  assert.equal(res.event.fields.Phone, undefined);
  assert.equal(res.event.fields.Address, '1 Main St');
  assert.equal(res.attendance.count, 1);
  const shown = await data.getEvent({ kp: 101, includePublicInfo: true });
  assert.equal(shown.event.fields.NameofOwnerOccupant, 'J. Public');
  const credits = await data.getEvent({ kp: 100 });
  assert.equal(credits.event.stipendEventCredits, '1');
});

test('stipend_for_member finds the Slack ID in CODEs and asks for the right quarter', async () => {
  const { data, client } = setup({ stipend: () => ({ status: 'ok', totalCredits: 4 }) });
  const res = await data.stipendForMember({ member: '#57' });
  assert.equal(res.slackMemberId, 'U0PAT1234');
  const call = client.calls.find(c => c.stipend).stipend;
  assert.deepEqual(call, { slackMemberID: 'U0PAT1234', startDate: '12/1/2026', endDate: '2/28/2027' });
  await assert.rejects(data.stipendForMember({ member: 'Sam Jones' }), /Slack member ID/);
  const direct = await data.stipendForMember({ slackMemberId: 'U0SAM9999', start: '2026-09-01', end: '2026-11-30', creditValue: 12 });
  assert.equal(direct.report.status, 'ok');
  assert.equal(client.calls.filter(c => c.stipend).at(-1).stipend.creditValue, 12);
});

test('stipend not_found is explained', async () => {
  const { data } = setup({ stipend: () => ({ status: 'not_found' }) });
  await assert.rejects(data.stipendForMember({ slackMemberId: 'U0NOBODY1' }), /no member with Slack ID/);
});

test('truck_status shows the worst open status and the last check', async () => {
  const { data } = setup();
  const res = await data.truckStatus();
  const r423 = res.fleet.find(f => f.apparatus === 'Rescue 423');
  const a421 = res.fleet.find(f => f.apparatus === 'Ambulance 421');
  assert.equal(r423.status, 'Out of Service');
  assert.equal(r423.openIssues, 1);
  assert.equal(a421.status, 'In Service (no open issues)');
  assert.equal(a421.lastTruckCheck, '2026-12-18');
  assert.equal(res.openIssues.length, 1);
  const closed = await data.truckIssues({ status: 'closed', apparatus: '421' });
  assert.equal(closed.count, 1);
});

test('scba_status flags hydro and flow tests coming due, ignoring retired cylinders', async () => {
  const { data } = setup();
  const res = await data.scbaStatus({ days: 90 });
  assert.deepEqual(res.cylinders.hydroDueOrOverdue.map(c => c.serial), ['S1']);
  assert.deepEqual(res.packs.flowTestDueOrOverdue.map(p => p.pack), ['P1']);
  assert.equal(res.packChecks.last30Days, 1);
});

test('expiring_certs lists due items for active members only', async () => {
  const { data } = setup();
  const res = await data.expiringCerts({ days: 60 });
  assert.deepEqual(res.items.map(i => [i.member, i.item, i.due]), [
    ['Pat Example', 'EMT Recert Date', '2027-01-31'],
    ['Pat Example', 'Mask Fit Date', '2027-02-01']
  ]);
});

test('find_records keeps to the read list and filters member data', async () => {
  const { data } = setup();
  await assert.rejects(data.findRecords({ layout: 'Personnel_API', query: [{ ID: '*' }] }), /isn't on the read list/);
  const res = await data.findRecords({ layout: 'Personnel_DEV', query: [{ ID: '==1' }] });
  assert.equal(res.returned, 1);
  assert.ok(!JSON.stringify(res).includes('Social Security'));
  await assert.rejects(data.findRecords({ layout: 'Personnel_DEV', query: [{ 'Date of Birth': '01/*' }] }), /sensitive field/);
});

test('a layout missing a key field is reported, not joined wrongly', async () => {
  const tables = { ...TABLES, 'Attendance_DEV': TABLES.Attendance_DEV.map(({ kf_personnel, ...rest }) => rest) };
  const data = createCodesData(createFakeClient(tables), { now: NOW });
  await assert.rejects(data.dutyCrewHours({ start: '2026-12-01', end: '2026-12-31' }), /missing "kf_personnel"/);
});

test('the start-up check confirms the filter removes SSN', async () => {
  const { data } = setup();
  const res = await data.selfCheck(['Personnel_DEV']);
  assert.equal(res.sensitiveFilter.ok, true);
  assert.equal(res.sensitiveFilter.personnelHasSSNField, true);
});

test('the start-up check flags personal-looking fields on non-member layouts', async () => {
  const tables = { ...TABLES, 'Equipment Report Data': [{ ID: 'E1', 'Owner Medical Notes': 'x' }] };
  const data = createCodesData(createFakeClient(tables), { now: NOW });
  const res = await data.selfCheck(['Equipment Report Data']);
  assert.deepEqual(res['Equipment Report Data'].fieldsToReview, ['Owner Medical Notes']);
});
