# CLAUDE.md

A local-only MCP server (stdio) that a Ramsey Rescue chief runs on their own
Mac, with their own CODEs login (macOS Keychain), to read CODEs (FileMaker
Data API) from Claude Code. Setup for chiefs: `SETUP_FOR_CHIEFS.md`. Details:
`README.md`. This repository is **public**: never commit a password, a
member's real name, Slack ID or CODEs record IDs, or anything captured from
live CODEs (`test/fixtures/personnel_dev.captured.json` is git-ignored).

## Rules that must hold

- **Read only**, enforced in one place: `assertReadOnly()` in
  `src/fmClient.js`. Only sign-in/out, layout metadata, record reads, `_find`
  and the `StipendReport_API_SlackID` script (on `Events_API`) are allowed.
  No create, edit, delete, uploads or other scripts (`script`,
  `script.prerequest`, `script.presort` are refused).
- **Sensitive fields** (spec section 7) are stripped from every response
  inside the client (`src/sensitive.js`); finds and sorts on them are
  refused. Fail closed: when in doubt, hide.
- **Layouts** are limited to `src/layouts.js`.
- `stipend_for_member` looks up any member's stipend, gated by the chief's
  own CODEs privileges. Log the lookup, never credit or payout figures.
- **Logging** goes to stderr through `src/log.js`: stdout carries the MCP
  protocol. Never log record values or passwords. No `console.*`.
- Be gentle with the shared CODEs server: narrow date ranges (<= 400 days),
  page results, reuse one session.

## Commands

- `npm ci` then `npm test` (Node 22+, `node:test`, no CODEs needed)
- `CODES_USERNAME=... npm run check` checks every layout against live CODEs
