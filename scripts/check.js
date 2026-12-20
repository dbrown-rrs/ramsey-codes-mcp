#!/usr/bin/env node
/**
 * Sign in with your CODEs login, check every layout this server reads
 * (key fields present, sensitive-field filter working), then sign out.
 *   CODES_USERNAME=... npm run check
 */

'use strict';

const { readConfig } = require('../src/config');
const { FileMakerClient } = require('../src/fmClient');
const { createCodesData } = require('../src/data');
const { LAYOUT_NAMES } = require('../src/layouts');

(async () => {
  const client = new FileMakerClient(readConfig());
  try {
    const data = createCodesData(client);
    const onServer = new Set(await client.listLayouts());
    const missing = LAYOUT_NAMES.filter(n => !onServer.has(n));
    const results = await data.selfCheck(LAYOUT_NAMES.filter(n => onServer.has(n)));
    let failed = 0;
    for (const [name, r] of Object.entries(results)) {
      if (!r.ok) failed += 1;
      process.stdout.write(`${r.ok ? 'ok  ' : 'FAIL'}  ${name}${r.fields ? ` (${r.fields} fields)` : ''}${r.error ? `: ${r.error}` : ''}${r.note ? `: ${r.note}` : ''}\n`);
      if (r.fieldsToReview) process.stdout.write(`warn  ${name}: returned as-is, check these are not personal: ${r.fieldsToReview.join(', ')}\n`);
    }
    for (const name of missing) process.stdout.write(`--    ${name}: not on the server\n`);
    process.stdout.write(failed ? `\n${failed} problem(s).\n` : '\nAll good.\n');
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  } finally {
    await client.logout();
  }
})();
