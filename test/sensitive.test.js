'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SENSITIVE_FIELDS, MEMBER_PATTERN, stripRecord, stripDeep, isSensitiveKey, stripFieldMeta } = require('../src/sensitive');

const FIXTURES = ['personnel_dev.synthetic.json', 'personnel_dev.captured.json']
  .map(f => path.join(__dirname, 'fixtures', f))
  .filter(f => fs.existsSync(f));

const baseName = (k) => (k.includes('::') ? k.slice(k.lastIndexOf('::') + 2) : k);

for (const file of FIXTURES) {
  test(`no section 7 field survives a Personnel_DEV response (${path.basename(file)})`, () => {
    const { record } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const out = stripRecord(record, true);
    const keys = [...Object.keys(out.fieldData), ...Object.values(out.portalData).flat().flatMap(r => Object.keys(r))];
    for (const key of keys) {
      assert.ok(!SENSITIVE_FIELDS.has(baseName(key)), `${key} survived`);
      assert.ok(!MEMBER_PATTERN.test(baseName(key)), `${key} survived the member pattern`);
    }
    // the input is untouched
    assert.ok('Social Security Number' in record.fieldData || !('Social Security Number' in out.fieldData));
  });
}

test('ordinary member fields are kept', () => {
  const { record } = JSON.parse(fs.readFileSync(FIXTURES[0], 'utf8'));
  const out = stripRecord(record, true).fieldData;
  for (const key of ['ID', 'Company ID #', 'First Name', 'Last Name', 'Rank', 'Email', 'Mobile Phone', 'EMT Recert Date', 'Date of Hire']) {
    assert.ok(key in out, `${key} was dropped`);
  }
  assert.equal(out['Social Security Number'], undefined);
  assert.equal(out['Emergency Contact  First Name'], undefined);
  assert.equal(out['Spouse Date of Birth'], undefined); // backstop
  assert.equal(out['SSN Last4'], undefined);
  assert.equal(out['Personnel Records::Social Security Number'], undefined);
  assert.equal(out['Personnel Records Co1::Date of Birth'], undefined);
});

test('the member pattern only applies to member data', () => {
  assert.equal(isSensitiveKey('Bottle Pressure', false), false); // SCBA
  assert.equal(isSensitiveKey('Working Pressure', false), true); // exact list applies everywhere
  assert.equal(isSensitiveKey('Medical Notes', false), false);
  assert.equal(isSensitiveKey('Medical Notes', true), true);
  assert.equal(isSensitiveKey('Personnel Records::Medical Notes', false), true);
  assert.equal(isSensitiveKey('Members::Medical Notes', false), true); // any related occurrence
  assert.equal(isSensitiveKey('Attendance::SignaturePNG', false), true);
  assert.equal(isSensitiveKey('Patient Date of Birth', false), true); // high-risk on any layout
  assert.equal(isSensitiveKey('Contacts::SSN', false), true);
  for (const name of ['SSN', 'SSN Last4', 'member_ssn', 'MemberSSN', 'ssn']) assert.equal(isSensitiveKey(name, false), true, name);
  assert.equal(isSensitiveKey('CLASSNUMBER', false), false);
  for (const name of ['AddressNumber', 'ClassNumDay', 'ClassNumber']) {
    assert.equal(isSensitiveKey(name, true), false, `${name} (seen on the live layouts) is not an SSN`);
  }
  assert.equal(isSensitiveKey('Dobbs Ferry Unit', false), false);
  assert.equal(isSensitiveKey('weight', true), true); // FileMaker names ignore case
  assert.equal(isSensitiveKey('Height', false), false); // apparatus clearance
  assert.equal(isSensitiveKey('Weight', false), false);
  assert.equal(isSensitiveKey('Personnel Records::Weight', false), true);
  assert.equal(isSensitiveKey('HAIR COLOR', false), true);
  assert.equal(isSensitiveKey('Personnel Records::eye color', false), true);
  assert.equal(isSensitiveKey('Organization', true), false); // Years of Service
  assert.equal(isSensitiveKey('Organ Donor Status', true), true);
});

test('field metadata is filtered the same way', () => {
  const fields = [{ name: 'ID' }, { name: 'Social Security Number' }, { name: 'Spouse Date of Birth' }];
  assert.deepEqual(stripFieldMeta(fields, true).map(f => f.name), ['ID']);
});

test('the stipend script result keeps every documented key (stipend API spec 7b)', () => {
  const doc = {
    status: 'ok', slackMemberID: 'U0EXAMPLE1', personnelID: 1, companyID: 1,
    firstName: 'A', lastName: 'B', fullName: 'B, A', driverFF: 'Yes', membershipStatus: 'Matriculating',
    eligible: true, range: { startDate: '7/1/2026', endDate: '7/9/2026' }, creditValue: 10,
    activity: { callsDay: 8, callsNight: 0 },
    credits: { callCredits: 16, drills: 0, drillCreditsCounted: 0, specialCredits: 1, dutyCredits: 0, totalCredits: 17 },
    payout: 170
  };
  assert.deepEqual(stripDeep(doc, true), doc);
});
