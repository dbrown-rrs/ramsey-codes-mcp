'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, readKeychainPassword } = require('../src/config');

test('needs a username', () => {
  assert.throws(() => readConfig({}, () => 'pw'), /CODES_USERNAME/);
});

test('reads the password from the Keychain for that username', () => {
  const asked = [];
  const cfg = readConfig({ CODES_USERNAME: 'chief' }, (service, account) => { asked.push([service, account]); return 'pw'; });
  assert.deepEqual(asked, [['ramsey-codes-mcp', 'chief']]);
  assert.equal(cfg.password, 'pw');
  assert.equal(cfg.host, 'codes03.firecodes.app');
  assert.equal(cfg.database, 'Ramsey Rescue');
});

test('says how to add a missing Keychain item', () => {
  assert.throws(() => readConfig({ CODES_USERNAME: 'chief' }, () => null), /security add-generic-password -s ramsey-codes-mcp -a "chief" -w/);
});

test('CODES_PASSWORD wins over the Keychain', () => {
  let called = false;
  const cfg = readConfig({ CODES_USERNAME: 'chief', CODES_PASSWORD: 'envpw' }, () => { called = true; return 'pw'; });
  assert.equal(cfg.password, 'envpw');
  assert.equal(called, false);
});

test('CODES_HOST must be a bare host name', () => {
  for (const bad of ['https://codes03.firecodes.app', 'evil.example@codes03.firecodes.app', 'codes03.firecodes.app/x']) {
    assert.throws(() => readConfig({ CODES_USERNAME: 'c', CODES_PASSWORD: 'p', CODES_HOST: bad }), /host name/);
  }
  assert.equal(readConfig({ CODES_USERNAME: 'c', CODES_PASSWORD: 'p', CODES_HOST: 'codes03.firecodes.app' }).host, 'codes03.firecodes.app');
});

test('a missing Keychain item is "no password"; other Keychain failures say so', () => {
  const failing = (status, code) => () => { const e = new Error('x'); e.status = status; e.code = code; throw e; };
  assert.equal(readKeychainPassword('svc', 'chief', failing(44)), null);
  assert.throws(() => readKeychainPassword('svc', 'chief', failing(51)), /Keychain refused \(exit 51\)/);
  assert.throws(() => readKeychainPassword('svc', 'chief', failing(undefined, 'ENOENT')), /needs macOS/);
  assert.equal(readKeychainPassword('svc', 'chief', () => 'pw\n'), 'pw');
});
