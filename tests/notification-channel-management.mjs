import assert from 'node:assert/strict';
import {test} from 'node:test';
import {installation} from './push/fixture.mjs';

const snapshot=db=>db.prepare(`SELECT (SELECT count(*) FROM nook_conversations) AS channels,
  (SELECT total(version) FROM nook_conversations) AS versions,(SELECT count(*) FROM nook_members) AS members,
  (SELECT count(*) FROM nook_events) AS events,(SELECT count(*) FROM nook_audit) AS audit,
  (SELECT count(*) FROM nook_notification_managed_channels) AS grants`).first();

test('NOOK-100 app-managed channels follow team policy and audit the app and installer',{timeout:90_000},async()=>{
 const app=await installation(()=>new Response(null,{status:202}));
 const {call,ownerCookie,owner,db}=app;
 const createRoom=name=>call('/api/conversations','POST',{name,kind:'private'},ownerCookie);
 const request=async(approval,method,body)=>{
  const read=method==='info';
  const response=await app.raw('/api/slack/conversations.'+method+(read?'?'+new URLSearchParams(body):''),read?'GET':'POST',read?undefined:body,'',{authorization:'Bearer '+approval.token});
  assert.equal(response.status,200,method);
  return response.json();
 };
 const refuse=async(approval,method,body,error)=>{
  const before=await snapshot(db),response=await request(approval,method,body);
  assert.equal(response.ok,false,method);assert.equal(response.error,error,method);
  assert.deepEqual(await snapshot(db),before,'refusal changes no channels, versions, memberships, events, audits or grants');
  return response;
 };
 try{
  const anchor=await createRoom('App approvals'),outside=await createRoom('Outside the app grant');
  const email='channel-installer@example.test';
  await call('/api/team/invitations','POST',{email,role:'admin',mode:'member',scopes:[anchor.id,outside.id]},ownerCookie);
  await call('/auth/invite','POST',{email,role:'admin',displayName:'Channel installer'},ownerCookie,202);
  const installer=await app.signIn(email),member=await app.invite('channel-member',anchor.id),guest=await app.invite('channel-guest',anchor.id,'guest');
  const approve=async(name,channelManagement)=>(await call('/api/notification-apps','POST',{name,channels:[anchor.id],channelManagement},installer.cookie)).approvals[0];
  const unscoped=await approve('Posting only');
  const missing=await refuse(unscoped,'create',{name:'Unscoped channel'},'missing_scope');
  assert.equal(missing.needed,'channels:manage');
  await refuse(unscoped,'rename',{channel:anchor.id,name:'Unscoped rename',version:anchor.version},'missing_scope');
  await refuse(unscoped,'info',{channel:anchor.id},'missing_scope');
  const grant=await approve('Launch coordinator',true);
  assert.equal(grant.channelManagement,true);
  const listed=(await call('/api/notification-apps','GET',undefined,installer.cookie)).approvals.find(row=>row.id===grant.id);
  assert.equal(listed.channelManagement,true);assert.equal('token' in listed,false);
  await call('/api/team/workspace-policy','PATCH',{version:0,create_public:'owners',create_private:'admins',archive:'owners'},ownerCookie);
  await refuse(grant,'create',{name:'Forbidden public channel',is_private:false},'restricted_action');
  for(const channel of [outside.id,crypto.randomUUID()]){
   await refuse(grant,'info',{channel},'channel_not_found');
   await refuse(grant,'rename',{channel,name:'Outside rename',version:outside.version},'channel_not_found');
  }
  const anchorInfo=await request(grant,'info',{channel:anchor.id});
  assert.deepEqual(anchorInfo.channel,{id:anchor.id,name:'App approvals',is_private:true,version:anchor.version,topic:'',purpose:'',is_archived:false});
  const anchorRename=await request(grant,'rename',{channel:anchor.id,name:'App approval channel',version:anchorInfo.channel.version});
  assert.equal(anchorRename.channel?.name,'App approval channel');
  const created=await request(grant,'create',{name:'Launch planning',actor:owner.id});
  assert.equal(created.ok,true,created.error);const channel=created.channel.id;
  assert.equal(created.channel.is_private,true);
  const details=(cookie=installer.cookie)=>call('/api/channels/'+channel+'/details','GET',undefined,cookie);
  assert.equal((await details()).owner,installer.user.id);
  await call('/api/channels/'+channel+'/details','GET',undefined,member.cookie,403);
  await refuse(grant,'invite',{channel,users:guest.user.id},'restricted_action');
  await refuse(grant,'invite',{channel,users:crypto.randomUUID()},'restricted_action');
  assert.equal((await request(grant,'invite',{channel,users:member.user.id})).ok,true);
  await refuse(grant,'invite',{channel,users:member.user.id},'restricted_action');
  assert.equal((await details(member.cookie)).id,channel);
  const renamed=await request(grant,'rename',{channel,name:'Launch review',version:created.channel.version});
  assert.equal(renamed.channel?.name,'Launch review');
  await refuse(grant,'setTopic',{channel,topic:'Stale topic',version:created.channel.version},'restricted_action');
  const current=await request(grant,'info',{channel});
  assert.deepEqual(current.channel,renamed.channel);
  const topic=await request(grant,'setTopic',{channel,topic:'Review the launch checklist',version:current.channel.version});
  assert.equal(topic.channel?.topic,'Review the launch checklist');
  const purpose=await request(grant,'setPurpose',{channel,purpose:'Coordinate launch reviews',version:topic.channel.version});
  assert.equal(purpose.channel?.purpose,'Coordinate launch reviews');
  await refuse(grant,'archive',{channel,version:purpose.channel.version},'restricted_action');

  await call('/api/conversations/'+anchor.id+'/members','POST',{user:installer.user.id,remove:true},ownerCookie);
  await refuse(grant,'setTopic',{channel,topic:'Installer left the approval channel',version:purpose.channel.version},'channel_not_found');
  await call('/api/conversations/'+anchor.id+'/members','POST',{user:installer.user.id},ownerCookie);
  await call('/api/team/workspace-policy','PATCH',{version:1,create_public:'owners',create_private:'admins',archive:'admins'},ownerCookie);
  const archived=await request(grant,'archive',{channel,version:purpose.channel.version});
  assert.equal(archived.channel?.is_archived,true);
  const visible=await details(member.cookie);
  assert.deepEqual([visible.name,visible.topic,visible.description,visible.archived],
   ['Launch review','Review the launch checklist','Coordinate launch reviews',true]);
  await refuse(grant,'rename',{channel,name:'Archived rename',version:archived.channel.version},'restricted_action');

  const history=(await call('/api/team/audit?scope='+channel,'GET',undefined,ownerCookie)).items;
  const managed=history.filter(row=>row.kind.startsWith('notification-app.channel.'));
  assert.deepEqual(managed.map(row=>row.kind).sort(),
   ['archive','create','invite','rename','setPurpose','setTopic'].map(action=>'notification-app.channel.'+action).sort());
  for(const row of managed){
   assert.equal(row.actor,installer.user.id);
   assert.equal(row.service,'notification-app:'+grant.id);
   assert.equal(row.actorName,'Channel installer');
   assert.ok(row.reason.includes('Launch coordinator'));
   assert.equal(row.outcome,'confirmed');
  }

  const replacement=await approve('Launch coordinator',true);
  await refuse(grant,'create',{name:'Rotated app channel'},'invalid_auth');
  await refuse(replacement,'rename',{channel,name:'Previous approval channel',version:archived.channel.version},'channel_not_found');
  const open=await request(replacement,'create',{name:'Next launch'});
  assert.equal(open.ok,true,open.error);
  const anchorDetails=await call('/api/channels/'+anchor.id+'/details','GET',undefined,ownerCookie);
  const retired=await request(replacement,'archive',{channel:anchor.id,version:anchorDetails.version});
  assert.equal(retired.channel?.is_archived,true);
  await refuse(replacement,'create',{name:'Archived approval'},'restricted_action');
  await refuse(replacement,'rename',{channel:open.channel.id,name:'Archived approval',version:open.channel.version},'restricted_action');
  await call('/api/notification-apps/'+replacement.id+'/revoke','POST',{},ownerCookie);
  await refuse(replacement,'create',{name:'Revoked app channel'},'invalid_auth');
  await refuse(replacement,'rename',{channel:open.channel.id,name:'Revoked rename',version:open.channel.version},'invalid_auth');
  assert.equal((await details(member.cookie)).name,'Launch review');
 }finally{await app.close()}
});

