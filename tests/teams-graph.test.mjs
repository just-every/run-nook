import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inspectTeamsExport,prepareTeamsCapture} from '../src/imports/teams.mjs';
import {effectInputs} from '../src/imports/ids.mjs';
import {messageAuthorLabel} from '../src/imports/slack-records.mjs';

const fixture = readFileSync(new URL('./teams-import/fixtures/northwind-instrument-works.json',import.meta.url));
const fresh = () => JSON.parse(fixture);
const capture = (doc, destinationId = p => p.id) => {
  const source = inspectTeamsExport(Buffer.from(JSON.stringify(doc)));
  return prepareTeamsCapture(source,source.people.map(p => ({sourceId:p.id,id:destinationId(p)})));
};
const channelPages = doc => doc.pages.filter(p => p.url.includes('/channels/getAllMessages'));
const chatPages = (doc, kind) => doc.pages.filter(p => decodeURIComponent(p.url).includes(kind));
const direct = '/chats/19:26f';
const channelRows = doc => channelPages(doc).flatMap(p => p.response.value);
const root = doc => channelRows(doc).find(r => r.subject === 'Calibration hand-off');
const withheld = (c,id) => !c.messages.some(m => m.sourceRecord.teams.id === id)
  && c.omissions.some(o => o.kind === 'message' && o.key.includes(id));

test('Graph follows the keyed OData next link Microsoft returns for channel exports', () => {
  const doc = fresh();
  const page = channelPages(doc)[0];
  const next = doc.pages.find(p => p.url === page.response['@odata.nextLink']);
  next.url = next.url.replace(/teams\/([^/]+)\/channels\/getAllMessages/, "teams('$1')/channels/getallMessages");
  page.response['@odata.nextLink'] = next.url;
  assert.deepEqual(capture(doc).reconciliation,capture(fresh()).reconciliation);
});

test('an incomplete or filtered roster cannot be certified as an exact audience', () => {
  for (const mode of ['count','filter','orphan continuation']) {
    const doc = fresh(), page = chatPages(doc,direct).find(p => p.url.endsWith('/members'));
    if (mode === 'count') page.response['@odata.count'] = page.response.value.length+1;
    else page.url += mode === 'filter' ? '?%24filter=roles/any(r:r%20eq%20%27owner%27)' : '?%24skiptoken=second';
    assert.throws(() => capture(doc), /roster|membership|collection|page|count/i,mode);
  }
});

test('channel management follows the source owner even when another local ID sorts first', () => {
  const doc = fresh();
  const owner = doc.pages.find(p => /\/teams\/[^/]+\/members$/.test(p.url)).response.value.find(m => m.roles.includes('owner'));
  const review = capture(doc,p => p.id === owner.userId ? 'zz-source-owner' : p.id);
  const room = effectInputs(review,'destination-owner','upload','review').effects.find(e => e.kind === 'channel' && e.value.name === 'Launch');
  assert.equal(room.value.owner,'zz-source-owner');
  owner.roles = [];
  assert.ok(!capture(doc).channels.some(c => c.name === 'Launch'));
});

test('an unverified or guest membership does not qualify a directory member for workspace admission', () => {
  for (const field of ['roles','type']) {
    const doc = fresh();
    const rows = doc.pages.filter(p => p.url.includes('/members')).flatMap(p => p.response.value);
    const id = rows[4].userId;
    for (const r of rows.filter(r => r.userId === id)) {
      if (field === 'roles') r.roles = ['guest'];
      else r['@odata.type'] = '#microsoft.graph.conversationMember';
    }
    assert.ok(!inspectTeamsExport(Buffer.from(JSON.stringify(doc))).people.some(p => p.id === id));
  }
});

test('one-to-one chat members see only history shared with both of them', () => {
  const doc = fresh(), pages = chatPages(doc,direct);
  const rows = pages.find(p => p.url.endsWith('/messages')).response.value;
  const member = pages.find(p => p.url.endsWith('/members')).response.value[1];
  member.visibleHistoryStartDateTime = rows[1].createdDateTime;
  const c = capture(doc);
  assert.ok(withheld(c,rows[0].id));
  assert.ok(c.messages.some(m => m.sourceRecord.teams.id === rows[1].id));
});

test('messages affected by a source DLP restriction and their replies stay out of published history', () => {
  const doc = fresh(), message = root(doc);
  for (const row of channelRows(doc).filter(r => r.id === message.id)) row.policyViolation = {dlpAction:'blockAccess'};
  const c = capture(doc);
  assert.ok(withheld(c,message.id));
  assert.ok(!c.messages.some(m => m.sourceRecord.teams.replyToId === message.id));
});

