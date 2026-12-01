import {runCases} from './run-cases.mjs';
import {migrationHistory} from './migration-history.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {recoverNormalized} from '../scripts/storage/recover-identities.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {teamFixture} from './team-sql-support.mjs';
import {createPortability,readArchive,makePart} from '../src/base/modules/portability/index.mjs';
import {ArchiveVerifier,ContentVerifier} from '../src/base/modules/portability/format.mjs';
import {validateTeamArchive} from '../src/team/portability.mjs';
import {slackPortabilityFlow} from './slack-import/portability.mjs';
import {testBucket} from './slack-import/sqlite-service.mjs';
import {normalizedPortability} from '../src/platform/storage/portability.mjs';
import {createHash} from 'node:crypto';
const policy={product:'team-chat/team-workspace',replaceableTables:['schema_migrations','nook_storage'],...normalizedPortability};
const emptyBucket={async list(){return {objects:[],truncated:false}},async get(){return null}};

test("Operational backup restores reaction workflows, request triage and user groups", async t => {
  await runCases(t, [
    ['reaction workflow backup preserves source fields and restore reports inert workflow state', async()=>{
     const f=await teamFixture();try{
      const owner=f.owner.operatorId,now=new Date().toISOString(),body='A historical record';
      f.db.prepare("INSERT INTO nook_messages VALUES('source','review',?,?,?,NULL,1,0,?,'intent',?,1,1,1)")
       .run(owner,body,body.toLowerCase(),now,JSON.stringify({body,parent:null,attachments:[],mentions:[],urgent:false,urgentReason:null}));
      f.db.prepare("INSERT INTO nook_revisions VALUES('source',1,?,?)").run(body,now);
      f.db.prepare("UPDATE nook_conversations SET seq=1,message_count=1 WHERE id='review'").run();
      f.db.prepare("INSERT INTO nook_author_counts VALUES('review',?,1)").run(owner);
      f.db.prepare("INSERT INTO nook_events VALUES('review',1,'message','source',?)").run(owner);
      f.db.prepare("INSERT INTO nook_reaction_workflows VALUES('review',2,'published','👀',?,?,'Review the request')").run(owner,owner);
      f.db.prepare("INSERT INTO nook_reaction_workflow_runs VALUES('review','source',2,1234,'pending',NULL,NULL)").run();

      const records=await exportedArchive(f);
      const definition={...f.db.prepare('SELECT * FROM nook_reaction_workflows').get()};
      const run={...f.db.prepare('SELECT * FROM nook_reaction_workflow_runs').get()};
      const exported=table=>records.flatMap(r=>r.items??[]).find(item=>item.table===table).row;
      assert.deepEqual(exported('nook_reaction_workflows'),definition);
      assert.deepEqual(exported('nook_reaction_workflow_runs'),run);
      await restoredArchive(records,{inspect:(target,status)=>{
       assert.deepEqual({...target.db.prepare('SELECT * FROM nook_reaction_workflows').get()},{...definition,state:'paused'});
       const reason='Restored workflow: review and publish to handle new reactions.';
       assert.deepEqual({...target.db.prepare('SELECT * FROM nook_reaction_workflow_runs').get()},{...run,state:'stopped',reason});
       assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_outcomes').get().n,0);
       assert.deepEqual(status.safetyChanges.filter(change=>change.table.startsWith('nook_reaction_workflow')),[
        {table:'nook_reaction_workflow_runs',column:'state',value:'stopped',rows:1},
        {table:'nook_reaction_workflow_runs',column:'reason',value:reason,rows:1},
        {table:'nook_reaction_workflows',column:'state',value:'paused',rows:1},
       ]);
      }});
     }finally{f.close()}
    }],
    ['Nook backup restores dismissed and snoozed request follow-ups with their versions', async()=>{
     const f=await teamFixture();
     try{
      const owner=f.owner.operatorId;
      await f.accept(await f.invite('assignee@example.test',{scopes:['launch']}));
      const assignee=f.db.prepare("SELECT id FROM oa_operators WHERE email='assignee@example.test'").get().id;
      const deadline='2020-01-01',snoozeUntil=Date.now()+3600000;
      const outcome=f.db.prepare("INSERT INTO nook_outcomes VALUES(?,'launch',?,?,'commitment',?,NULL,NULL,1,'proposed',?)");
      const version=f.db.prepare("INSERT INTO nook_outcome_versions VALUES(?,1,?,?,'proposed',?)");
      const event=f.db.prepare("INSERT INTO nook_events VALUES('launch',?,'outcome',?,?)");
      const choice=f.db.prepare('INSERT INTO nook_request_followups VALUES(?,1,?)');
      const choices=[{outcome:'dismissed-request',version:1,snooze_until:null},{outcome:'snoozed-request',version:1,snooze_until:snoozeUntil}];
      for(const [index,row] of choices.entries()){
       const body='Test request '+(index+1);
       outcome.run(row.outcome,owner,assignee,body,deadline);
       version.run(row.outcome,owner,body,deadline);
       event.run(index+1,row.outcome,owner);
       choice.run(row.outcome,row.snooze_until);
      }
      f.db.prepare("UPDATE nook_conversations SET seq=2 WHERE id='launch'").run();
      const archive=await exportedArchive(f);
      const rows=records=>records.flatMap(record=>record.items??[]).filter(item=>item.kind==='row'&&item.table==='nook_request_followups').map(item=>item.row);
      assert.deepEqual(rows(archive),choices);
      await restoredArchive(archive,{inspect:async target=>assert.deepEqual(rows(await exportedArchive(target)),choices)});
     }finally{f.close()}
    }],
    ['backup restores user groups, committed mention recipients and scheduled group intent', async()=>{
     const f=await teamFixture();try{
      const owner=f.owner.operatorId;
      await f.accept(await f.invite('design@example.test',{scopes:['review']}));
      const recipient=f.db.prepare("SELECT id FROM nook_actors WHERE email='design@example.test'").get().id;
      const now=new Date().toISOString(),localAt=now.slice(0,16),due=Date.parse(localAt+'Z');
      const payload={body:'Please review, @design',parent:null,attachments:[],mentions:[],urgent:false,urgentReason:null,groupMentions:['design']};
      const legacyScheduledPayload={...payload,confirmBroadcast:true};
      f.db.prepare("INSERT INTO nook_user_groups VALUES('design')").run();
      f.db.prepare("INSERT INTO nook_user_group_members VALUES('design',?)").run(recipient);
      f.db.prepare("INSERT INTO nook_messages VALUES('group-message','review',?,?,lower(?),NULL,1,0,?,'scheduled:design:1',?,1,1,1)").run(owner,payload.body,payload.body,now,JSON.stringify(legacyScheduledPayload));
      f.db.prepare("INSERT INTO nook_revisions VALUES('group-message',1,?,?)").run(payload.body,now);
      f.db.prepare("INSERT INTO nook_events VALUES('review',1,'message','group-message',?)").run(owner);
      f.db.prepare("UPDATE nook_conversations SET seq=1,message_count=1 WHERE id='review'").run();
      f.db.prepare("INSERT INTO nook_author_counts VALUES('review',?,1)").run(owner);
      f.db.prepare("INSERT INTO nook_attention VALUES(?,?,'review',1,'group-message',NULL,'mention','done',NULL,?)").run('group-message.'+recipient,recipient,now);
      const time={localAt,zone:'UTC',recurrence:'none',endDate:null},definition=JSON.stringify({...time,payload});
      f.db.prepare("INSERT INTO nook_schedules VALUES('group-schedule',?,'review','schedule-intent',?,?,?,?, 'none',NULL,?,'active',1,1,1,NULL,?,?)").run(owner,definition,JSON.stringify(payload),localAt,'UTC',due,due,due);
      await restoredArchive(await exportedArchive(f),{inspect:({db})=>{
       assert.deepEqual(db.prepare('SELECT handle,user FROM nook_user_group_members').all().map(row=>({...row})),[{handle:'design',user:recipient}]);
       assert.equal(db.prepare('SELECT handle FROM nook_user_groups').get().handle,'design');
       assert.deepEqual(JSON.parse(db.prepare("SELECT payload FROM nook_messages WHERE id='group-message'").get().payload),legacyScheduledPayload);
       assert.deepEqual({...db.prepare("SELECT user,reason,state FROM nook_attention WHERE message='group-message'").get()},{user:recipient,reason:'mention',state:'done'});
       const schedule=db.prepare("SELECT definition,payload,state,reason FROM nook_schedules WHERE id='group-schedule'").get();
       assert.deepEqual(JSON.parse(schedule.definition),JSON.parse(definition));
       assert.deepEqual(JSON.parse(schedule.payload),payload);
       assert.equal(schedule.state,'paused');
       assert.match(schedule.reason,/Restored schedule/);
       assert.equal(db.prepare('SELECT count(*) AS n FROM nook_notify_queue').get().n,0);
      }});
     }finally{f.close()}
    }],
  ]);
});

