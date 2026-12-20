/**
 * The MCP tools. All read only; each one maps to a question a chief asks
 * (spec section 9).
 */

'use strict';

const { z } = require('zod');
const { UserError } = require('./data');
const { logError } = require('./log');

const INSTRUCTIONS = `Ramsey Rescue CODEs (FileMaker), read only, signed in with the chief's own CODEs login.
Nothing here can create, change or delete a CODEs record. To change something, the chief does it in CODEs (or the Duty Crew / Maintenance apps).
Sensitive member fields (SSN, date of birth, medical, insurance, licence numbers, emergency contacts, signatures) are removed before you see anything; don't try to work around that.
Details about members of the public on incident reports are hidden unless the chief asks (include_public_info).
Free-text fields (Notes, narratives) are not filtered: don't repeat medical or identity details you happen to see there unless the chief asks for that record.
Dates are YYYY-MM-DD, America/New_York. Event kinds (Incident Type): Incident Day, Incident Night, Single Company, Drill, Meeting, Special, Duty Crew, Standby.
Stipend quarters: Dec-Feb, Mar-May, Jun-Aug, Sep-Nov. Hours and points you are given or work out are estimates; CODEs reports are the official numbers, so say so.
The server is shared with other departments: prefer the narrow tools, keep date ranges tight, and don't page through whole tables.`;

const json = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 1) }] });
const fail = (text) => ({ isError: true, content: [{ type: 'text', text }] });

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const MEMBER_DESC = 'A name ("Jane Smith", "Smith"), member number ("#57") or internal ID ("id:123"). A bare number matches either.';

