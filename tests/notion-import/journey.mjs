import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateNormalizedArchive} from '../../src/platform/storage/archive-validation.mjs';
import {zipFixture} from '../slack-import/fixture.mjs';
import {attachImportDoor} from '../slack-import/sqlite-service.mjs';
import {teamFixture} from '../team-sql-support.mjs';

const fixture = new URL('./fixtures/notion-export.zip', import.meta.url);

export async function notionJourney() {
  const [{context}, {read}, {write}, {download}, archive] = await Promise.all([
    import('../../src/platform/storage/context.ts'),
    import('../../src/platform/storage/read.ts'),
    import('../../src/platform/storage/commands.ts'),
    import('../../src/platform/storage/files.ts'),
    readFile(fixture),
  ]);
  const raw = await teamFixture();
  try {
    const requests = [];
    const {c, door, bucket} = await attachImportDoor(raw, undefined, {
      source: 'notion', onRequest: url => requests.push(new URL(url).pathname),
    });
    const memberResponse = await raw.accept(await raw.invite('notion-member@example.test'));
    const member = {cookie: memberResponse.headers.get('set-cookie').split(';')[0]};
    const session = cookie => context(c.env, raw.request('/api/conversations', null, cookie).headers);
    const ownerContext = await session(raw.ownerCookie);
    const memberContext = await session(member.cookie);
    const nativeCounts = () => Object.fromEntries([
      'nook_conversations', 'nook_messages', 'nook_attachments', 'nook_outcomes', 'nook_import_records',
    ].map(table => [table, raw.db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count]));
    const before = nativeCounts();

    await assert.rejects(door.inspect(zipFixture([['example.md', '# Not a Notion export']])), /NOTION_INVALID/);
    const inspection = await door.inspect(archive);
    assert.deepEqual(inspection.actors, []);
    assert.doesNotMatch(JSON.stringify(inspection), /shipping labels were printed|west loading gate/);
    const review = {namespace: 'notion-import-fixture', actors: {}, acceptedOmissions: []};
    const preview = await door.plan(inspection, review);
    assert.equal(preview.needsOmissionReview, true);
    assert.deepEqual(requests, [], 'local inspection and omission review send no requests');
    const approved = {...review, acceptedOmissions: [preview.omissionDigest]};
    const plan = await door.plan(inspection, approved);
    assert.ok(plan.omissions.some(omission => omission.kind === 'Navigation' && omission.key === 'index.html'));
    assert.deepEqual(plan.channels.map(({name, members}) => ({name, members})), [
      {name: 'Notion history', members: [raw.owner.operatorId]},
    ]);
    assert.equal(plan.counts.messages, 4);
    assert.equal(plan.counts.files, 1);
    await door.history({actor: member, status: 403});
    await door.request('apply', {planId: plan.planId}, {status: 409});
    await door.apply({...plan, fingerprint: '0'.repeat(64)}, {status: 409});
    assert.deepEqual(nativeCounts(), before, 'review and unapproved apply leave native storage untouched');
    assert.deepEqual((await bucket.list()).objects, []);
    const chunks = raw.db.prepare('SELECT base64 FROM ik_door_chunks WHERE upload_id=? ORDER BY ordinal').all(plan.uploadId);
    const transferred = Buffer.concat(chunks.map(chunk => Buffer.from(chunk.base64, 'base64'))).toString('utf8');
    assert.equal(JSON.parse(transferred).sourceType, 'notion');
    assert.equal(transferred.includes(archive.toString('base64')), false);
    assert.doesNotMatch(transferred, /Notion index navigation only/);

    await door.finish(plan);
    const status = await door.status(plan);
    assert.equal(status.job.state, 'completed');
    assert.equal((await door.request('reconcile', {planId: plan.planId})).ok, true);
    await validateNormalizedArchive({read: async table => raw.db.prepare(`SELECT * FROM ${table}`).all()});
    assert.equal(status.destinations.length, 1);
    const room = (await read(ownerContext, 'conversations')).find(({id}) => id === status.destinations[0].id);
    assert.equal(room.name, 'Notion history');
    assert.equal(room.kind, 'private');
    assert.equal(room.unread, 0);
    assert.equal((await read(memberContext, 'conversations')).some(({id}) => id === room.id), false);
    await assert.rejects(read(memberContext, 'messages', room.id), {status: 403});

    const messages = await read(ownerContext, 'messages', room.id);
    assert.equal(messages.length, plan.counts.messages);
    for (const message of messages) {
      assert.equal(message.immutable, true);
      assert.equal(message.parent, null);
      assert.equal(message.author, null);
      assert.equal(message.provenance.association, null);
      assert.match(message.authorName, /^Notion\b/i);
    }
    const handbook = messages.find(message => message.body.includes('A short history of the June handoff.'));
    assert.match(handbook?.body ?? '', /Working Handbook/);
    const checklist = messages.find(message => message.body.includes('The shipping labels were printed in advance.'));
    assert.match(checklist?.body ?? '', /Release Checklist/);
    assert.match(checklist.body, /Review the outgoing packet/);
    const [attachment] = checklist.attachments;
    assert.equal(attachment.name, 'handoff note.txt');
    const file = await download(ownerContext, attachment.id);
    assert.equal(await new Response(file.body).text(), 'Use the west loading gate for the handoff.\n');
    await assert.rejects(download(memberContext, attachment.id), {status: 404});
    assert.equal((await read(memberContext, 'search', '', {q: 'shipping labels'})).items.length, 0);

    const pilot = messages.findIndex(message => message.body.includes('Pilot, phase "two"'));
    const aftercare = messages.findIndex(message => message.body.includes('Aftercare'));
    assert.ok(pilot >= 0 && pilot < aftercare, 'CSV history preserves row order');
    assert.match(messages[pilot].body, /Name: Pilot, phase "two"/);
    assert.match(messages[pilot].body, /Status: Done/);
    assert.match(messages[pilot].body, /Assignee: Morgan/);
    assert.match(messages[pilot].body, /Scope: Line one\r?\nLine two/);
    assert.deepEqual(await read(ownerContext, 'outcomes', room.id), []);
    assert.deepEqual((await read(ownerContext, 'attention')).items, []);
    assert.deepEqual((await read(ownerContext, 'preferences', room.id)).threads, []);
    await door.finish(plan);
    assert.deepEqual((await read(ownerContext, 'messages', room.id)).map(({id}) => id), messages.map(({id}) => id));

    assert.equal((await door.undo(plan)).job.state, 'undone');
    assert.equal((await read(ownerContext, 'conversations')).some(({id}) => id === room.id), false);
    await assert.rejects(download(ownerContext, attachment.id), {status: 404});

    const second = await door.plan(inspection, {...approved, namespace: 'notion-import-fixture-conflict'});
    const [{id: changedRoom}] = (await door.finish(second)).destinations;
    const native = await write(ownerContext, 'messages', changedRoom, {
      body: 'A new conversation after the Notion import', intent: crypto.randomUUID(),
    });
    const conflict = await door.request('undo', {planId: second.planId}, {status: 409});
    assert.match(conflict.error, /native_edit_conflict/);
    const retained = await read(ownerContext, 'messages', changedRoom);
    assert.equal(retained.length, messages.length + 1);
    assert.ok(retained.some(({id}) => id === native.id));
  } finally {
    raw.close();
  }
}
