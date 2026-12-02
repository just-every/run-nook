import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureSlackArchive, inspectSlackArchive } from '../src/imports/slack.mjs';
import { moveInFixture } from './slack-import/move-in-fixture.mjs';

import { moveSlack } from '../scripts/slack-move-in.mjs';
import { zipFixture } from './slack-import/fixture.mjs';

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

const workspace = 'T02810001';
const sourceOwner = {id:'U0', team_id:workspace, is_primary_owner:true, profile:{email:'owner@example.test'}};

async function agentPreview(extraPeople, channels, moreEntries = []) {
    const bytes = zipFixture([['users.json',[sourceOwner,...extraPeople]], ['channels.json',channels], ...moreEntries]);
    const offered = [];
    const receipt = await moveSlack({bytes, namespace:workspace, request:async (path, body) => {
        if (path === '/api/me') return {id:'owner', role:'owner', email:sourceOwner.profile.email};
        assert.equal(path, '/api/operator/import/slack-people');
        assert.equal(body.approval, undefined);
        offered.push(...body.people.map(p => p.sourceId));
        return {fingerprint:'roster', rows: body.people.map(p => ({...p, id:p.sourceId === 'U0' ? 'owner' : p.sourceId}))};
    }});
    return {receipt, offered};
}

test('the roster sent for admission contains only active local Slack people with supported access', async () => {
    const flags = [{is_stranger:true}, {team_id:'TOTHER'}, {is_invited_user:true},
        {is_restricted:true, profile:{guest_expiration_ts:'1893456000'}}, {is_restricted:'unknown'}];
    const people = flags.map((fields,i) => ({id:'U'+(i+1), team_id:workspace, ...fields,
        profile:{...fields.profile, email:'person'+i+'@example.test'}}));
    const {receipt, offered} = await agentPreview(people,[{id:'C1',name:'general',members:['U0',...people.map(p=>p.id)]}]);
    assert.deepEqual(offered,['U0']);
    assert.deepEqual(receipt.counts.people,{in:6, carried:1, reportedNotCarried:5});
    assert.equal(receipt.counts.memberships.carried,1);
    assert.deepEqual(receipt.omissions.filter(o=>o.kind==='people').map(o=>o.id),people.map(p=>p.id));
});

test('every channel over the reviewed selection limit gets an itemized omission', async () => {
    const channels = Array.from({length:51},(_,i)=>({id:'C'+i,name:'room-'+i,members:['U0']}));
    const {receipt} = await agentPreview([],channels);
    assert.equal(receipt.state,'preview');
    assert.deepEqual(receipt.counts.channels,{in:51,carried:50,reportedNotCarried:1});
    const [missing] = receipt.omissions.filter(o=>o.kind==='channels');
    assert.ok(channels.some(c=>c.id===missing.id));
    assert.equal(receipt.counts.memberships.reportedNotCarried,1);
});

test('a conflicting duplicate is never counted as carried in a blocked preview', async () => {
    const row = {type:'message',user:'U0',ts:'1700000000.000001',text:'First version'};
    const {receipt} = await agentPreview([],[{id:'C1',name:'general',members:['U0']}],
        [['general/2023-11-14.json',[row,{...row,text:'Other version'}]]]);
    assert.equal(receipt.state,'blocked');
    assert.deepEqual(receipt.plannedCounts.messageRows,{in:2,carried:1,reportedNotCarried:1});
    assert.equal(receipt.omissions.filter(o=>o.kind==='messageRows').length,1);
});

test('a different archived conversation leaves an open notification destination writable', async () => {
    await import('./import-door-support.mjs');
    const {channelWritable} = await import('../src/team/channel-policy.ts');
    const {teamFixture} = await import('./team-sql-support.mjs');
    const fixture = await teamFixture();
    try {
        fixture.db.prepare('INSERT INTO nook_channel_settings(conversation,manager,archived) VALUES(?,?,1)')
            .run('review',fixture.owner.operatorId);
        const rooms = fixture.db.prepare(`SELECT id FROM nook_conversations WHERE ${channelWritable('id')}`).all();
        assert.deepEqual(rooms.map(r=>r.id),['launch']);
    } finally { fixture.close(); }
});