test('one reply ID can occur under two different channel roots', () => {
  const doc = fresh(), rows = channelRows(doc), first = root(doc);
  const reply = rows.find(m => m.replyToId === first.id);
  const second = rows.find(m => m.channelIdentity.channelId === first.channelIdentity.channelId && !m.replyToId && m.id !== first.id && !m.deletedDateTime);
  channelPages(doc)[0].response.value.push({...reply,replyToId:second.id});
  const c = capture(doc), replies = c.messages.filter(m => m.sourceRecord.teams.id === reply.id);
  assert.equal(new Set(replies.map(m => m.key)).size,2);
  assert.deepEqual(new Set(replies.map(m => c.messages.find(parent => parent.key === m.threadRoot).sourceRecord.teams.id)),new Set([first.id,second.id]));
});

test('historical authors and dropped HTML details reconcile with the source message', () => {
  const doc = fresh(), first = root(doc);
  for (const row of channelRows(doc).filter(r => r.id === first.id)) row.from.user.displayName = 'Name when posted';
  const row = capture(doc), message = row.messages.find(m => m.sourceRecord.teams.id === first.id);
  const actor = row.actors.find(a => a.sourceId === message.sourceActor);
  assert.equal(messageAuthorLabel(actor.sourceRecord,message.sourceRecord),'Name when posted');
});

test('deleted HTML and styled spans report omitted links and formatting', () => {
  const doc = fresh(), rows = channelRows(doc);
  const deleted = rows.find(m => m.deletedDateTime);
  deleted.body = {contentType:'html',content:'<p><b>Redacted</b> <a href="https://example.test/form">Form</a></p>'};
  rows.find(m => m.replyToId === root(doc).id).body = {contentType:'html',content:'<span style="color:red">Urgent</span>'};
  const before = capture(fresh()), after = capture(doc);
  assert.equal(after.reconciliation.counts.link.omitted,before.reconciliation.counts.link.omitted+1);
  assert.equal(after.reconciliation.counts.messageFormatting.omitted,before.reconciliation.counts.messageFormatting.omitted+2);
  assert.ok(!JSON.stringify(after).includes('Redacted'));
});

test('user-specific read positions in overlapping chat listings do not change chat identity', () => {
  const doc = fresh(), chatId = chatPages(doc,direct).find(p => p.url.endsWith('/messages')).response.value[0].chatId;
  const listings = doc.pages.filter(p => p.url.includes('/users/') && p.url.includes('/chats')).flatMap(p => p.response.value).filter(r => r.id === chatId);
  listings.forEach((r,i) => {r.viewpoint = {isHidden:false,lastMessageReadDateTime:new Date(1700000000000+i*1000).toISOString()};});
  assert.deepEqual(capture(doc).reconciliation,capture(fresh()).reconciliation);
});

test('per-user Teams Export API responses reconcile chat messages, overlaps, and saved channel copies', () => {
  const doc = fresh(), pages = chatPages(doc,direct);
  const page = pages.find(p => p.url.endsWith('/messages')), members = pages.find(p => p.url.endsWith('/members')).response.value;
  const original = capture(doc);
  doc.pages = doc.pages.filter(p => p !== page);
  for (const [index,m] of members.entries()) {
    const value = index ? [page.response.value[0],root(doc)] : page.response.value;
    doc.pages.push({url:'https://graph.microsoft.com/v1.0/users/'+m.userId+'/chats/getAllMessages',response:{value}});
  }
  const c = capture(doc);
  assert.equal(c.messages.length,original.messages.length);
  assert.equal(c.reconciliation.counts.message.in,original.reconciliation.counts.message.in+2);
  assert.equal(c.reconciliation.counts.message.omitted,original.reconciliation.counts.message.omitted+2);
});

test('expanded Graph child collections cannot disappear from a successful receipt', () => {
  const doc = fresh();
  for (const message of channelRows(doc).filter(r => r.id === root(doc).id)) {
    message.hostedContents = [{id:'inline-image',contentType:'image/png'}];
  }
  assert.throws(() => capture(doc), /expand|hosted|collection/i);
});

test('unprojected chat tenant IDs can be verified from the matching Microsoft Teams chat link', () => {
  const doc = fresh();
  const listings = doc.pages.filter(p => p.url.includes('/users/') && p.url.includes('/chats')).flatMap(p => p.response.value);
  for (const r of listings) {
    r.webUrl = 'https://teams.microsoft.com/l/chat/'+encodeURIComponent(r.id)+'/0?tenantId='+r.tenantId;
    delete r.tenantId;
  }
  assert.deepEqual(capture(doc).reconciliation,capture(fresh()).reconciliation);
  for (const r of listings) r.webUrl = r.webUrl.replace('teams.microsoft.com','example.test');
  assert.equal(capture(doc).reconciliation.counts.chat.carried,0);
});

