#!/usr/bin/env node
/**
 * Writes test/fixtures/personnel_dev.captured.json: a Personnel_DEV record
 * built from the live layout's FIELD NAMES only, every value "REDACTED".
 * No member data is read or saved. The sensitive-field test uses it when present.
 *   CODES_USERNAME=... npm run capture-fixture
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readConfig } = require('../src/config');
const { FileMakerClient } = require('../src/fmClient');

(async () => {
  const client = new FileMakerClient(readConfig());
  try {
    const meta = await client.layoutMeta('Personnel_DEV');
    const fieldData = Object.fromEntries(meta.rawFieldNames.map(n => [n, 'REDACTED']));
    const portalData = Object.fromEntries(Object.keys(meta.portals).map(p => [p, []]));
    const out = { capturedFrom: 'Personnel_DEV field names', fieldCount: meta.rawFieldNames.length, record: { recordId: '1', modId: '1', fieldData, portalData } };
    const file = path.join(__dirname, '..', 'test', 'fixtures', 'personnel_dev.captured.json');
    fs.writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
    process.stdout.write(`Wrote ${file} (${meta.rawFieldNames.length} field names, values redacted)\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  } finally {
    await client.logout();
  }
})();