test('existing legacy history and a different unfinished snapshot stop the move before roster writes', async () => {
    const bytes = zipFixture([['users.json',[sourceOwner]], ['channels.json',[{id:'C1',name:'general',members:['U0']}]]]);
    const archiveDigest = inspectSlackArchive(bytes).archive.archiveDigest;
    for (const job of [
        {legacy:true, state:'completed', summary:{archiveDigest}},
        {namespace:'slack:'+workspace, state:'applying', summary:{captureDigest:'another-snapshot'}},
    ]) {
        let admissionWrites = 0;
        const request = async (path, body) => {
            if (path === '/api/me') return {id:'owner',role:'owner'};
            if (path.endsWith('/slack-people')) {
                if (body.approval) admissionWrites++;
                return {fingerprint:'roster',rows:[{sourceId:'U0',id:'owner',mode:'member'}]};
            }
            if (path.includes('/history?')) return {jobs:[job]};
            throw Error('Reached upload');
        };
        const preview = await moveSlack({bytes,namespace:workspace,request});
        await assert.rejects(moveSlack({bytes,namespace:workspace,request,approve:preview.fingerprint}));
        assert.equal(admissionWrites,0);
    }
});

test('public channel catch-up preserves the admitted audience and the imported archive flag', async () => {
    const {nativeId} = await import('../src/imports/ids.mjs');
    const source = {id:'C1',name:'general',is_archived:true};
    const inspected = inspectSlackArchive(zipFixture([['users.json',[sourceOwner]],['channels.json',[source]]]));
    const baseline = {namespace:workspace,conversations:[{sourceId:source.id,conversation:nativeId(workspace,'channel',source.id),
        maxSequence:0,watermark:null,messages:[],nookMoveInArchived:true}]};
    for (const size of [1,56]) {
        const users = Array.from({length:size},(_,i)=>({id:'member'+i,active:true}));
        const review = {namespace:workspace,channels:[{sourceId:source.id,name:source.name,members:users.map(u=>u.id)}],
            actors:{U0:users[0].id},acceptedOmissions:[],delta:{baseline,overlapDays:7}};
        const capture = captureSlackArchive(inspected,review,users[0].id,users);
        assert.equal(capture.channels[0].sourceRecord.nookMoveInArchived,true);
        assert.equal(capture.channels[0].members.length,size);
    }
});

test('member history and readable exports expose only shared Slack metadata for the current room', async () => {
    await import('./import-door-support.mjs');
    const {historicalMessage} = await import('../src/imports/projection.ts');
    const {datasets} = await import('../src/exit/catalog.ts');
    const file = {id:'F1',name:'notes.txt',is_starred:true,ims:['D2'],channels:['C1','C2'],
        shares:{public:{C1:[{ts:'1.000001'}]},private:{D2:[{reply_users:['U2']}]}}};
    const raw = {type:'message',user:'U1',text:'notes',ts:'1.000001',is_starred:true,pinned_to:['C1','D2'],files:[file]};
    const row = {job:'slack-pass',key:'T1:C1:1.000001',body:'notes',source_timestamp:raw.ts,
        source_record:JSON.stringify(raw),actor_record:'{"id":"U1","name":"Reader"}'};
    const shared = {type:'message',user:'U1',text:'notes',ts:raw.ts,pinned_to:['C1'],
        files:[{id:'F1',name:'notes.txt',ims:[],channels:['C1'],shares:{public:{C1:[{ts:'1.000001'}]}}}]};
    const message = await historicalMessage({},row);
    const exported = datasets.find(d=>d.name==='imported_messages').project(row);
    assert.deepEqual([message.provenance.sourceRecord,exported.sourceRecord],[shared,shared]);
    assert.deepEqual(JSON.parse(row.source_record),raw);
});

test('an oversized roster produces a read-only itemized blocked receipt', async () => {
    const extra = Array.from({length:1000},(_,i)=>({id:'W'+i, team_id:workspace, profile:{email:'user'+i+'@example.test'}}));
    const {receipt,offered} = await agentPreview(extra,[{id:'C1',name:'general',members:['U0']}]);
    assert.equal(offered.length,0);
    assert.equal(receipt.state,'blocked');
    assert.deepEqual(receipt.plannedCounts.people,{in:1001,carried:0,reportedNotCarried:1001});
    assert.equal(new Set(receipt.omissions.filter(o=>o.kind==='people').map(o=>o.id)).size,1001);
});

