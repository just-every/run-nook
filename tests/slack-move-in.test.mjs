import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureSlackArchive, inspectSlackArchive } from '../src/imports/slack.mjs';
import { moveInFixture } from './slack-import/move-in-fixture.mjs';

function preview(fixture) {
    const inspected = inspectSlackArchive(fixture.bytes);
    const users = [{id:'owner',active:true}];
    const review = {namespace:'aurora-loom',channels:[{sourceId:fixture.id.general,name:'general',members:['owner']}],
        actors:Object.fromEntries(inspected.users.map(user=>[user.id,null])),acceptedOmissions:[],
        importWithoutMissingFiles:true,reconcileExportArtifacts:true};
    return captureSlackArchive(inspected,review,'owner',users);
}

test('original Slack ZIP accounts for exact duplicates, deleted content and both absent file payloads', () => {
    const fixture = moveInFixture(), capture = preview(fixture);
    assert.equal(capture.blocked,false);
    assert.equal(capture.counts.messages,240);
    assert.equal(capture.missingFileInventory.length,2);
    assert.deepEqual(capture.omissions.filter(row=>row.kind==='message').map(row=>row.reason).sort(),
        ['deleted-in-slack','identical-source-row','slack-deletion-event']);
    assert.ok(capture.messages.every(row=>!row.body.includes('never present deleted content')));
    assert.equal(capture.messages.find(row=>row.sourceTimestamp===fixture.general[61].ts).body,fixture.general[61].text);
});

test('conflicting Slack rows cannot be approved as identical duplicates', () => {
    const fixture = moveInFixture({conflictingDuplicate:true}), capture = preview(fixture);
    assert.equal(capture.blocked,true);
    assert.ok(capture.blockers.some(row=>row.key.endsWith(fixture.general[5].ts)
        && row.reason==='conflicting-duplicate-source-message'));
});
