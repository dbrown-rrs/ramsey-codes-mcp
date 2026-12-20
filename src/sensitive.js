/**
 * Drops sensitive member fields from every CODEs response before anything
 * reaches Claude (RAMSEY-CHIEF-MCP spec, section 7).
 *
 * The FileMaker Data API returns every field on a layout and can't be asked
 * for a subset, so this runs inside the FileMaker client on every record,
 * related field ("Table Occurrence::Field") and portal row. No tool can see
 * an unfiltered record.
 */

'use strict';

/** Section 7: removed from every layout, matched on the field name exactly. */
const SENSITIVE_FIELDS = new Set([
  'Social Security Number',
  'Social Security NumberCalc',
  'SocialSecurityExemptions',
  'SocialSecurityStatus',
  'W4CalcComplete',
  'Date of Birth',
  'AgefromDOB',
  'Drivers License Num',
  'Drivers License Photo',
  'Medical Allergies',
  'Medications',
  'Medical History',
  'Blood Type',
  'Health Insurance Carrier',
  'Health Insurance Policy Number',
  'Physicians Name & Phone',
  'Resting Pulse',
  'Resting Pressure',
  'Resting Respirations',
  'Resting Lung Sounds',
  'Working Pulse',
  'Working Pressure',
  'Working Respirations',
  'Working Lung Sounds',
  'Organ Donor',
  'Religion',
  'Height',
  'Weight',
  'Eye Color',
  'Hair Color',
  'Distinguishing Marks, Scars or Tattoos',
  'Hearing Impaired',
  'Wear Glasses',
  'Employee Picture',
  'signature',
  'Chief Signature',
  'Emergency Contact  First Name', // the two spaces are real
  'Emergency Contact  Last Name',
  'Emergency Contact  Phone',
  'Emergency Contact City',
  'Emergency Contact County',
  'Emergency Contact Full Address',
  'Emergency Contact Full Name',
  'Emergency Contact Postal Code',
  'Emergency Contact State',
  'Emergency Contact Street',
  'SignaturePNG',
  'SignaturePNG2',
  'WebSignature'
]);

/**
 * Backstop for member data: layouts that hold or link to member records, and
 * every related field ("Occurrence::Field"). Not applied to the own fields of
 * other layouts.
 */
// ("organ" but not "organization": Years of Service has a legitimate Organization field)
const MEMBER_PATTERN = /social|birth|dob|medical|medication|allerg|insurance|physician|blood type|license num|religion|organ(?!i[sz]ation)|emergency contact|pulse|respiration|lung/i;

/**
 * The highest-risk names, refused on every layout and table occurrence (the
 * full pattern above only applies to member data).
 */
const HIGH_RISK_PATTERN = /social ?security|date ?of ?birth|\bdob\b/i;

// SSN as its own word or in capitals ("SSN", "SSN Last4", "member_ssn",
// "MemberSSN"), but not the "ssn" inside ordinary words: AddressNumber,
// ClassNumDay (seen on the live layouts).
const SSN_CAPS = /(^|[^A-Z])SSN|SSN($|[^A-Z])/; // not inside an all-caps word (CLASSNUMBER)
const isSsnName = (field) => SSN_CAPS.test(field) || /(^|[^a-z])ssn/i.test(field);

// FileMaker field names are case-insensitive, so the exact list is matched
// without case (a find on "weight" reaches the Weight field).
const SENSITIVE_LOWER = new Set([...SENSITIVE_FIELDS].map(n => n.toLowerCase()));

// Personal only on member data: apparatus and equipment layouts have their own
// Height (clearance) and Weight.
const MEMBER_ONLY = new Set(['height', 'weight']);

/** Split "Table Occurrence::Field" into its parts. */
function splitKey(key) {
  const i = key.lastIndexOf('::');
  return i === -1 ? { occurrence: '', field: key } : { occurrence: key.slice(0, i), field: key.slice(i + 2) };
}

/**
 * @param {string} key - a field name as the Data API returns it
 * @param {boolean} memberData - the layout is based on Personnel Records (or holds people's details)
 */
function isSensitiveKey(key, memberData) {
  const { occurrence, field } = splitKey(String(key));
  const lower = field.toLowerCase();
  if (MEMBER_ONLY.has(lower)) return !!(memberData || occurrence);
  if (SENSITIVE_LOWER.has(lower) || SENSITIVE_LOWER.has(String(key).toLowerCase())) return true;
  if (HIGH_RISK_PATTERN.test(field) || isSsnName(field)) return true;
  // Related fields ("Occurrence::Field") may come from any member table
  // occurrence, whatever it is called, so the pattern covers all of them.
  if ((memberData || occurrence) && MEMBER_PATTERN.test(field)) return true;
  return false;
}

function stripObject(obj, memberData) {
  const out = {};
  for (const [key, value] of Object.entries(obj || {})) {
    if (!isSensitiveKey(key, memberData)) out[key] = value;
  }
  return out;
}

/**
 * A Data API record with every sensitive key removed from fieldData and from
 * each portal row. Returns a new object; the input is not changed.
 * @param {Object} record - { fieldData, portalData, recordId, modId }
 * @param {boolean} memberData
 */
function stripRecord(record, memberData) {
  const portalData = {};
  for (const [portal, rows] of Object.entries(record.portalData || {})) {
    portalData[portal] = (rows || []).map(row => stripObject(row, memberData));
  }
  return {
    recordId: record.recordId,
    fieldData: stripObject(record.fieldData, memberData),
    portalData
  };
}

/** Any parsed JSON value with sensitive keys removed at every depth (script results). */
function stripDeep(value, memberData = true) {
  if (Array.isArray(value)) return value.map(v => stripDeep(v, memberData));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!isSensitiveKey(k, memberData)) out[k] = stripDeep(v, memberData);
    }
    return out;
  }
  return value;
}

/** Layout metadata with sensitive field names removed. */
function stripFieldMeta(fields, memberData) {
  return (fields || []).filter(f => !isSensitiveKey(f.name, memberData));
}

module.exports = { SENSITIVE_FIELDS, MEMBER_PATTERN, HIGH_RISK_PATTERN, isSensitiveKey, stripRecord, stripDeep, stripFieldMeta, splitKey };