test('a resumed admission preserves a changed local profile and reports the differences', async () => {
    const {slackServiceFixture} = await import('./slack-import/sqlite-service.mjs');
    const fixture = await slackServiceFixture();
    try {
        const {email} = fixture.owner.operator;
        const users = [{...sourceOwner,profile:{email}}, {id:'U1',team_id:workspace,real_name:'Original',tz:'Asia/Tokyo',profile:{email:'member@example.test'}}];
        const bytes = zipFixture([['users.json',users],['channels.json',[{id:'C1',name:'general',members:['U0','U1']}]]]);
        let roster;
        const request = async (path, body) => {
            if (path === '/api/me') return {id:fixture.owner.operatorId,role:'owner'};
            roster = body.people;
            return fixture.door.request('slack-people',body,{namespace:workspace});
        };
        const first = await moveSlack({bytes,namespace:workspace,request});
        assert.equal(first.counts.personTimeZones.carried,1);
        const plan = await fixture.door.request('slack-people',{people:roster},{namespace:workspace});
        const applied = await fixture.door.request('slack-people',{people:roster,approval:plan.fingerprint},{namespace:workspace});
        const id = applied.rows.find(row=>row.sourceId==='U1').id;
        fixture.db.prepare('UPDATE nook_profiles SET zone=? WHERE user=?').run('Europe/Paris',id);
        fixture.db.prepare('UPDATE oa_operators SET display_name=? WHERE id=?').run('Local name',id);
        const preview = await moveSlack({bytes,namespace:workspace,request});
        assert.equal(preview.counts.people.carried,2);
        assert.deepEqual(preview.counts.personTimeZones,{in:1,carried:0,reportedNotCarried:1});
        assert.ok(preview.changes.some(row=>row.id==='U1' && row.reason==='existing-display-name-preserved'));
        assert.notEqual(preview.fingerprint,first.fingerprint);
        assert.equal(fixture.db.prepare('SELECT zone FROM nook_profiles WHERE user=?').get(id).zone,'Europe/Paris');
    } finally { fixture.close(); }
});

test('two first imports of the same namespace admit only the people from the published ZIP', async () => {
  const {slackServiceFixture} = await import('./slack-import/sqlite-service.mjs');
  const f = await slackServiceFixture();
  const namespace = 'T1';
  const secondReady = Promise.withResolvers(), firstDone = Promise.withResolvers();
  try {
    const options = suffix => ({
      namespace,
      bytes:zipFixture([
        ['users.json',[
          {id:'U0',team_id:namespace,profile:{email:f.owner.operator.email}},
          {id:'U'+suffix,team_id:namespace,profile:{email:'person'+suffix+'@example.test'}},
        ]],
        ['channels.json',[{id:'C1',name:'general',members:['U0','U'+suffix]}]],
        ['general/2025-02-01.json',[{type:'message',ts:'1700000000.000001',user:'U0',text:'Version '+suffix}]],
      ]),
      request:async (path,body) => {
        if (path==='/api/me') return {id:f.owner.operatorId,role:'owner'};
        const action=path.split('/').at(-1);
        // Release the uploads in order only after both commands reach the
        // upload boundary. All approvals and effects use the real SQL door.
        if(action==='uploads') {
          if(suffix===1) await secondReady.promise;
          else { secondReady.resolve(); await firstDone.promise; }
        }
        return f.door.request(action,body,{namespace});
      },
    });
    const first=options(1),second=options(2);
    const p1=await moveSlack(first),p2=await moveSlack(second);
    const results=await Promise.allSettled([
      moveSlack({...first,approve:p1.fingerprint}).finally(()=>firstDone.resolve()),
      moveSlack({...second,approve:p2.fingerprint}).finally(()=>secondReady.resolve()),
    ]);
    const active=f.db.prepare("SELECT count(*) AS n FROM oa_operators WHERE email IN ('person1@example.test','person2@example.test') AND status='active'").get().n;
    const published = f.db.prepare("SELECT count(*) AS n FROM nook_imports WHERE namespace=? AND state='complete'").get(namespace).n;
    assert.equal(published,1);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(active,1,'only the published snapshot may admit its additional member');
  } finally { f.close(); }
});