test("Earlier archives restore guest grants and attachment bytes with schema defaults", async t => {
  await runCases(t, [
    ['guest grants from before expiry was supported restore with an open deadline', async()=>{
     const f=await teamFixture({beforeMigration:'0118_guest_access_expiry.sql',migrationLedger:true});
     try{
      const response=await f.accept(await f.invite('legacy-guest@example.test',{mode:'guest',scopes:['review']}));
      assert.equal(response.status,303);
      const guest=f.db.prepare("SELECT id FROM oa_operators WHERE email='legacy-guest@example.test'").get().id;
      await restoredArchive(await exportedArchive(f),{migrationLedger:true,inspect:target=>{
       const access=target.db.prepare('SELECT mode,active,guest_expires_at FROM nook_access WHERE user=?').get(guest);
       assert.equal(access.mode,'guest');
       assert.equal(access.active,1);
       assert.equal(access.guest_expires_at,null);
       assert.equal(target.db.prepare('SELECT conversation FROM nook_guest_grants WHERE user=?').get(guest).conversation,'review');
      }});
     }finally{f.close()}
    }],
    ['an archive made before scanning restores its private attachment bytes and legacy status', async()=>{
     const beforeMigration='0120_attachment_scanning.sql',f=await teamFixture({beforeMigration,migrationLedger:true});try{
      const bytes=Buffer.from('An attachment from before scan verdicts'),sha256=createHash('sha256').update(bytes).digest('hex');
      const key='private/pre-scan-file',source=testBucket(),destination=testBucket();
      await source.put(key,bytes,{httpMetadata:{contentType:'text/plain'},customMetadata:{sha256}});
      f.db.prepare(`INSERT INTO nook_attachments(id,conversation,author,name,mime,size,sha256,expires,state,created,object_key,intent)
       VALUES('old-file','launch',?,'scan.txt','text/plain',?,?,?,'staged',?,?,'legacy-file')`)
       .run(f.owner.operatorId,bytes.length,sha256,Date.now()+86400000,new Date().toISOString(),key);
      const records=await exportedArchive(f,source);
      assert.ok(!records[0].tables.find(table=>table.name==='nook_attachments').columns.some(column=>column.name==='scan_status'));
      await restoredArchive(records,{bucket:destination,migrationLedger:true,inspect:async target=>{
       const restored=target.db.prepare("SELECT name,sha256,scan_status,scan_after FROM nook_attachments WHERE id='old-file'").get();
       assert.deepEqual({...restored},{name:'scan.txt',sha256,scan_status:'legacy',scan_after:0});
       assert.deepEqual(Buffer.from(await (await destination.get(key)).arrayBuffer()),bytes);
      }});
     }finally{f.close()}
    }],
  ]);
});

