'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { registerTools, INSTRUCTIONS } = require('../src/tools');
const { createCodesData } = require('../src/data');
const { createFakeClient } = require('./fakeCodes');

async function connect(data) {
  const server = new McpServer({ name: 't', version: '0' }, { instructions: INSTRUCTIONS });
  registerTools(server, data, { status: async () => ({ readOnly: true }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

test('every tool is read only', async () => {
  const client = await connect(createCodesData(createFakeClient({})));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'codes_status', 'duty_crew_hours', 'expiring_certs', 'find_records', 'get_event', 'get_member', 'layout_fields',
    'list_events', 'list_members', 'member_attendance', 'scba_status', 'stipend_for_member', 'truck_issues', 'truck_status'
  ]);
  for (const t of tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
});

test('a user error comes back as a tool error, not a crash', async () => {
  const client = await connect(createCodesData(createFakeClient({ Events_API: [{ kp: 1, Date: '12/01/2026', 'Incident Type': 'Drill' }] })));
  const bad = await client.callTool({ name: 'list_events', arguments: { start: '2026-12-31', end: '2026-12-01' } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /before the start date/);
  const good = await client.callTool({ name: 'list_events', arguments: { start: '2026-12-01', end: '2026-12-31' } });
  assert.equal(JSON.parse(good.content[0].text).returned, 1);
  const refused = await client.callTool({ name: 'find_records', arguments: { layout: 'Personnel_API', query: [{ ID: '*' }] } });
  assert.equal(refused.isError, true);
});