function registerTools(server, data, { status }) {
  const guarded = (name, fn) => async (args) => {
    try {
      return json(await fn(args || {}));
    } catch (error) {
      if (error instanceof UserError) return fail(error.message);
      logError('Tool failed', error, { tool: name });
      const code = error.code ? ` (FileMaker error ${error.code})` : '';
      return fail(`Couldn't read CODEs${code}: ${error.message}`);
    }
  };
  const tool = (name, title, description, inputSchema, fn) =>
    server.registerTool(name, { title, description, inputSchema, annotations: { ...READ, title } }, guarded(name, fn));

  tool('codes_status', 'CODEs connection status',
    'Who is signed in to CODEs, today\'s date, and the start-up check (layouts and their key fields, and that sensitive fields are filtered).',
    {}, async () => status());

  tool('list_events', 'List events',
    'Calls, drills, meetings, specials, duty crew shifts and standbys between two dates (Events_API). Use get_event for one event\'s details and attendance.',
    {
      start: DATE, end: DATE,
      kind: z.enum(['Incident Day', 'Incident Night', 'Single Company', 'Drill', 'Meeting', 'Special', 'Duty Crew', 'Standby']).optional().describe('Incident Type'),
      type: z.string().optional().describe('Type of Event, e.g. "Fire - Structure", "PRACTICAL", "Parade"; FileMaker find syntax works ("Alarm*")'),
      limit: z.number().int().min(1).max(1000).optional().describe('Default 300')
    },
    (a) => data.listEvents(a));

  tool('get_event', 'Event details',
    'One event (Events_DEV) by its kp, with credits from Events_API and everyone who attended (position, truck, times, pending requests).',
    {
      kp: z.union([z.string(), z.number()]).describe('Event id (kp) from list_events'),
      include_public_info: z.boolean().optional().describe('Show owner/occupant/driver names and phone numbers. Only when the chief asks.')
    },
    (a) => data.getEvent({ kp: a.kp, includePublicInfo: !!a.include_public_info }));

  tool('member_attendance', 'Member attendance',
    'A member\'s attendance between two dates: counts by event kind, pending requests, duty crew hours, estimated monthly points, and the rows.',
    { member: z.string().describe(MEMBER_DESC), start: DATE, end: DATE, include_rows: z.boolean().optional().describe('Default true') },
    (a) => data.memberAttendance({ member: a.member, start: a.start, end: a.end, includeRows: a.include_rows !== false }));

  tool('list_members', 'List members',
    'The roster: member number, ID, name, rank, membership status, email, mobile. Former members are left out unless asked.',
    {
      status: z.string().optional().describe('MembershipStatus, e.g. Regular, Probationary, Associate, Active Life Member, Explorer, Driver Only, Leave of Absence, Former Member'),
      rank: z.string().optional().describe('Part of a rank, e.g. Captain, Lieutenant'),
      include_former: z.boolean().optional()
    },
    (a) => data.listMembers({ status: a.status, rank: a.rank, includeFormer: !!a.include_former }));

  tool('get_member', 'Member record',
    'One member\'s record (sensitive fields removed) with certification dates, training classes, life member credit, officer positions, prior service and driver training.',
    { member: z.string().describe(MEMBER_DESC) },
    (a) => data.getMember(a.member));

  tool('stipend_for_member', 'Member stipend',
    'Any member\'s incentive stipend from CODEs\' read-only StipendReport_API_SlackID script: credits by type and payout. Give a member (their Slack ID is looked up in CODEs) or a Slack member ID, and a period or start/end.',
    {
      member: z.string().optional().describe(MEMBER_DESC),
      slack_member_id: z.string().optional().describe('e.g. U0123ABC; needed when CODEs has no Slack ID for the member'),
      period: z.enum(['this_quarter', 'last_quarter', 'ytd']).optional().describe('Default this_quarter. ytd starts Dec 1.'),
      start: DATE.optional(), end: DATE.optional(),
      credit_value: z.number().positive().optional().describe('Dollars per credit; default 10')
    },
    (a) => data.stipendForMember({ member: a.member, slackMemberId: a.slack_member_id, period: a.period, start: a.start, end: a.end, creditValue: a.credit_value }));

  tool('duty_crew_hours', 'Duty crew hours',
    'Duty crew hours per member between two dates (Duty Crew attendance, hours from Attendance_API).',
    { start: DATE, end: DATE },
    (a) => data.dutyCrewHours(a));

  tool('truck_status', 'Fleet status',
    'Every apparatus with its worst open response status (In Service / Limited / Out of Service), open issue count and last truck check in the past 60 days, plus the open issues.',
    {}, () => data.truckStatus());

  tool('truck_issues', 'Truck issues',
    'Truck issue reports with their notes. Default: open issues.',
    {
      apparatus: z.string().optional().describe('Apparatus name or ID'),
      status: z.enum(['open', 'closed', 'all']).optional(),
      since: DATE.optional().describe('Only issues dated on or after this date')
    },
    (a) => data.truckIssues(a));

  tool('scba_status', 'SCBA status',
    'Cylinders due or overdue for hydrostatic test, packs due for flow test, and pack checks in the last 30 days.',
    { days: z.number().int().min(0).max(730).optional().describe('Look-ahead window, default 90') },
    (a) => data.scbaStatus(a));

  tool('expiring_certs', 'Expiring certifications',
    'Active members\' recertifications and other dated items due within N days (and overdue ones).',
    { days: z.number().int().min(0).max(730).optional().describe('Default 60'), include_overdue: z.boolean().optional().describe('Default true') },
    (a) => data.expiringCerts({ days: a.days ?? 60, includeOverdue: a.include_overdue !== false }));

  tool('find_records', 'Find CODEs records',
    'Escape hatch: a FileMaker find on any readable layout (see layout_fields). Sensitive fields are always removed; at most 100 records. Prefer the specific tools.',
    {
      layout: z.string(),
      query: z.array(z.record(z.union([z.string(), z.number()]))).min(1).max(20)
        .describe('Find requests, OR\'d. Dates MM/DD/YYYY, ranges "a...b", "==x" exact, "*" any; add "omit": "true" to exclude.'),
      sort: z.array(z.object({ fieldName: z.string(), sortOrder: z.enum(['ascend', 'descend']).optional() })).optional(),
      limit: z.number().int().min(1).max(100).optional().describe('Default 50'),
      include_portals: z.boolean().optional(),
      include_public_info: z.boolean().optional()
    },
    (a) => data.findRecords({ layout: a.layout, query: a.query, sort: a.sort, limit: a.limit, includePortals: !!a.include_portals, includePublicInfo: !!a.include_public_info }));

  tool('layout_fields', 'Layout fields',
    'With no layout: which readable layouts exist on the server. With a layout: its fields and portals (sensitive names hidden).',
    { layout: z.string().optional() },
    (a) => data.layoutFields(a));
}

module.exports = { registerTools, INSTRUCTIONS };