test('NOOK-100 channel credentials, channels and invited identities belong to one installation',{timeout:90_000},async t=>{
 const workspace=async()=>{
  const worker=await installation(()=>assert.fail('Channel management makes no outbound call'));
  t.after(()=>worker.close());
  const room=await worker.call('/api/conversations','POST',{name:'Company news',kind:'private'},worker.ownerCookie);
  const {approvals}=await worker.call('/api/notification-apps','POST',{name:'Coordinator',channels:[room.id],channelManagement:true},worker.ownerCookie);
  return {worker,room,approval:approvals[0]};
 };
 const first=await workspace(),second=await workspace();
 for(const [local,foreign] of [[first,second],[second,first]]){
  const before=await snapshot(local.worker.db);
  for(const [approval,method,input,error] of [
   [foreign.approval,'create',{name:'Company news'},'invalid_auth'],
   [local.approval,'info',{channel:foreign.room.id},'channel_not_found'],
   [local.approval,'invite',{channel:local.room.id,users:foreign.worker.owner.id},'restricted_action'],
  ]){
   const response=await local.worker.raw('/api/slack/conversations.'+method,'POST',input,'',{authorization:'Bearer '+approval.token});
   assert.equal(response.status,200);
   assert.deepEqual(await response.json(),{ok:false,error});
  }
  assert.deepEqual(await snapshot(local.worker.db),before);
 }
});
