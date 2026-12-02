import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {deliveredMail} from '../mail-edge.mjs';
import {signIn} from '../auth-support.mjs';
import {expect,chromium} from '@playwright/test';
import {moveTeams} from '../../scripts/import-teams.mjs';

const fixture = new URL('./fixtures/northwind-instrument-works.json',import.meta.url);
const messageId = minute => String(1729501200000+60000*minute);
const sampleIds = [1,2,3,4,5].map(messageId);

export async function teamsJourney({origin,owner,outsider,sql,validateArchive,check,withoutBrowser}) {
  const bytes = await readFile(fixture), source = JSON.parse(bytes);
  const channelRows = source.pages.flatMap(p=>p.response.value??[]).filter(row=>row.channelIdentity);
  const launch = channelRows.find(row=>row.id===sampleIds[0]).channelIdentity.channelId;
  const samples = sampleIds.map(id=>channelRows.find(row=>row.id===id && row.channelIdentity.channelId===launch));
  const timings = {};
  const run = async (label,actor,approved) => {
    const start = performance.now();
    let stage = start;
    const receipt = await moveTeams({origin,cookie:actor.cookie,bytes,approved,onStage(next) {
      const now = performance.now();
      (timings[label+'Stages'] ??= {})[next] = Math.round(now-stage);
      stage = now;
    }});
    timings[label] = Math.round(performance.now()-start);
    return receipt;
  };
  const get = async (path,actor=owner,status=200,body) => {
    const response = await fetch(origin+path,{method:body?'POST':'GET',headers:{cookie:actor.cookie,Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    assert.equal(response.status,status,path);
    return response.json();
  };
  const state = async () => (await sql(`SELECT
    (SELECT count(*) FROM oa_operators) AS people,
    (SELECT count(*) FROM nook_imports) AS imports,
    (SELECT count(*) FROM nook_door_imports) AS plans,
    (SELECT count(*) FROM ik_door_uploads) AS uploads,
    (SELECT count(*) FROM nook_import_records) AS messages,
    (SELECT count(*) FROM nook_members) AS memberships,
    (SELECT count(*) FROM nook_events) AS events,
    (SELECT count(*) FROM nook_attention) AS attention,
    (SELECT count(*) FROM nook_notify_queue) AS deliveries,
    (SELECT count(*) FROM nook_thread_follows) AS follows,
    (SELECT count(*) FROM nook_invite_plans) AS invitations,
    (SELECT count(*) FROM oa_tokens) AS credentials,
    (SELECT count(*) FROM nook_outcomes) AS outcomes,
    (SELECT count(*) FROM nook_audit WHERE kind='teams.people.admitted') AS rosterAudits`))[0];

  const mailCount = deliveredMail(origin).length, prior = await state();
  let receipt, launchRoom, customer;
  await check('NOOK-042 Graph file preview, silent active people, receipt and exact replay',async()=>{
    await assert.rejects(run('forbidden',outsider),/HTTP 403/);
    await sql(`UPDATE nook_file_policy SET blocked_json='["exe"]' WHERE id=1`);
    try { await assert.rejects(run('restrictedPreview',owner),/HTTP 409/); }
    finally { await sql("UPDATE nook_file_policy SET blocked_json='[]' WHERE id=1"); }
    assert.deepEqual(await state(),prior);
    const preview = await run('previewMs',owner);
    assert.equal(preview.proposedPeople,119);
    assert.equal(preview.mappings.people.length,120);
    assert.equal(preview.mappings.channels.length,7);
    const mappedOwner = preview.mappings.people.find(p => p.email === 'rina.mori@example.com');
    assert.equal(mappedOwner.id,owner.user.id);
    const reviewedLaunch = preview.mappings.channels.find(ch => ch.name === 'Launch');
    assert.equal(reviewedLaunch.manager,mappedOwner.id);
    assert.deepEqual([...reviewedLaunch.members].sort(),preview.mappings.people.map(p => p.id).sort());
    assert.deepEqual(await state(),prior);
    await assert.rejects(run('wrongApproval',owner,'0'.repeat(64)),/fingerprint changed/);
    assert.deepEqual(await state(),prior);
    receipt = await run('applyMs',owner,preview.fingerprint);
    assert.equal(receipt.state,'completed');
    assert.equal(receipt.createdPeople,119);
    assert.deepEqual(receipt.counts,preview.counts);
    const after = await state();
    assert.equal(after.people-prior.people,119);
    assert.equal(after.messages-prior.messages,132);
    assert.equal(after.memberships-prior.memberships,280);
    assert.equal(after.rosterAudits-prior.rosterAudits,1);
    for (const key of ['events','attention','deliveries','follows','invitations','credentials','outcomes']) assert.equal(after[key],prior[key],key);
    assert.equal(deliveredMail(origin).length,mailCount);
    const changedSource = structuredClone(source);
    const page = changedSource.pages.find(p => p.url.includes('/channels/getAllMessages'));
    page.response.value.pop();
    // Generic catch-up retains absent records. A Teams move-in has no
    // reviewed rule to expose such history to a changed roster.
    await assert.rejects(moveTeams({origin,cookie:owner.cookie,bytes:Buffer.from(JSON.stringify(changedSource))}),/HTTP 409/);
    assert.deepEqual(await state(),after);
    // A worker can stop between the kit's final transaction and Nook publication.
    await sql("UPDATE nook_imports SET state='staging' WHERE id=(SELECT domain_job FROM nook_door_imports WHERE source_type='teams')");
    const replay = await run('replayMs',owner,preview.fingerprint);
    assert.equal((await sql("SELECT state FROM nook_imports WHERE id=(SELECT domain_job FROM nook_door_imports WHERE source_type='teams')"))[0].state,'complete');
    assert.equal(replay.planId,receipt.planId);
    assert.equal(replay.jobId,receipt.jobId);
    assert.equal(replay.createdPeople,0);
    assert.equal(replay.replay,true);
    assert.deepEqual(await state(),after);
    const activePeople = await sql("SELECT o.display_name,o.email,o.role,o.status,a.mode,a.active FROM oa_operators o JOIN nook_access a ON a.user=o.id WHERE o.id LIKE 'teams-person-%' OR o.email='rina.mori@example.com' ORDER BY o.email");
    assert.equal(activePeople.length,120);
    const directory = source.pages.filter(p=>new URL(p.url).pathname==='/v1.0/users').flatMap(p=>p.response.value);
    for (const person of activePeople) {
      assert.equal(person.display_name,directory.find(u=>u.mail===person.email).displayName);
      assert.equal(person.role,person.email==='rina.mori@example.com'?'owner':'member');
      assert.equal(person.status,'active');
      assert.equal(person.active,1);
      assert.equal(person.mode,'member');
    }
  });

  await check('NOOK-042 five records, archived channel, and exact private audiences through owner and teammate views',async()=>{
    // This is a teammate-initiated ordinary login in the existing test mail
    // sink. Before login, the assertion above observes zero import mail.
    customer = await signIn(origin,'colleague.001@example.com');
    const ownerRooms = await get('/api/conversations'), customerRooms = await get('/api/conversations',customer);
    const customerImported = customerRooms.filter(room=>room.id.startsWith('teams-'));
    assert.equal(customerImported.length,7);
    assert.equal(customerImported.filter(room=>room.kind==='dm').length,2);
    assert.ok(customerImported.every(room=>room.unread===0));
    launchRoom = ownerRooms.find(room=>room.name==='Launch');
    const restricted = customerRooms.find(room=>room.name==='People review');
    assert.ok(restricted);
    assert.equal(ownerRooms.some(room=>room.id===restricted.id),false);
    await get('/api/conversations/'+restricted.id+'/messages',owner,403);
    await get('/api/conversations/'+launchRoom.id+'/messages',outsider,403);
    const dm = customerImported.find(room=>room.kind==='dm' && room.name!=='Field deployment');
    assert.ok(dm);
    await get('/api/conversations/'+dm.id+'/messages',owner,403);
    await get('/api/conversations/'+dm.id+'/messages',outsider,403);
    for (const room of customerImported) {
      const members = await get('/api/conversations/'+room.id+'/members',customer);
      const expected = {'Operations 日本語':120,Launch:120,'People review':2,Engineering:30,'Commissioning archive':3,'Field deployment':3};
      assert.equal(members.length,expected[room.name]??2,room.name);
    }
    const archived = ownerRooms.find(room=>room.name==='Commissioning archive');
    assert.equal(archived.archived,true);
    assert.equal(archived.topic,'Read-only commissioning record');
    await get('/api/conversations/'+archived.id+'/messages',owner,409,{body:'Archived channel must refuse posts',intent:crypto.randomUUID()});
    const expectedText = ['Crème brûlée & 校正 👋\nSee the worksheet (https://example.com/calibration).\nApproved old room link',
      samples[1].body.content,'',samples[3].body.content,samples[4].body.content];
    for (const viewer of [owner,customer]) {
      const history = await get('/api/conversations/'+launchRoom.id+'/messages',viewer);
      assert.equal(history.length,5);
      const root = history.find(row=>row.provenance.sourceRecord.teams.id===sampleIds[0]);
      for (const [i,sample] of samples.entries()) {
        const row = history.find(row=>row.provenance.sourceRecord.teams.id===sample.id);
        const record = row.provenance.sourceRecord.teams;
        assert.equal(row.body,expectedText[i],sample.id);
        assert.equal(row.authorName,sample.from.user.displayName);
        assert.equal(row.created,new Date(sample.createdDateTime).toISOString());
        assert.equal(record.createdDateTime,sample.createdDateTime);
        assert.equal(record.lastEditedDateTime,sample.lastEditedDateTime);
        assert.equal(record.deletedDateTime,sample.deletedDateTime);
        assert.equal(row.deleted,i===2?1:0);
        assert.equal(row.parent,i===1?root.id:null);
        assert.equal(row.immutable,true);
        assert.equal(row.slack.subject,sample.subject??undefined);
        assert.equal(row.slack.source,'Microsoft Teams');
        assert.equal(row.slack.edited,i===0);
        assert.deepEqual(row.slack.reactions,i===0?[{name:'👍',count:1,people:['Mateo Vela']}]:[]);
        assert.equal(row.slack.missingFiles.length,i===0?1:0);
      }
    }
    assert.doesNotMatch(JSON.stringify(await get('/api/conversations/'+customerRooms.find(room=>room.name==='Field deployment').id+'/messages',customer)),/withheld before/);
    await validateArchive();
    const [{capture_digest}] = await sql('SELECT capture_digest FROM nook_teams_move_in');
    await sql("UPDATE nook_teams_move_in SET capture_digest=archive_digest");
    try { await assert.rejects(validateArchive,/teams_move_in/); }
    finally { await sql("UPDATE nook_teams_move_in SET capture_digest='"+capture_digest+"'"); }
  });

  if (!withoutBrowser) await check('NOOK-042 imported thread visible in two independent browser sessions',async()=>{
    const browser = await chromium.launch({headless:true});
    try {
      for (const viewer of [owner,customer]) {
        const context = await browser.newContext({serviceWorkers:'block'});
        try {
          const split = viewer.cookie.indexOf('=');
          await context.addCookies([{name:viewer.cookie.slice(0,split),value:viewer.cookie.slice(split+1),url:origin}]);
          const page = await context.newPage();
          await page.goto(origin+'/app?conversation='+launchRoom.id);
          await expect(page.getByText('Calibration hand-off',{exact:true})).toBeVisible();
          await expect(page.getByText('edited in Microsoft Teams',{exact:true})).toBeVisible();
          await expect(page.getByText('file not supplied: calibration.xlsx',{exact:true})).toBeVisible();
          await expect(page.getByText('Independent calibration note',{exact:true})).toBeVisible();
          await expect(page.getByText('DELETED TEAMS BODY sentinel',{exact:true})).toHaveCount(0);
          if (viewer===owner) {
            await page.goto(origin+'/imports?source=teams');
            await page.getByText('Teams move-in receipt',{exact:true}).click();
            await expect(page.getByRole('row').filter({hasText:/^message1391327$/})).toBeVisible();
          }
        } finally { await context.close(); }
      }
    } finally { await browser.close(); }
  });
  await check('NOOK-042 guarded Undo preserves later native work',async()=>{
    const native = await get('/api/conversations/'+launchRoom.id+'/messages',owner,200,{body:'Native calibration follow-up',intent:crypto.randomUUID()});
    const response = await fetch(origin+'/api/operator/import/undo',{method:'POST',headers:{cookie:owner.cookie,Origin:origin,
      'Content-Type':'application/json','X-Import-Source':'teams','X-Import-Namespace':receipt.namespace},body:JSON.stringify({planId:receipt.planId})});
    assert.equal(response.status,409);
    assert.match((await response.json()).error,/native_edit_conflict/);
    const messages = await get('/api/conversations/'+launchRoom.id+'/messages',customer);
    assert.equal(messages.length,6);
    assert.ok(messages.some(message=>message.id===native.id));
    await validateArchive();
  });
  console.log('TEAMS_RECEIPT '+JSON.stringify({counts:receipt.counts,timings,spotChecked:sampleIds,createdPeople:receipt.createdPeople}));
}
