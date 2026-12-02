import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { keyed } from '../dev-key.mjs';
import { signIn } from '../auth-support.mjs';
import { deliveredMail } from '../mail-edge.mjs';
import { companionBytes, moveInFixture } from './move-in-fixture.mjs';

export async function slackMoveInJourney({origin, owner, sql, browser: browserEnabled = true}) {
  const fixture = moveInFixture({ownerEmail: 'nativeowner@example.test', companion:true});
  const work = await mkdtemp(join(tmpdir(), 'nook-slack-move-'));
  const namespace = 'aurora-loom-' + crypto.randomUUID().slice(0, 8);
  const zip = join(work, 'slack.zip'), session = join(work, 'owner-session');
  const call = async (path, actor = owner, status = 200, body) => {
    const response = await fetch(origin + path, {
      headers: {cookie: actor.cookie, Origin: origin, 'X-Import-Source':'slack','X-Import-Namespace':namespace,
        ...(body === undefined ? {} : {'Content-Type':'application/json'})},
      ...(body === undefined ? {} : {method:'POST',body:JSON.stringify(body)}),
    });
    assert.equal(response.status, status, path);
    return response;
  };
  const facts = async () => (await sql(`SELECT
    (SELECT count(*) FROM oa_operators) AS operators, (SELECT count(*) FROM oa_tokens) AS tokens,
    (SELECT count(*) FROM nook_invite_plans) AS invites, (SELECT count(*) FROM nook_events) AS events,
    (SELECT count(*) FROM nook_attention) AS attention, (SELECT count(*) FROM nook_outcomes) AS outcomes,
    (SELECT count(*) FROM nook_audit WHERE kind='membership.imported') AS admissionAudit,
    (SELECT count(*) FROM ik_door_uploads) AS uploads, (SELECT count(*) FROM ik_jobs) AS jobs,
    (SELECT count(*) FROM nook_import_records) AS records`))[0];
  const run = (args = [], status = 0) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/slack-move-in.mjs', '--file', zip, '--origin', origin,
      '--namespace', namespace, '--owner-session-file', session, ...args], {stdio:['ignore','pipe','pipe']});
    let out = '', err = '';
    child.stdout.on('data', data => {out += data;});
    child.stderr.on('data', data => {err += data;});
    child.on('error', reject);
    child.on('close', code => {
      try { assert.equal(code,status,err); resolve(code !== 1 ? JSON.parse(out) : err); }
      catch (error) { reject(error); }
    });
  });
  try {
    await writeFile(zip, fixture.bytes, {mode:0o600});
    await writeFile(session, owner.cookie, {mode:0o600});
    const baseline = await facts(), mail = deliveredMail(origin).length;
    const start = performance.now();
    const preview = await run();
    const previewMs = Math.round(performance.now() - start);
    assert.equal(preview.state, 'preview');
    const count = (input, carried) => ({in:input,carried,reportedNotCarried:input-carried});
    assert.deepEqual(preview.counts, {
      people:count(64,57), personTimeZones:count(64,56), historicalIdentities:count(64,63),
      channels:count(9,8), memberships:count(139,130), messageRows:count(780,774), threadReplies:count(1,1),
      fileReferences:count(3,1), reactions:count(1,1), pins:count(1,1), saves:count(1,0),
      channelMetadata:count(22,1), integrations:count(2,0), exportEntries:count(1,0),
    });
    for (const [kind, value] of Object.entries(preview.counts))
      assert.equal(preview.omissions.filter(o => o.kind === kind).length, value.reportedNotCarried, kind);
    for (const reason of ['duplicate-source-email','deactivated-in-slack','identical-source-row','deleted-in-slack',
      'slack-deletion-event','historical-archive-notice','shared-channel-history-not-supported','bytes-absent-from-zip'])
      assert.ok(preview.omissions.some(item => item.reason === reason), reason);
    assert.deepEqual(await facts(), baseline, 'dry run makes no roster, upload or history writes');
    assert.match(await run(['--approve', '0'.repeat(64)], 1), /does not match/);
    assert.deepEqual(await facts(), baseline, 'wrong approval makes no writes');

    const applied = await run(['--approve',preview.fingerprint]);
    assert.equal(applied.state, 'completed');
    assert.equal(applied.peopleCreated, 56);
    assert.deepEqual(applied.counts, preview.counts);
    const after = await facts();
    const retry = await run(['--approve',preview.fingerprint]);
    assert.equal(retry.state, 'already-imported');
    assert.equal(retry.jobId, applied.jobId);
    assert.deepEqual(await facts(), after, 'retry creates no upload, history, people, audit, or mail work');
    for (const key of ['tokens','invites','events','attention','outcomes']) assert.equal(after[key], baseline[key], key);
    assert.equal(deliveredMail(origin).length,mail,'import did not send any mail');
    assert.equal(after.operators - baseline.operators, 56);
    assert.equal(after.records - baseline.records, 774);

    const destinations = Object.fromEntries(applied.destinations.map(row=>[row.sourceId,row.id]));
    const census = (await sql(`SELECT
      (SELECT count(*) FROM nook_import_channels WHERE job=j.id) AS channels,
      (SELECT count(*) FROM nook_members WHERE conversation IN (SELECT conversation FROM nook_import_channels WHERE job=j.id)) AS memberships,
      (SELECT count(*) FROM nook_import_actors WHERE job=j.id) AS historicalIdentities,
      (SELECT count(*) FROM nook_import_records WHERE job=j.id AND parent IS NOT NULL) AS threadReplies,
      (SELECT count(*) FROM nook_import_files WHERE job=j.id) AS fileReferences,
      (SELECT count(*) FROM nook_profiles WHERE user LIKE 'slack-person-%' AND zone_chosen=1) AS personTimeZones
      FROM nook_imports j WHERE j.namespace='${namespace}'`))[0];
    for (const [kind, actual] of Object.entries(census)) assert.equal(actual,preview.counts[kind].carried,kind);

    const team = await (await call('/api/team')).json();
    for (const user of fixture.users.slice(0,57)) {
      const person = team.find(row=>row.email===user.profile.email);
      assert.equal(person.status,'active');
      assert.equal(person.productActive,1);
      if (!user.is_primary_owner) assert.equal(person.name,user.real_name);
      assert.equal(person.mode,user.is_restricted?'guest':'member');
      if (user.is_admin&&!user.is_primary_owner) assert.equal(person.role,'member','no implicit privilege promotion');
    }
    // A teammate starts an ordinary sign-in after the import. They need no
    // invitation or account activation. The test provider is only a local sink.
    const reader = await signIn(origin, fixture.users[1].profile.email);
    const guest = await signIn(origin, fixture.users[56].profile.email);
    assert.equal(reader.user.name,fixture.users[1].real_name);
    assert.equal(reader.user.zone,fixture.users[1].tz);
    assert.equal(reader.user.zoneChosen,true);
    assert.equal(guest.user.mode,'guest');
    await call('/api/operator/import/slack-people', reader, 403, {people:[]});
    await call(`/api/conversations/${destinations[fixture.id.dm]}/messages`, owner, 403);
    await call(`/api/conversations/${destinations[fixture.id.finance]}/messages`, owner, 403);
    await call(`/api/conversations/${destinations[fixture.id.general]}/messages`, guest, 403);
    await call(`/api/conversations/${destinations[fixture.id.design]}/messages`, guest);
    const ownerViews = await (await call('/api/conversations')).json();
    assert.equal(ownerViews.find(room=>room.id===destinations[fixture.id.archive]).archived,true);
    await call(`/api/conversations/${destinations[fixture.id.archive]}/messages`, owner, 409, {body:'Archived room must remain read-only',intent:'archive-proof'});
    assert.ok(ownerViews.filter(room=>Object.values(destinations).includes(room.id)).every(room=>room.unread===0));
    const ownerHistory = await (await call(`/api/conversations/${destinations[fixture.id.general]}/messages?limit=250`)).json();
    const readerHistory = await (await call(`/api/conversations/${destinations[fixture.id.general]}/messages?limit=250`,reader)).json();
    assert.equal(ownerHistory.length,240);
    assert.equal(readerHistory.length,240);
    const samples = [0,60,61,62,70].map(index=>fixture.general[index]);
    const observed = [];
    for (const source of samples) {
      const theirs = readerHistory.find(row=>row.provenance.timestamp===source.ts);
      const own = ownerHistory.find(row=>row.provenance.timestamp===source.ts);
      assert.ok(theirs);
      assert.deepEqual(own,theirs,'owner and member see identical message fields');
      const stored = await sql(`SELECT source_record FROM nook_import_records WHERE id='${theirs.id}'`);
      assert.deepEqual(JSON.parse(stored[0].source_record),source);
      const {is_starred,...sharedSource} = source;
      assert.deepEqual(theirs.provenance.sourceRecord,sharedSource);
      assert.equal(theirs.body,source.text);
      assert.equal(theirs.authorName,fixture.users.find(user=>user.id===source.user).real_name);
      assert.equal(theirs.created,new Date(Number(source.ts)*1000).toISOString());
      assert.equal(theirs.immutable,true);
      observed.push(theirs);
    }
    const [root,reply,long,link,file] = observed;
    assert.deepEqual(root.slack.reactions,[{name:'thumbsup',count:3,people:fixture.users.slice(1,3).map(user=>user.real_name)}]);
    assert.equal(root.slack.pinned,true);
    assert.equal(reply.parent,root.id);
    assert.equal(reply.slack.edited,true);
    assert.equal(long.body.length,36023);
    assert.equal(link.slack.text,'Read the handbook before signing off.');
    assert.deepEqual(file.slack.missingFiles,[{sourceId:'F41000002',name:'missing-notes.txt',size:1234}]);
    assert.equal(file.attachments.length,1);
    const downloaded = await call('/api/attachments/'+file.attachments[0].id+'/download',reader);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),companionBytes);
    assert.ok(!ownerHistory.some(row=>row.body.includes('never present deleted content')));
    const dm = await (await call(`/api/conversations/${destinations[fixture.id.dm]}/messages`,reader)).json();
    assert.deepEqual(dm[0].provenance.sourceRecord,fixture.direct[0]);

    if (browserEnabled) {
      const browser = await keyed(chromium).launch({headless:true});
      try {
        for (const actor of [owner,reader]) {
          const context = await browser.newContext({viewport:{width:1440,height:1000}});
          try {
            const split = actor.cookie.indexOf('=');
            await context.addCookies([{name:actor.cookie.slice(0,split),value:actor.cookie.slice(split+1),url:origin}]);
            for (const record of [root,reply,long,link,file]) {
              const url = new URL('/app',origin);
              url.searchParams.set('conversation',record.conversation);
              url.searchParams.set('focus',record.id);
              if (record.parent) url.searchParams.set('thread',record.parent);
              const page = await context.newPage();
              try {
                await page.goto(url.href,{waitUntil:'commit'});
                const message = page.locator(`[data-message="${record.id}"]`).first();
                await expect(message).toBeVisible({timeout:15_000});
                await expect(message).toContainText(record.authorName);
                if (record.id===file.id) await expect(message).toContainText('file not supplied: missing-notes.txt');
                if (record.id===root.id) await expect(message).toContainText('Pinned in Slack');
              } finally { await page.close(); }
            }
          } finally { await context.close(); }
        }
      } finally { await browser.close(); }
    }
    const delta = await (await call('/api/operator/import/delta-state',owner,200,{namespace,sourceIds:[fixture.id.archive]})).json();
    assert.equal(delta.baseline.conversations[0].nookMoveInArchived,true);
    const invitation = await (await call('/api/team/invitations/preview', owner, 200, {
      csv:'open@example.test,Open,member,general\narchived@example.test,Archived,member,old-launch',
    })).json();
    const beforeInterruption = await facts();
    // Interrupt between the durable kit completion and publication in Nook.
    await sql(`UPDATE nook_imports SET state='staging' WHERE namespace='${namespace}'`);
    const resumed = await run(['--approve', preview.fingerprint]);
    const publication = await sql(`SELECT state FROM nook_imports WHERE namespace='${namespace}'`);
    assert.deepEqual({channels:invitation.rows.map(r=>r.status), published:publication[0].state},
      {channels:['ok','unknown-channel'], published:'complete'});
    assert.equal(resumed.jobId,applied.jobId);
    assert.deepEqual(await facts(),beforeInterruption);
    console.log(JSON.stringify({slackMoveIn:{previewMs,applyMs:applied.elapsedMs,retryMs:retry.elapsedMs,counts:applied.counts,
      samples:observed.map(row=>row.provenance.timestamp),mailSent:0}}));
  } finally { await rm(work,{recursive:true,force:true}); }
}
