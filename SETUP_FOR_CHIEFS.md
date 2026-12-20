# CODEs in Claude Code: setup for chiefs

This lets you ask Claude Code questions about CODEs, for example "who missed
drills this quarter?", "what's Smith's stipend?" or "any open truck issues?".
A small server runs on **your own Mac** and signs in with **your own CODEs
login**.

- **Read only.** It can't create, change or delete anything in CODEs. To
  change something, do it in CODEs.
- **No sensitive fields.** SSN, date of birth, medical, insurance, licence
  numbers, emergency contacts, photos and signatures are removed before
  Claude sees anything. Free-text notes are shown as typed, so treat answers
  with the same care as CODEs itself.
- **Your password stays in the macOS Keychain.** It is never put in a file.

Setup takes about 10 minutes.

## What you need

- A Mac with Terminal
- **Node.js 22 or later.** Check with `node -v`. If it's missing or older,
  install the LTS version from nodejs.org.
- **Claude Code.** Check with `claude --version`.
- Your **CODEs username and password**: the same login you use for CODEs.

## 1. Get the code

```bash
git clone https://github.com/dbrown-rrs/ramsey-codes-mcp.git ~/ramsey-codes-mcp
```

```bash
cd ~/ramsey-codes-mcp && npm ci
```

If the folder already exists, run `cd ~/ramsey-codes-mcp && git pull`
instead of the clone, then run the `npm ci` line.

## 2. Save your CODEs password in the Keychain

In the command below, replace `YOUR_CODES_USERNAME` with your CODEs
username, keeping the quotes:

```bash
security add-generic-password -s ramsey-codes-mcp -a "YOUR_CODES_USERNAME" -w
```

It asks for the password twice. **Nothing appears as you type**, not even
dots. That's normal: type it and press Return.

Don't add the item by hand in Keychain Access. The server looks for this
exact name (`ramsey-codes-mcp`) and account.

## 3. Check it can reach CODEs

```bash
cd ~/ramsey-codes-mcp
```

```bash
CODES_USERNAME="YOUR_CODES_USERNAME" npm run check
```

You should see `ok` next to every layout. Near the end, you should also see:
"Social Security Number is on Personnel_DEV and the filter removes it."

A couple of "fields to review" warnings are fine. If anything says `FAIL`,
send Dave that line.

## 4. Add it to Claude Code

```bash
claude mcp add ramsey-codes --scope user -e CODES_USERNAME="YOUR_CODES_USERNAME" -- node "$HOME/ramsey-codes-mcp/src/index.js"
```

Start a **new** Claude Code session and type `/mcp`. `ramsey-codes` should
say connected. Then ask:

> What's my CODEs connection status?

## Things to ask

- "List last month's incidents" / "Show event 1234"
- "How many drills has Smith made this quarter?"
- "Duty crew hours per member this month"
- "What's Smith's stipend this quarter?" or "…last quarter" / "…year to date"
  (quarters run Dec-Feb, Mar-May, Jun-Aug, Sep-Nov)
- "Any open truck issues?" / "When was each truck last checked?"
- "When are SCBA hydros and flow tests due?"
- "Whose certifications expire in the next 60 days?"
- "What fields are on the Training Database layout?"

Hours and points that Claude works out are **estimates**. CODEs reports are
the official numbers. Stipends come straight from CODEs' own stipend report.

The truck-check, truck-issue and SCBA answers rely on field names that were
guessed. If one looks wrong or empty, tell Dave what you asked and what
came back.

Keep date ranges reasonable, a year or less. The CODEs server is shared with
other departments.

## Keeping it up to date

When Dave says there's an update:

```bash
cd ~/ramsey-codes-mcp && git pull
```

```bash
cd ~/ramsey-codes-mcp && npm ci
```

Then start a new Claude Code session, or in `/mcp` pick `ramsey-codes` and
choose Reconnect. You don't need to run `claude mcp add` again.

## If something goes wrong

| What you see | What to do |
|---|---|
| `No CODEs password found` | Step 2 wasn't done for that exact username. Run it again; the username must match `CODES_USERNAME` exactly. |
| `The Keychain refused` | Unlock your Mac's login keychain, or click **Allow** when macOS asks, then reconnect. |
| `Couldn't reach CODEs` | Check your internet connection, or try again later if CODEs is down. |
| `CODEs login failed` | Your CODEs password changed. Delete the old Keychain item with `security delete-generic-password -s ramsey-codes-mcp -a "YOUR_CODES_USERNAME"`, then repeat step 2. |
| `MCP server ramsey-codes already exists` | It's already added, so skip step 4. To start over, run `claude mcp remove ramsey-codes --scope user` and then step 4 again. |
| `Missing script: "check"` | You're in the wrong folder. `cd ~/ramsey-codes-mcp` first. |
| `ramsey-codes` shows failed in `/mcp` | Run `node -v`. It must be 22 or later. Then repeat step 3 to see the error. |

## Removing it

```bash
claude mcp remove ramsey-codes --scope user
```

```bash
security delete-generic-password -s ramsey-codes-mcp -a "YOUR_CODES_USERNAME"
```

More detail, including the full list of tools and known gaps, is in
`README.md`.
