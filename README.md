# Ramsey Rescue CODEs MCP (chiefs, read only)

A small MCP server that lets Claude Code read the department's CODEs
(FileMaker) data: events, attendance, members, stipends, trucks, SCBA and
certifications. It runs **on your own Mac** with **your own CODEs login**. It
is separate from the Duty Crew app (its own repository, nothing hosted).

Built from the department's CODEs spec `RAMSEY-CHIEF-MCP.md` (2026-12-19).

New chief? Follow [SETUP_FOR_CHIEFS.md](SETUP_FOR_CHIEFS.md).

- **Read only.** The server can only sign in, read layouts and records, run
  finds, and run the read-only `StipendReport_API_SlackID` script. Every
  other call (create, edit, delete, uploads, any other script) is refused in
  `src/fmClient.js` before it leaves your Mac.
- **No sensitive fields.** SSN, date of birth, medical, insurance, licence
  numbers, emergency contacts, photos and signatures are removed from every
  record, related field and portal row before Claude sees it
  (`src/sensitive.js`). Details about members of the public on incident
  reports are hidden unless you ask. The filter works on field names: if
  someone typed sensitive details into a free-text field (Notes, an incident
  narrative), that text is shown as written.
- **Your password stays in the macOS Keychain.** It is never written to a
  file or sent anywhere but CODEs.
- **CODEs reports are the record.** Hours and monthly points worked out here
  are estimates. Stipends come from CODEs' own script.

## Setup (once per Mac)

Requires Node.js 22 or later (`node -v`).

1. Get the code and install:

   ```bash
   git clone https://github.com/dbrown-rrs/ramsey-codes-mcp.git ~/ramsey-codes-mcp
   ```

   ```bash
   cd ~/ramsey-codes-mcp && npm ci
   ```

2. Put your CODEs password in the Keychain (it asks for the password; use
   your own CODEs username in place of `YOUR_CODES_USERNAME`):

   ```bash
   security add-generic-password -s ramsey-codes-mcp -a "YOUR_CODES_USERNAME" -w
   ```

3. Check it can sign in and read every layout:

   ```bash
   CODES_USERNAME="YOUR_CODES_USERNAME" npm run check
   ```

   Every line should say `ok`. A `FAIL` names the layout and the missing
   field; send that to Dave.

4. Add it to Claude Code (all your projects):

   ```bash
   claude mcp add ramsey-codes --scope user -e CODES_USERNAME="YOUR_CODES_USERNAME" -- node "$HOME/ramsey-codes-mcp/src/index.js"
   ```

   Start a new Claude Code session and run `/mcp`: `ramsey-codes` should be
   connected. Ask "what's my CODEs connection status?" to see the start-up
   check.

To update later: `git pull`, then `npm ci` in `~/ramsey-codes-mcp` (it
installs exactly the committed lockfile). `main` is what chiefs run, with
their CODEs login: change it only through reviewed commits. To remove: `claude mcp remove ramsey-codes --scope user`.

`CODES_PASSWORD` also works instead of the Keychain, for testing only:
never put it in `claude mcp add -e`, a `.mcp.json` or any file that could be
committed or shared.

Optional settings (`-e NAME=value` on `claude mcp add`): `CODES_HOST`
(default `codes03.firecodes.app`), `CODES_DATABASE` (default `Ramsey Rescue`),
`CODES_KEYCHAIN_SERVICE` (default `ramsey-codes-mcp`).

## Tools

| Tool | Answers | Reads |
|---|---|---|
| `codes_status` | Who's signed in; start-up check | layout metadata |
| `list_events` | What happened between two dates (by kind / type) | `Events_API` |
| `get_event` | One event, its credits and who attended | `Events_DEV`, `Events_API`, `Attendance_DEV` |
| `member_attendance` | A member's attendance, pending requests, duty hours, estimated monthly points | `Attendance_DEV`, `Attendance_API` |
| `list_members` | The roster by status / rank | `Personnel_DEV`, `Department Years of Service` |
| `get_member` | One member's record, training, life credit, officer positions | `Personnel_DEV` + member tables |
| `stipend_for_member` | Any member's stipend for a quarter, YTD or dates | `StipendReport_API_SlackID` script |
| `duty_crew_hours` | Duty crew hours per member | `Attendance_DEV`, `Attendance_API` |
| `truck_status` | Fleet status, open issues, last truck check | `Apparatus_API`, `Truck Issue Report`, `Truck Check Configurable DEV` |
| `truck_issues` | Truck issues and their notes | `Truck Issue Report` |
| `scba_status` | Hydro and flow tests coming due, recent pack checks | SCBA layouts |
| `expiring_certs` | Recerts and mask fits due | `Personnel_DEV` |
| `find_records` | Anything else, on an allow-listed layout (max 100 rows) | any layout in `src/layouts.js` |
| `layout_fields` | Which layouts / fields exist | layout metadata |

`member` accepts a name, a member number (`#57`) or an internal ID (`id:57`).
A bare number matches either, and Claude asks which one when both match.

**Stipend lookups are logged** on your Mac (Claude Code's MCP log): whose
Slack ID and which dates, never the credits or payout. That log is local and
editable, so it is not an audit trail; CODEs' own logs are.

**Stipend Slack IDs.** CODEs' stipend script finds a member by Slack ID. The
server looks it up from attendance rows the Duty Crew app sent to CODEs; for a
member with none, give the Slack ID (the Duty Crew connector's
`find_members` has it).

## Known gaps (spec section 11)

- Not on any layout: about 100 old Event Report fields, apparatus equipment
  counts, most old truck-maintenance fields, and the stipend inputs
  (special-approved flag, member minimum, `SLACKMemberID`). The stipend
  script reads those itself; it does not apply a member's guaranteed minimum.
- A few field names (truck check date, truck on an issue, SCBA hydro / flow
  test dates) aren't in the spec. The tools find them by name from the layout
  and say which field they used. If one guesses wrong, tell Claude Code which
  field is right and update `src/data.js`.
- The sensitive-field filter fails closed: related fields (`Table::Field`)
  and the stipend report are filtered with the member-data patterns on every
  layout, so a name like "Medical Call Type" or "Insurance Carrier" on an
  event or truck is hidden too. If a field you need is missing, that's why.
- SCBA due dates assume a hydro test every 5 years and a flow test every
  year; recert dates are read as due dates and Mask Fit Date as due a year
  later.

## Development

```bash
npm test
```

Tests run without CODEs (an in-memory stand-in). The sensitive-field test
also runs against `test/fixtures/personnel_dev.captured.json` when present:
create it with `npm run capture-fixture` (it saves the live layout's field
**names** with every value replaced by `REDACTED`).

Logs go to stderr (Claude Code's MCP log), never record values or
passwords. The session is reused and signed out when Claude Code closes the
server.

### Later: claude.ai

To use this from claude.ai, the same tools can move into the Duty Crew app as
a separate chiefs-only connector (Slack sign-in, each chief's CODEs login
stored encrypted). `src/` is plain CommonJS with no Mac-only code outside
`config.js`, so it can be reused there.