test('archive validation rejects live held files while accepting clean and legacy attachments',async()=>{
 const f=await teamFixture();try{
  const read=async table=>f.db.prepare('SELECT * FROM '+table).all();
  f.db.prepare(`INSERT INTO nook_attachments(id,conversation,author,name,mime,size,sha256,expires,state,created,object_key,intent,scan_status)
   VALUES('scan-fixture','launch',?,'scan.txt','text/plain',1,?,?,'staged',?,'private/scan-fixture','scan-fixture','legacy')`)
   .run(f.owner.operatorId,'a'.repeat(64),Date.now()+86400000,new Date().toISOString());
  await normalizedPortability.validateStaged({read});
  const status=f.db.prepare("UPDATE nook_attachments SET scan_status=? WHERE id='scan-fixture'");
  status.run('clean');
  await normalizedPortability.validateStaged({read});
  for(const held of ['scanning','quarantined','failed']){
   status.run(held);
   await assert.rejects(normalizedPortability.validateStaged({read}),/invalid_attachment_scan_state/);
  }
 }finally{f.close()}
});
test('recovery validates current guest scope and fixed DM attribution while preserving deactivated and regranted history',async()=>{
 const f=await teamFixture();try{
  await f.accept(await f.invite('recover@example.test',{mode:'guest',scopes:['review']}));
  const guest=f.db.prepare("SELECT id FROM oa_operators WHERE email='recover@example.test'").get().id;
  const now=new Date().toISOString();
  f.db.prepare("INSERT INTO nook_messages VALUES('m','review',?,'A historical record','a historical record',NULL,1,0,?,'intent',?,1,1,1)").run(guest,now,JSON.stringify({body:'A historical record',parent:null,attachments:[],mentions:[],urgent:false,urgentReason:null}));
  f.db.prepare("INSERT INTO nook_revisions VALUES('m',1,'A historical record',?)").run(now);
  f.db.prepare("UPDATE nook_conversations SET seq=1,message_count=1 WHERE id='review'").run();f.db.prepare("INSERT INTO nook_author_counts VALUES('review',?,1)").run(guest);
  f.db.prepare("INSERT INTO nook_events VALUES('review',1,'message','m',?)").run(guest);
  f.db.prepare("INSERT INTO nook_reactions VALUES('m',?,'👍',?)").run(guest,now);
  f.db.prepare("INSERT INTO nook_events VALUES('review',2,'reaction','m',?)").run(guest);f.db.prepare("UPDATE nook_conversations SET seq=2 WHERE id='review'").run();
  f.db.prepare("INSERT INTO nook_saved_items(id,user,conversation,kind,target,created) VALUES('save-live',?,'review','message','m',?),('save-unavailable',?,'review','message','erased-source',?)").run(f.owner.operatorId,now,f.owner.operatorId,now);
  f.db.prepare("INSERT INTO nook_channel_pins(id,conversation,message,actor,created) VALUES('pin-live','review','m',?,?)").run(f.owner.operatorId,now);
  f.db.prepare("INSERT INTO nook_channel_descriptions VALUES('review','Synthetic archived channel description')").run();
  f.db.prepare("INSERT INTO nook_channel_retention VALUES('review',30,2),('launch',NULL,3)").run();
  f.db.prepare("INSERT INTO nook_workspace_channel_policy VALUES(1,1,'owners','admins','owners')").run();
  f.db.prepare('INSERT INTO nook_default_policy VALUES(1,3)').run();
  f.db.prepare("INSERT INTO nook_default_channels VALUES('launch',1)").run();
  f.db.prepare("INSERT INTO nook_default_actions VALUES('default-audit',1,'launch',1,1,?,?),('review-default',2,'review',1,1,?,?),('review-no-default',3,'review',0,0,?,?)").run(f.owner.operatorId,now,f.owner.operatorId,now,f.owner.operatorId,now);
  f.db.prepare("INSERT INTO nook_broadcast_policy VALUES('',2,'everyone',NULL)").run();
  f.db.prepare("INSERT INTO nook_broadcast_actions VALUES('review-everyone','',1,?,'everyone',0,'review',?),('review-no-everyone','',2,?,'everyone',0,NULL,?)").run(f.owner.operatorId,now,f.owner.operatorId,now);
  f.db.prepare("INSERT INTO nook_posting_policy VALUES('review','selected','same')").run();
  f.db.prepare("INSERT INTO nook_posting_people VALUES('review',?)").run(f.owner.operatorId);
  f.db.prepare("INSERT INTO nook_saved_reminders VALUES('save-live',?,?,'America/New_York','pending',NULL,?)").run(f.owner.operatorId,Date.now()+86400000,Date.now());
  f.db.prepare("INSERT INTO nook_profiles(user,zone,status_text,status_expires,updated) VALUES(?,'America/Los_Angeles','Customer launch',?,?)").run(guest,Date.now()+1800000,Date.now());
  f.db.prepare("INSERT INTO nook_profile_values VALUES(?,'department','Customer success')").run(guest);
  f.db.prepare("INSERT INTO nook_personal_conversations VALUES(?,'review','Customers',2)").run(guest);
  // NOOK-079: a token's sealed hash and bindings are credentials; its activity record is history.
  f.db.prepare("INSERT INTO nook_integration_tokens VALUES('token-1','family-1','Vane reports',?,?,?,'active',NULL)").run(f.owner.operatorId,'ab'.repeat(32),Date.now());
  f.db.prepare("INSERT INTO nook_integration_bindings VALUES('family-1','review')").run();
  f.db.prepare("INSERT INTO nook_integration_audit VALUES('audit-1','family-1','token-1','Vane reports',?,'post',?,'review','m',NULL,NULL)").run(Date.now(),f.owner.operatorId);
  const read=async table=>f.db.prepare('SELECT * FROM '+table).all();
  await validateTeamArchive({read});
  for(const [user,expiry] of [[f.owner.operatorId,Date.now()],[guest,-1],[guest,'1700000000000']]){
   await assert.rejects(validateTeamArchive({read:async table=>(await read(table)).map(row=>table==='nook_access'&&row.user===user?{...row,guest_expires_at:expiry}:row)}),/invalid_guest_access_expiry/);
  }
  await assert.rejects(validateTeamArchive({read:async table=>table==='nook_guest_grants'?[{user:guest,conversation:'launch'}]:read(table)}),/invalid_guest_scope/);
  await assert.rejects(validateTeamArchive({read:async table=>table==='nook_events'?[...await read(table),{conversation:'launch',kind:'reaction',object:'m'}]:read(table)}),/invalid_reaction_event_scope/);
  assert.equal((await f.call('/auth/operator/status',{operatorId:guest,status:'inactive'},f.ownerCookie)).status,200);
  await validateTeamArchive({read});
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM nook_reactions WHERE user=?').get(guest).n,1);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM nook_actors WHERE id=?').get(guest).n,1);
  await f.accept(await f.invite('still-scoped@example.test',{mode:'guest',scopes:['review']}));
  const activeOutsider=f.db.prepare("SELECT id FROM oa_operators WHERE email='still-scoped@example.test'").get().id;
  const guestExpiry=Date.now()+86_400_000;
  f.db.prepare('UPDATE nook_access SET guest_expires_at=? WHERE user=?').run(guestExpiry,activeOutsider);
  await f.accept(await f.invite('creator@example.test',{scopes:['review']}));
  const creator=f.db.prepare("SELECT id FROM oa_operators WHERE email='creator@example.test'").get().id;
  f.db.prepare("INSERT INTO nook_conversations(id,name,kind,owner) VALUES('old-private','Historical private','private',?),('old-dm','Historical DM','dm',?)").run(creator,creator);
  f.db.prepare("INSERT INTO nook_members VALUES('old-private',?),('old-dm',?),('old-dm',?)").run(creator,creator,f.owner.operatorId);
  f.db.prepare("INSERT INTO nook_dm_roster SELECT conversation,user FROM nook_members WHERE conversation='old-dm'").run();
  const dmBody='Retained private work https://article.link-fixture.example/archive';
  f.db.prepare("INSERT INTO nook_messages VALUES('dm-message','old-dm',?,?,?,NULL,1,0,?,'dm-intent',?,1,1,1)").run(creator,dmBody,dmBody.toLowerCase(),now,JSON.stringify({body:dmBody,parent:null,attachments:[],mentions:[f.owner.operatorId],urgent:false,urgentReason:null}));
  f.db.prepare("INSERT INTO nook_revisions VALUES('dm-message',1,?,?)").run(dmBody,now);
  f.db.prepare("INSERT INTO nook_link_preview_dismissals VALUES('dm-message')").run();
  f.db.prepare("INSERT INTO nook_events VALUES('old-dm',1,'message','dm-message',?)").run(creator);
  f.db.prepare("UPDATE nook_conversations SET seq=1,message_count=1 WHERE id='old-dm'").run();
  f.db.prepare("INSERT INTO nook_author_counts VALUES('old-dm',?,1)").run(creator);
  f.db.prepare("INSERT INTO nook_reads VALUES('old-dm',?,1,1,1)").run(creator);
  f.db.prepare("INSERT INTO nook_preferences VALUES(?,'old-dm',0,1)").run(creator);
  f.db.prepare("INSERT INTO nook_thread_follows(user,message) VALUES(?,'dm-message')").run(creator);
  f.db.prepare("INSERT INTO nook_outcomes VALUES('dm-work','old-dm',?,?,'commitment','Retained commitment','dm-message',1,1,'proposed',NULL)").run(creator,f.owner.operatorId);
  f.db.prepare("INSERT INTO nook_outcome_versions VALUES('dm-work',1,?,'Retained commitment','proposed',NULL)").run(creator);
  f.db.prepare("INSERT INTO nook_events VALUES('old-dm',2,'outcome','dm-work',?)").run(creator);f.db.prepare("UPDATE nook_conversations SET seq=2 WHERE id='old-dm'").run();
  f.db.prepare("INSERT INTO nook_reactions VALUES('dm-message',?,'👍',?)").run(creator,now);
  f.db.prepare("INSERT INTO nook_events VALUES('old-dm',3,'reaction','dm-message',?)").run(creator);f.db.prepare("UPDATE nook_conversations SET seq=3 WHERE id='old-dm'").run();
  f.db.prepare("INSERT INTO nook_attention VALUES('dm-attention',?,'old-dm',1,'dm-message',NULL,'mention','open',NULL,?)").run(f.owner.operatorId,now);
  f.db.prepare("INSERT INTO nook_attachments(id,conversation,author,message,name,mime,size,sha256,expires,state,created,object_key,intent,position) VALUES('dm-deleted-file','old-dm',?,NULL,'','application/octet-stream',0,NULL,0,'deleted',?,NULL,'dm-upload',NULL)").run(creator,now);
  assert.equal((await f.call('/auth/operator/status',{operatorId:creator,status:'inactive'},f.ownerCookie)).status,200);
  f.db.prepare("INSERT INTO nook_channel_retention VALUES('old-dm',1,1)").run();
  await restoredArchive(await exportedArchive(f),{rejection:/invalid_channel_retention/,label:'DM retention policy'});
  f.db.prepare("DELETE FROM nook_channel_retention WHERE conversation='old-dm'").run();
  f.db.prepare("INSERT INTO nook_invitation_requests(id,requested_by,email,name) VALUES('pending-request',?,'request-address@example.test','Requested person')").run(f.owner.operatorId);
  const backup=await exportedArchive(f);
  assert.ok(backup[0].tables.some(t=>t.name==='nook_link_preview_dismissals'&&t.count===1));
  assert.ok(!backup[0].tables.some(t=>t.name==='nook_link_preview_cache'));
  assert.ok(backup[0].excludedTables.includes('nook_invitation_requests'),'the manifest declares omitted request state');
  assert.ok(backup[0].excludedTables.includes('nook_invite_plans'),'the manifest declares omitted admission plans');
  assert.ok(!JSON.stringify(backup).includes('request-address@example.test'),'the backup carries no requested mailbox');
  await restoredArchive(backup,{inspect:target=>{
   assert.equal(target.db.prepare('SELECT message FROM nook_link_preview_dismissals').get().message,'dm-message');
   assert.equal(target.db.prepare("SELECT description FROM nook_channel_descriptions WHERE conversation='review'").get().description,'Synthetic archived channel description');
   assert.deepEqual(target.db.prepare('SELECT * FROM nook_channel_retention ORDER BY conversation').all().map(row=>({...row})),[
    {conversation:'launch',days:null,version:3},{conversation:'review',days:30,version:2},
   ]);
   assert.deepEqual({...target.db.prepare('SELECT create_public,create_private,archive FROM nook_workspace_channel_policy').get()},{create_public:'owners',create_private:'admins',archive:'owners'});
   assert.equal(target.db.prepare('SELECT zone FROM nook_profiles WHERE user=?').get(guest).zone,'America/Los_Angeles');
   assert.equal(target.db.prepare("SELECT value FROM nook_profile_values WHERE user=? AND field='department'").get(guest).value,'Customer success');
   assert.equal(target.db.prepare("SELECT section FROM nook_personal_conversations WHERE user=? AND conversation='review'").get(guest).section,'Customers');
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_integration_tokens').get().n+target.db.prepare('SELECT count(*) AS n FROM nook_integration_bindings').get().n,0,'restored installations issue new integration tokens');
   assert.deepEqual({...target.db.prepare('SELECT name,action,message FROM nook_integration_audit').get()},{name:'Vane reports',action:'post',message:'m'});
   assert.deepEqual(target.db.prepare('SELECT id,target FROM nook_saved_items ORDER BY seq').all().map(row=>({...row})),[{id:'save-live',target:'m'},{id:'save-unavailable',target:'erased-source'}]);
   assert.equal(target.db.prepare("SELECT time_zone FROM nook_saved_reminders WHERE saved='save-live'").get().time_zone,'America/New_York');
   assert.equal(target.db.prepare("SELECT level FROM nook_posting_policy WHERE conversation='review'").get().level,'selected');
   assert.equal(target.db.prepare("SELECT user FROM nook_posting_people WHERE conversation='review'").get().user,f.owner.operatorId);
   assert.equal(target.db.prepare("SELECT actor FROM nook_channel_pins WHERE id='pin-live'").get().actor,f.owner.operatorId);
   assert.equal(target.db.prepare("SELECT mandatory FROM nook_default_channels WHERE conversation='launch'").get().mandatory,1);
   assert.equal(target.db.prepare("SELECT actor FROM nook_default_actions WHERE id='default-audit'").get().actor,f.owner.operatorId);
   assert.equal(target.db.prepare("SELECT kind FROM nook_conversations WHERE id='review'").get().kind,'private');
   for(const [table,where,order] of [['nook_default_actions',"conversation='review'",'version'],['nook_broadcast_actions',"scope=''",'version'],['nook_broadcast_policy',"scope=''",'version']]){
    const query=`SELECT * FROM ${table} WHERE ${where} ORDER BY ${order}`;
    assert.deepEqual(target.db.prepare(query).all(),f.db.prepare(query).all());
   }
   assert.equal(target.db.prepare("SELECT count(*) AS total FROM nook_default_channels WHERE conversation='review'").get().total,0);
   const members="SELECT user FROM nook_members WHERE conversation='review' ORDER BY user";
   assert.deepEqual(target.db.prepare(members).all(),f.db.prepare(members).all());
   assert.equal(target.db.prepare('SELECT active FROM nook_actors WHERE id=?').get(creator).active,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_members WHERE user=?').get(creator).n,0);
   assert.equal(target.db.prepare('SELECT author FROM nook_messages WHERE id=?').get('dm-message').author,creator);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_dm_roster WHERE user=?').get(creator).n,1);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_sessions').get().n,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_operators').get().n,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_invitation_requests').get().n,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_invite_plans').get().n,0);
  }});
  assert.equal((await f.call('/auth/operator/status',{operatorId:creator,status:'active'},f.ownerCookie)).status,200);
  assert.equal(f.db.prepare('SELECT active FROM nook_actors WHERE id=?').get(creator).active,0);
  // Explicit selected-channel regrant never restores either old private scope.
  f.db.prepare('UPDATE nook_access SET active=1,generation=generation+1 WHERE user=?').run(creator);
  f.db.prepare('UPDATE nook_actors SET active=1 WHERE id=?').run(creator);
  f.db.prepare("INSERT INTO nook_members VALUES('launch',?)").run(creator);
  assert.deepEqual(f.db.prepare('SELECT conversation FROM nook_members WHERE user=?').all(creator).map(r=>r.conversation),['launch']);
  await validateTeamArchive({read});
  await assert.rejects(validateTeamArchive({read:async table=>table==='nook_creator_revocations'?[]:read(table)}),/active_creator_without_membership/);
  await assert.rejects(validateTeamArchive({read:async table=>table==='nook_creator_revocations'?(await read(table)).map(r=>({...r,event_seq:999})):read(table)}),/invalid_creator_revocation/);
  await f.accept(await f.invite('unvisited@example.test',{scopes:['review']}));
  const unvisited=f.db.prepare("SELECT id FROM oa_operators WHERE email='unvisited@example.test'").get().id;
  assert.equal(f.db.prepare('SELECT state FROM nook_default_admissions WHERE user=?').get(unvisited).state,'pending');
  const records=await exportedArchive(f);
  for (const historical of [false,true]) {
   const forged=structuredClone(records),items=forged.flatMap(r=>r.items??[]);
   const conversation='old-dm', additions=[];
   for(let i=0;i<49;i++){
    const user='extra-dm-'+i;
    additions.push({table:'nook_actors',row:{id:user,name:'Extra participant '+i,email:user+'@example.test',role:'member',active:historical?0:1}},{table:'nook_access',row:{user,mode:'member',active:historical?0:1,generation:1,guest_expires_at:null}},{table:'nook_dm_roster',row:{conversation,user}});
    if(!historical)additions.push({table:'nook_members',row:{conversation,user}});
   }
   // Update transport inventories and reseal; rejection is the product graph.
   const part=forged.find(r=>r.kind==='part');
   for(const addition of additions){const table=forged[0].tables.find(t=>t.name===addition.table);part.items.push({kind:'row',...addition,index:table.count++})}
   const tableOrder=new Map(forged[0].tables.map((t,i)=>[t.name,i])),ordered=forged.flatMap(r=>r.items??[]).sort((a,b)=>(tableOrder.get(a.table)-tableOrder.get(b.table))||a.index-b.index),parts=forged.filter(r=>r.kind==='part');
   let offset=0;for(const part of parts){const count=part===parts.at(-1)?ordered.length-offset:part.items.length;part.items=ordered.slice(offset,offset+count);offset+=count}
   const verifier=new ContentVerifier(forged[0]),binding=new ArchiveVerifier(forged[0]);
   for(let i=0;i<forged.length;i++)if(forged[i].kind==='part'){forged[i]=await makePart(forged[i].index,forged[i].items);binding.add(forged[i]);for(const item of forged[i].items)verifier.add(item)}
   forged.at(-1).contentHash=verifier.digest();forged.at(-1).archiveHash=binding.digest();
   await restoredArchive(forged,{rejection:/invalid_dm_roster/,label:historical?'oversized historical DM':'oversized active DM'});
  }
  // Reseal each real Base export so the public reader and import staging accept
  // the transport. Only product graph validation can refuse these at finalize.
  for(const [status,outsider] of [['inactive',guest],['active',activeOutsider]]){
   assert.equal(f.db.prepare('SELECT count(*) AS n FROM nook_dm_roster WHERE user=?').get(outsider).n,0);
   for(const [name,rejection,mutate] of [
    ['message author',/invalid_message/,(row)=>{row('nook_messages').author=outsider;row('nook_author_counts').user=outsider;row('nook_reads').own=0;row('nook_events',r=>r.kind==='message').actor=outsider}],
    ['mention',/invalid_intent_attention/,(row)=>{const m=row('nook_messages'),payload=JSON.parse(m.payload);payload.mentions=[outsider];m.payload=JSON.stringify(payload)}],
    ['read',/invalid_read/,(row)=>Object.assign(row('nook_reads'),{user:outsider,own:0})],
    ['preference',/invalid_preference/,(row)=>{row('nook_preferences').user=outsider}],
    ['thread follow',/invalid_thread_follow/,(row)=>{row('nook_thread_follows').user=outsider}],
    ['outcome author',/invalid_outcome/,(row)=>{row('nook_outcomes').author=outsider;row('nook_outcome_versions').actor=outsider;row('nook_events',r=>r.kind==='outcome').actor=outsider}],
    ['outcome assignee',/invalid_outcome_status/,(row)=>{row('nook_outcomes').assignee=outsider}],
    ['event actor',/invalid_event_object/,(row)=>{row('nook_events',r=>r.kind==='message').actor=outsider}],
    ['reaction',/invalid_event_object/,(row)=>{row('nook_reactions').user=outsider;row('nook_events',r=>r.kind==='reaction').actor=outsider}],
    ['attachment author',/invalid_attachment/,(row)=>{row('nook_attachments').author=outsider}],
    ['attention recipient',/invalid_attention/,(row)=>{row('nook_attention').user=outsider}],
   ]){
    const forged=structuredClone(records),items=forged.flatMap(record=>record.items??[]);
    const row=(table,select=()=>true)=>{
     const found=items.find(item=>item.kind==='row'&&item.table===table&&(item.row.conversation==='old-dm'||item.row.message==='dm-message'||item.row.outcome==='dm-work')&&select(item.row));
     assert.ok(found,'missing DM fixture for '+table);return found.row;
    };
    mutate(row);const verifier=new ContentVerifier(forged[0]),binding=new ArchiveVerifier(forged[0]);
    for(let i=0;i<forged.length;i++)if(forged[i].kind==='part'){forged[i]=await makePart(forged[i].index,forged[i].items);binding.add(forged[i]);for(const item of forged[i].items)verifier.add(item)}
    forged.at(-1).contentHash=verifier.digest();forged.at(-1).archiveHash=binding.digest();
    await restoredArchive(forged,{rejection,label:status+' outsider '+name});
   }
  }
  await restoredArchive(records,{inspect:async target=>{
   assert.equal(target.db.prepare('SELECT state FROM nook_default_admissions WHERE user=?').get(unvisited).state,'pending');
   assert.equal(target.db.prepare('SELECT guest_expires_at FROM nook_access WHERE user=?').get(activeOutsider).guest_expires_at,guestExpiry);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_sessions').get().n,0);assert.equal(target.db.prepare('SELECT count(*) AS n FROM oa_operators').get().n,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_reactions WHERE user=?').get(guest).n,1);assert.equal(target.db.prepare('SELECT active FROM nook_access WHERE user=?').get(guest).active,0);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_guest_grants').get().n,1);assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_invite_plans').get().n,0);
   assert.deepEqual(target.db.prepare('SELECT conversation FROM nook_members WHERE user=?').all(creator).map(r=>r.conversation),['launch']);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_creator_revocations WHERE user=?').get(creator).n,2);
   assert.equal(target.db.prepare('SELECT count(*) AS n FROM nook_dm_roster WHERE user=?').get(creator).n,1);
   assert.equal(target.db.prepare('SELECT author FROM nook_messages WHERE id=?').get('dm-message').author,creator);
   assert.equal(target.db.prepare('SELECT user FROM nook_reactions WHERE message=?').get('dm-message').user,creator);
   assert.equal(target.db.prepare('SELECT author FROM nook_attachments WHERE id=?').get('dm-deleted-file').author,creator);
   const directory=mkdtempSync(join(tmpdir(),'nook-team-recovery-'));
   try{
    const source=join(directory,'source.sqlite'),destination=join(directory,'recovered.sqlite');target.db.prepare('VACUUM INTO ?').run(source);
    const retained=target.db.prepare('SELECT * FROM nook_actors').all();await recoverNormalized(source,destination,{owner:f.owner.operatorId,users:retained.map(a=>({id:a.id,email:a.email,role:a.role}))});
    const recovered=new DatabaseSync(destination);try{
     assert.equal(recovered.prepare('SELECT state FROM nook_default_admissions WHERE user=?').get(unvisited).state,'complete');
     assert.deepEqual(recovered.prepare('SELECT conversation FROM nook_members WHERE user=?').all(unvisited).map(row=>row.conversation),['review']);
     assert.equal(recovered.prepare('SELECT count(*) AS n FROM oa_sessions').get().n,0);
     assert.equal(recovered.prepare('SELECT status FROM oa_operators WHERE id=?').get(guest).status,'inactive');
     assert.equal(recovered.prepare('SELECT guest_expires_at FROM nook_access WHERE user=?').get(activeOutsider).guest_expires_at,guestExpiry);
     assert.deepEqual(recovered.prepare('SELECT conversation FROM nook_members WHERE user=?').all(creator).map(r=>r.conversation),['launch']);
     assert.equal(recovered.prepare('SELECT count(*) AS n FROM nook_guest_grants').get().n,1);
    }finally{recovered.close()}
   }finally{rmSync(directory,{recursive:true,force:true})}
  }});
  await slackPortabilityFlow({exportedArchive,restoredArchive});
 }finally{f.close()}
});


