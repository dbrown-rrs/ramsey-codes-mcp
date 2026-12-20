/**
 * Settings and the CODEs login. The password is read from the macOS Keychain
 * (or CODES_PASSWORD) at start-up and never written anywhere.
 *
 *   CODES_USERNAME          your CODEs login (required)
 *   CODES_PASSWORD          optional; otherwise read from the Keychain
 *   CODES_KEYCHAIN_SERVICE  Keychain item name (default ramsey-codes-mcp)
 *   CODES_HOST              default codes03.firecodes.app
 *   CODES_DATABASE          default Ramsey Rescue
 */

'use strict';

const { execFileSync } = require('node:child_process');
const { logWarn } = require('./log');

const DEFAULT_SERVICE = 'ramsey-codes-mcp';

// `security` exits 44 when there is no such item; anything else (locked
// Keychain, access denied) is a different problem with a different fix.
const KEYCHAIN_NOT_FOUND = 44;

function readKeychainPassword(service, account, exec = execFileSync) {
  try {
    return exec('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).replace(/\n$/, '');
  } catch (error) {
    if (error && error.status === KEYCHAIN_NOT_FOUND) return null;
    const why = error && error.code === 'ENOENT' ? '/usr/bin/security not found (this server needs macOS, or set CODES_PASSWORD for testing)'
      : `the Keychain refused (exit ${error && error.status}): unlock it, or allow access when macOS asks`;
    throw new Error(`Couldn't read the CODEs password from the Keychain item "${service}": ${why}`);
  }
}

/**
 * @param {Object} [env]
 * @param {Function} [readKeychain] - for tests
 */
function readConfig(env = process.env, readKeychain = readKeychainPassword) {
  const username = (env.CODES_USERNAME || '').trim();
  if (!username) {
    throw new Error('CODES_USERNAME is not set. Add it to the MCP server\'s env (see README.md).');
  }
  const service = (env.CODES_KEYCHAIN_SERVICE || DEFAULT_SERVICE).trim();
  if (env.CODES_PASSWORD) logWarn('Using CODES_PASSWORD from the environment; the Keychain is the safer place for it');
  const password = env.CODES_PASSWORD || readKeychain(service, username);
  if (!password) {
    throw new Error(`No CODEs password found. Add it to the Keychain: security add-generic-password -s ${service} -a "${username}" -w`);
  }
  const host = (env.CODES_HOST || 'codes03.firecodes.app').trim();
  // A bare host name only, so a pasted URL can't send the login elsewhere
  if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw new Error(`CODES_HOST must be a host name like codes03.firecodes.app, not "${host}"`);
  return {
    host,
    database: (env.CODES_DATABASE || 'Ramsey Rescue').trim(),
    username,
    password,
    timezone: 'America/New_York'
  };
}

module.exports = { readConfig, readKeychainPassword, DEFAULT_SERVICE };
