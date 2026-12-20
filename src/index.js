#!/usr/bin/env node
/**
 * Ramsey Rescue CODEs MCP server (stdio), read only. Runs on the chief's own
 * computer with the chief's own CODEs login. See README.md.
 */

'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { readConfig } = require('./config');
const { FileMakerClient } = require('./fmClient');
const { createCodesData } = require('./data');
const { registerTools, INSTRUCTIONS } = require('./tools');
const { today } = require('./dates');
const { log, logError } = require('./log');

async function main() {
  const config = readConfig();
  const client = new FileMakerClient(config);
  const data = createCodesData(client);

  // Start-up check in the background (spec section 10): Claude Code doesn't
  // wait on it, and a tool that needs a layout checks that layout itself.
  let check = null;
  const runCheck = () => {
    check = data.selfCheck().catch(error => ({ error: error.message }));
    return check;
  };
  runCheck();

  const server = new McpServer({ name: 'ramsey-rescue-codes', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  registerTools(server, data, {
    status: async () => ({
      signedInAs: config.username,
      host: config.host,
      database: config.database,
      today: today(),
      readOnly: true,
      // Run the check again if it didn't pass (e.g. no network at start-up)
      startupCheck: await (async () => {
        const last = await (check || runCheck());
        const passed = !last.error && Object.values(last).every(r => r.ok);
        return passed ? last : runCheck();
      })()
    })
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await client.logout();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('end', shutdown);

  await server.connect(new StdioServerTransport());
  log('Ramsey Rescue CODEs MCP is running (read only)', { user: config.username });
}

main().catch(error => {
  logError('CODEs MCP failed to start', error);
  process.exit(1);
});