test('the receipt identifies source channel owners that the single Nook manager cannot represent', () => {
  const doc = fresh();
  const roster = doc.pages.find(p => /\/teams\/[^/]+\/members$/.test(p.url)).response.value;
  roster[1].roles = ['owner'];
  const c = capture(doc);
  assert.equal(c.channels.length,7);
  assert.ok(c.omissions.some(o => o.kind === 'channelOwner' && o.key.includes(roster[1].userId)));
});

test('supplied importance and modification time survive as inert message metadata', () => {
  const doc = fresh();
  for (const m of channelRows(doc).filter(r => r.id === root(doc).id)) m.importance = 'high';
  const {teams} = capture(doc).messages.find(m => m.sourceRecord.teams.id === root(doc).id).sourceRecord;
  assert.equal(teams.importance,'high');
  assert.equal(teams.lastModifiedDateTime,root(doc).lastModifiedDateTime);
});

test('duplicate channel listings account for their supplied descriptions', () => {
  const doc = fresh();
  const channels = doc.pages.find(p => p.url.endsWith('/channels')).response.value;
  channels.push(channels[0]);
  const before = capture(fresh()).reconciliation.counts, after = capture(doc).reconciliation.counts;
  assert.equal(after.channel.omitted,before.channel.omitted+1);
  assert.equal(after.channelDescription.omitted,before.channelDescription.omitted+1);
});

test('Graph export page counts can describe the current page while a continuation supplies more messages', () => {
  const doc = fresh(), pages = channelPages(doc);
  for (const p of pages) p.response['@odata.count'] = p.response.value.length;
  assert.deepEqual(capture(doc).reconciliation,capture(fresh()).reconciliation);
});

test('message projections cannot remove deletion or policy fields from the admission decision', () => {
  const doc = fresh(), page = chatPages(doc,direct).find(p => p.url.endsWith('/messages'));
  page.url += '?%24select=id,from,chatId,body,createdDateTime,messageType';
  assert.throws(() => capture(doc),/projection|select/i);
});

test('historical deletion flags belong to their import source', async () => {
  const {build} = await import('esbuild');
  const {outputFiles} = await build({entryPoints:['src/imports/projection.ts'],bundle:true,platform:'node',format:'esm',write:false});
  const {historicalMessage} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
  const record = {text:'A live message',teams:{deletedDateTime:'2025-01-01T00:00:00Z'}};
  const row = {job:'slack-history',source_record:JSON.stringify(record),actor_record:'{}',body:record.text,source_timestamp:'1700000000.000000'};
  assert.equal((await historicalMessage({},row)).deleted,0);
});

test('Teams settings writes apply only to Teams channel jobs', async () => {
  const {build} = await import('esbuild');
  const {outputFiles} = await build({entryPoints:['src/imports/target-write.ts'],bundle:true,platform:'node',format:'esm',write:false});
  const {writeTarget} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
  const c = capture(fresh()), v = effectInputs(c,'owner','upload','review').effects.find(e => e.kind === 'channel').value;
  const write = value => writeTarget({targetKind:'channel',destination:'owner',revision:1,targetId:value.id,value})
    .map(q => q.sql).filter(s => s.includes('INSERT INTO nook_channel_settings'));
  assert.equal(write(v).length,1);
  assert.equal(write({...v,job:'slack-history'}).length,0);
});

test('inline Teams cards receive a different omission from an unavailable file', () => {
  const doc = fresh(), first = root(doc);
  for (const row of channelRows(doc).filter(r => r.id === first.id)) {
    row.attachments.push({id:'card',contentType:'application/vnd.microsoft.card.adaptive',content:'{"type":"AdaptiveCard"}'});
  }
  const c = capture(doc);
  assert.ok(c.omissions.some(o => o.kind === 'attachment' && o.key.includes('card') && o.reason === 'inline-attachment-content-not-representable'));
});

test('guarded undo checks settings only in the conversation being reversed', async () => {
  const {teamFixture} = await import('./team-sql-support.mjs');
  const {retainedChannelHistory} = await import('../src/imports/channel-guard.ts');
  const fixture = await teamFixture();
  try {
    fixture.db.prepare("INSERT INTO nook_channel_settings(conversation,manager,topic) VALUES('launch',?,'Native work')").run(fixture.owner.operatorId);
    const read = fixture.db.prepare('SELECT ('+retainedChannelHistory('cv.id')+') AS retained FROM nook_conversations cv WHERE cv.id=?');
    assert.equal(read.get('review').retained,0);
    assert.equal(read.get('launch').retained,1);
  } finally {fixture.close();}
});
