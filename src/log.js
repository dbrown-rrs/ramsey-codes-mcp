/**
 * Logging for a stdio MCP server: stdout carries the MCP protocol, so every
 * log line goes to stderr (Claude Code keeps it in its MCP log).
 * Never log record values, credentials or stipend figures here.
 */

'use strict';

function write(level, message, meta) {
  const line = { time: new Date().toISOString(), level, message };
  if (meta && Object.keys(meta).length) line.meta = meta;
  process.stderr.write(`${JSON.stringify(line)}\n`);
}

module.exports = {
  log: (message, meta) => write('info', message, meta),
  logWarn: (message, meta) => write('warn', message, meta),
  logError: (message, error, meta) => write('error', message, { ...meta, error: error?.message })
};
