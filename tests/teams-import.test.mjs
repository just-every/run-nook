import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectTeamsExport,prepareTeamsCapture} from '../src/imports/teams.mjs';

const bytes = readFileSync(new URL('./teams-import/fixtures/northwind-instrument-works.json',import.meta.url));

test('Teams Graph pages are reconciled without broadening audiences', () => {
  const source = inspectTeamsExport(bytes);
  const capture = prepareTeamsCapture(source,source.people.map(p => ({id:p.id,sourceId:p.id})));
  const {counts,omissions} = capture.reconciliation;
  assert.deepEqual(counts.user,{in:126,carried:120,omitted:6});
  assert.deepEqual(counts.channel,{in:7,carried:5,omitted:2});
  assert.deepEqual(counts.chat,{in:7,carried:2,omitted:5});
  assert.deepEqual(counts.membership,{in:287,carried:280,omitted:7});
  assert.deepEqual(counts.message,{in:139,carried:132,omitted:7});
  assert.deepEqual(counts.attachment,{in:2,carried:0,omitted:2});
  assert.deepEqual(counts.link,{in:4,carried:1,omitted:3});
  for (const [kind,count] of Object.entries(counts)) {
    assert.equal(count.in,count.carried+count.omitted,kind);
    assert.equal(count.omitted,omissions.filter(item => item.kind===kind).length,kind);
  }
  for (const reason of ['thread-root-unavailable','system-or-targeted-message','shared-or-unknown-channel-audience','before-common-chat-history-start','graph-attachment-bytes-not-supplied','duplicate-graph-record']) {
    assert.ok(omissions.some(item=>item.reason===reason),reason);
  }
  assert.doesNotMatch(JSON.stringify(capture),/DELETED TEAMS BODY|withheld (?:orphan|shared|disabled|targeted|before|meeting)/);
  assert.equal(capture.messages.filter(m=>m.sourceTimestamp==='1730616000.000000').length,2,'distinct Graph ids at the same time');
});

test('Teams rejects missing pages, ambiguous JSON and conflicting duplicate records', () => {
  const original = JSON.parse(bytes);
  const document = structuredClone(original);
  const next = document.pages[0].response['@odata.nextLink'];
  assert.ok(next);
  document.pages = document.pages.filter(p=>p.url!==next);
  assert.throws(()=>inspectTeamsExport(Buffer.from(JSON.stringify(document))),/continuation/);
  assert.throws(()=>inspectTeamsExport(Buffer.from('{"tenantId":"first","tenantId":"second"}')),/ambiguous JSON/);
  const source = structuredClone(original);
  source.pages[0].response.value.push({...source.pages[0].response.value[0], mail:'conflict@example.com'});
  assert.throws(()=>inspectTeamsExport(Buffer.from(JSON.stringify(source))),/conflicting Graph records/);
});