async function exportedArchive(f,bucket=emptyBucket){
 const exporter=await createPortability({db:f.adapter,buckets:{FILES:bucket},policy}),exportId=await exporter.exports.create();
 try{
  while((await exporter.exports.advance(exportId,{maxParts:16})).phase==='building'){}
  const records=[];for await(const record of readArchive(await exporter.exports.download(exportId)))records.push(record);return records;
 }finally{await exporter.exports.abort(exportId)}
}

async function restoredArchive(records,{inspect,rejection,label,migrationLedger,bucket=emptyBucket}={}){
 const target=await teamFixture({bootstrap:false,migrationLedger});try{
  const importer=await createPortability({db:target.adapter,buckets:{FILES:bucket},policy,migrations:migrationHistory(policy)});let importId,closing;
  const source=new Blob([records.map(record=>JSON.stringify(record)).join('\n')+'\n']).stream();
  for await(const record of readArchive(source)){if(record.kind==='manifest')importId=await importer.imports.create(record);else if(record.kind==='part')await importer.imports.uploadPart(importId,record.index,record);else closing=record}
  const finalize=()=>importer.imports.finalize(importId,{contentHash:closing.contentHash,archiveHash:closing.archiveHash});
  if(rejection){
   await assert.rejects(finalize,rejection,label);
   for(const table of ['nook_messages','nook_actors','nook_members','nook_channel_retention','nook_import_records','nook_imports','nook_import_reviews','ik_jobs','oa_operators','oa_sessions'])assert.equal(target.db.prepare('SELECT count(*) AS n FROM '+table).get().n,0,label+' changed '+table);
   await importer.imports.abort(importId);
  }else{await finalize();await inspect(target,await importer.imports.status(importId))}
 }finally{target.close()}
}
