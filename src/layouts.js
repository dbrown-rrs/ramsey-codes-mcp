/**
 * The layouts this server may read (spec section 4). Any other layout is
 * refused by the FileMaker client.
 *
 *   memberData - holds or links to member records: the section 7 name pattern
 *                is applied on top of the exact list
 *   publicInfo - field-name pattern for details about members of the public,
 *                hidden unless a tool is asked for them
 *   keys       - fields the tools rely on; checked against the layout's
 *                metadata before first use (spec section 10)
 */

'use strict';

const EVENT_PUBLIC_INFO = /owner|occupant|driver ?name|^phone|patient|witness|insur|licen[cs]e|plate|birth|dob/i;

const LAYOUTS = {
  // Core
  'Events_API': { keys: ['kp', 'Date', 'Incident Type'] },
  'Events_DEV': { keys: ['kp', 'Date', 'Incident Type'], publicInfo: EVENT_PUBLIC_INFO },
  'Attendance_DEV': { memberData: true, keys: ['kp', 'kf_event', 'kf_personnel', 'kf_type', 'Date'] },
  'Attendance_API': { memberData: true, keys: ['kp', 'kf_event', 'kf_personnel', 'kf_type'] },
  'Attendance_Export': { memberData: true, keys: ['kp', 'kf_event', 'kf_personnel', 'kf_type'] },
  'Personnel_DEV': { memberData: true, keys: ['ID', 'Company ID #'] },
  'Department Years of Service': { memberData: true, keys: ['MembershipStatus', 'Full Name Last First wID'] },
  'Membership Roster': { memberData: true, keys: ['Company ID #'] },
  'Apparatus_API': { keys: ['ID'] },
  'Apparatus': {},

  // Trucks and equipment
  'Truck Check Configurable DEV': { keys: ['id'] },
  'Items Checked': { keys: ['TruckCheckID', 'ApparatusID'] },
  'Items to Check': {},
  'Truck Issue Report': { keys: ['ID', 'Status'] },
  'TruckReport_API': {},
  'ReportEntries': { keys: ['ID', 'KF_ReportID'] },
  'Truck Maintenance Report': {},
  'Equipment Report Data': { keys: ['ID'] },
  'TRE Dev': {},
  'Tech Rescue Equipment Log': {},
  'Gear Inventory': { memberData: true },
  'Gear Inventory List': { memberData: true },
  'Pager Inventory List': { memberData: true },

  // SCBA
  'SCBA Pak CheckData 3': {},
  'SCBA Pak CheckReports 2': {},
  'SCBA Fill_Maintenance': {},
  'SCBA Bottle list Copy': {},
  'SCBA Bottle Inventory': {},
  'SCBA Pack list': {},

  // Members: credit, training, history
  'LOSAP': { memberData: true },
  'Life Member Credit': { memberData: true, keys: ['kf_firefighter'] },
  'Years of Service': { memberData: true, keys: ['ID_Member'] },
  'Officer Positions': { memberData: true, keys: ['kf_firefighter'] },
  'Training Database Copy': { memberData: true, keys: ['kf_Firefighter Name', 'Class ID'] },
  'Training Class Name List': {},
  'Driver Training': { memberData: true, keys: ['kf_FF Name'] },

  // Smaller tables. (Incident Report Refusal Form is left out on purpose:
  // it is a patient's refusal of care.)
  'Contacts_Emergency_Preplan': { memberData: true },
  'PrePlan': {},
  'Street Index': {},
  'Incident Report Service Notification Form': { memberData: true, publicInfo: EVENT_PUBLIC_INFO },
  'Incident Report CO Form': { memberData: true, publicInfo: EVENT_PUBLIC_INFO },
  'Uniform Request': {},
  'Equipment Request': {},
  'Training Request': {},
  'Gas Meter Inventory': {},
  'Gas Meter Maintenance': {},
  'HazMat Event': {},
  'Announcements Data': {}
};

const LAYOUT_NAMES = Object.keys(LAYOUTS);

function layoutInfo(name) {
  return Object.prototype.hasOwnProperty.call(LAYOUTS, name) ? LAYOUTS[name] : null;
}

module.exports = { LAYOUTS, LAYOUT_NAMES, layoutInfo, EVENT_PUBLIC_INFO };
