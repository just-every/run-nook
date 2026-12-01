import {test} from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {createPortability,readArchive} from '@runeditrun/rer/modules/portability';
import {productPolicy} from '../src/platform/portability-policy.mjs';
import {browserWidths,evidenceDirectory} from './browser-support.mjs';
import {migrationHistory} from './migration-history.mjs';
import {installation} from './push/fixture.mjs';
import {subscriber} from './push/packet.mjs';

test('NOOK-099 installed app direct messages stay private and obey recipient controls',{timeout:120_000},async()=>{
 const app=await installation(undefined,{workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}});
 const {call,raw,ownerCookie,origin,db}=app;
 let restored;
 try{
  const room=await call('/api/conversations','POST',{name:'Build dispatch',kind:'private'},ownerCookie);
  const member=await app.invite('BuildMember',room.id),other=await app.invite('BuildPeer',room.id),guest=await app.invite('BuildGuest',room.id,'guest');
  const approval={name:'Build Clerk',publisher:'Local Build Tools',channels:[room.id],directMessages:true,messageReads:true};
  const approve=async fields=>(await call('/api/notification-apps','POST',fields,ownerCookie)).approvals[0];
  const installed=await approve(approval),plain=await approve({name:'Channel app',channels:[room.id],messageReads:true});
  const another=await approve({name:'Other Build App',publisher:'Local Build Tools',channels:[room.id],directMessages:true});
  const web=(app,method,body)=>call('/api/slack/'+method,'POST',body,'',200,{authorization:'Bearer '+app.token});
  const open=(app,user=member.user.id)=>web(app,'conversations.open',{users:user});
  const post=(app,channel,text)=>web(app,'chat.postMessage',{channel,text});
  const history=(app,channel)=>web(app,'conversations.history',{channel});
  const rooms=person=>call('/api/conversations','GET',undefined,person.cookie);
  const missing={ok:false,error:'channel_not_found'},blocked={ok:false,error:'messages_tab_disabled'};
  await call('/api/notification-apps','POST',approval,member.cookie,403);
  await call('/api/notification-apps','POST',{...approval,publisher:''},ownerCookie,400);
  assert.deepEqual(await open(plain),{ok:false,error:'missing_scope',needed:'im:write',provided:''});
  assert.deepEqual(await open(installed,guest.user.id),missing);
  assert.deepEqual(await open(installed,crypto.randomUUID()),missing);

  const [first,repeat]=await Promise.all([open(installed),open(installed)]);
  assert.equal(first.ok,true);
  assert.deepEqual(repeat,first);
  const dm=first.channel.id,conversation='/api/conversations/'+dm,control='/api/notification-app-dms/'+dm;
  assert.deepEqual(await open(installed),first);
  const forOther=await open(installed,other.user.id),forOtherApp=await open(another);
  assert.ok(forOther.ok&&forOtherApp.ok);
  assert.equal(new Set([dm,forOther.channel.id,forOtherApp.channel.id]).size,3);
  assert.deepEqual(await history(another,forOtherApp.channel.id),{ok:false,error:'missing_scope',needed:'im:history',provided:''});

  const mine=(await rooms(member)).filter(row=>row.name===approval.name);
  assert.equal(mine.length,1);
  assert.equal(mine[0].id,dm);
  assert.equal(mine[0].kind,'dm');
  assert.deepEqual(mine[0].app,{publisher:approval.publisher,blocked:false});
  assert.ok(!(await rooms(other)).some(row=>row.id===dm));
  await call(conversation+'/messages','GET',undefined,ownerCookie,403);
  await call(control,'PATCH',{blocked:true},other.cookie,404);
  await call(control,'PATCH',{blocked:true},ownerCookie,404);

  await call('/api/notify','PATCH',{push:{direct:true}},member.cookie);
  await call('/api/devices','POST',{transport:'webpush',subscription:subscriber('app-dm-review').subscription},member.cookie);
  await call('/api/settings','PATCH',{dndUntil:Date.now()+3600_000},member.cookie);
  const sent=await post(installed,dm,'Build 42 is ready for review.');
  assert.equal(sent.ok,true);
  const alert=()=>db.prepare("SELECT state,error FROM nook_notify_queue WHERE channel='push' AND user=? AND message=?").bind(member.user.id,sent.ts).first();
  assert.deepEqual(await alert(),{state:'pending',error:null});
  await call(control,'PATCH',{blocked:true},member.cookie);
  await call(control,'PATCH',{blocked:false},member.cookie);
  assert.deepEqual(await alert(),{state:'cancelled',error:'app-blocked'});
  const [native]=await call(conversation+'/messages','GET',undefined,member.cookie);
  assert.deepEqual([native.id,native.author,native.authorName,native.app],[sent.ts,installed.id,approval.name,1]);
  const audit=(await call('/api/team/audit?kind=notification-app.write','GET',undefined,ownerCookie)).items;
  assert.ok(audit.some(row=>row.scopeKind==='dm'&&row.service==='notification-app:'+installed.id));
  assert.ok(!JSON.stringify(audit).includes(native.id),'administrative audit omits private message IDs');
  const memberReply=await call(conversation+'/messages','POST',{body:'I will review it today.',intent:crypto.randomUUID(),parent:native.id},member.cookie);
  const thread=await web(installed,'conversations.replies',{channel:dm,ts:native.id});
  assert.deepEqual(thread.messages.map(message=>message.ts),[native.id,memberReply.id]);

  const humanDm=await call('/api/conversations','POST',{name:'Human DM',kind:'dm',participants:[other.user.id]},member.cookie);
  const group=await call('/api/conversations','POST',{name:'Group DM',kind:'dm',participants:[other.user.id,app.owner.id]},member.cookie);
  const privateRoom=await call('/api/conversations','POST',{name:'A different private channel',kind:'private'},ownerCookie);
  await call('/api/conversations/'+humanDm.id+'/messages','POST',{body:'Human-only note',intent:crypto.randomUUID()},member.cookie);
  for(const channel of [humanDm.id,group.id,privateRoom.id,forOtherApp.channel.id,crypto.randomUUID()]){
   assert.deepEqual(await history(installed,channel),missing);
   assert.deepEqual(await post(installed,channel,'Out of scope'),missing);
  }
  assert.deepEqual(await history(plain,dm),missing);
  assert.deepEqual(await history(another,dm),missing);
  await call(conversation+'/messages','GET',undefined,'',404,{authorization:'Bearer '+installed.token});

  async function blockJourney(toggle){
   await toggle(true);
   assert.deepEqual(await open(installed),blocked);
   assert.deepEqual(await history(installed,dm),blocked);
   assert.deepEqual(await post(installed,dm,'Do not deliver this.'),blocked);
   await call('/api/notification-destinations/'+dm+'/messages','POST',{body:'Also blocked'},'',403,{authorization:'Bearer '+installed.token,'idempotency-key':'blocked'});
   assert.equal((await call(conversation+'/messages','GET',undefined,member.cookie)).length,2);
   assert.equal((await post(installed,forOther.channel.id,'Build for another member.')).ok,true);
   await toggle(false);
   assert.deepEqual(await open(installed),first);
  }
  if(process.env.NOOK_SKIP_BROWSER){
   await call(conversation+'/preferences','PATCH',{muted:true},member.cookie);
   await blockJourney(value=>call(control,'PATCH',{blocked:value},member.cookie));
  }else{
   const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'});
   assert.equal(setup.status,303);
   await browserWidths(async(width,launch)=>{
    if(width===1440){
     const owner=await launch({cookie:ownerCookie,origin});
     try{
      await owner.page.goto(origin+'/app?view=team');
      const panel=owner.page.getByRole('region',{name:'Notification apps',exact:true});
      await panel.getByLabel('App name',{exact:true}).fill('Browser Approved App');
      await panel.getByRole('checkbox',{name:'#'+room.name,exact:true}).check();
      await panel.getByRole('checkbox',{name:'Open and send direct messages (im:write)',exact:true}).check();
      await expect(panel.getByRole('button',{name:'Approve app',exact:true})).toBeDisabled();
      await panel.getByLabel('App publisher',{exact:true}).fill('Local Browser Publisher');
      await panel.getByRole('checkbox',{name:/Read messages in approved channels and in the app/}).check();
      await panel.getByRole('button',{name:'Approve app',exact:true}).click();
      await expect(panel.getByText('Local Browser Publisher · Direct messages (im:write)',{exact:true})).toBeVisible();
     }finally{await owner.close()}
    }
    const {page,close}=await launch({...member,origin});
    try{
     await page.goto(origin+'/app');
     if(width===390)await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Channels',exact:true}).click();
     await page.getByRole('button',{name:/^Build Clerk App/}).first().click();
     await expect(page.getByRole('heading',{name:approval.name,exact:true})).toBeVisible();
     await expect(page.getByText('App · '+approval.publisher,{exact:true})).toBeVisible();
     await expect(page.getByText('Build 42 is ready for review.',{exact:true})).toBeVisible();
     const option=async name=>{
      await page.getByLabel('Conversation options',{exact:true}).click();
      await page.getByRole('button',{name,exact:true}).click();
     };
     if(width===1440)await option('Mute conversation');
     await blockJourney(async value=>{
      await option(value?'Block app':'Unblock app');
      await expect(page.getByText('App · '+approval.publisher+(value?' · Blocked':''),{exact:true})).toBeVisible();
     });
    }finally{await close()}
   },evidenceDirectory('notification-app-dms'));
  }
  assert.equal((await call(conversation+'/preferences','GET',undefined,member.cookie)).muted,true);
  const resumed=await post(installed,dm,'Build 43 is ready.');
  assert.equal(resumed.ok,true);
  assert.ok((await call(conversation+'/messages','GET',undefined,member.cookie)).some(message=>message.id===resumed.ts));

  await call(control,'PATCH',{blocked:true},member.cookie);
  await call('/api/notification-apps','POST',{...approval,publisher:'Different Publisher'},ownerCookie,409);
  assert.deepEqual(await open(installed),blocked,'a publisher change neither takes over nor unblocks the original DM');
  await call(control,'PATCH',{blocked:false},member.cookie);
  const replacement=await approve(approval);
  assert.deepEqual(await open(installed),{ok:false,error:'invalid_auth'});
  assert.deepEqual(await open(replacement),first);
  await call(control,'PATCH',{blocked:true},member.cookie);
  assert.deepEqual(await open(replacement),blocked);
  await call(control,'PATCH',{blocked:false},member.cookie);
  assert.equal((await post(replacement,dm,'Build 44 is ready.')).message.bot_id,native.author);
  await call('/api/notification-apps/'+replacement.id+'/revoke','POST',{},ownerCookie);
  assert.deepEqual(await history(replacement,dm),{ok:false,error:'invalid_auth'});
  assert.equal((await raw(conversation+'/messages','GET',undefined,member.cookie)).status,200);

  const installerEmail='app-installer@example.test';
  await call('/api/team/invitations','POST',{email:installerEmail,role:'admin',mode:'member',scopes:[room.id]},ownerCookie);
  await call('/auth/invite','POST',{email:installerEmail,displayName:'App installer',role:'admin'},ownerCookie,202);
  const installer=await app.signIn(installerEmail);
  const delegated=(await call('/api/notification-apps','POST',approval,installer.cookie)).approvals[0];
  assert.deepEqual(await open(delegated),first);
  await call('/api/conversations/'+room.id+'/members','POST',{user:installer.user.id,remove:true},ownerCookie);
  assert.deepEqual(await open(delegated),missing);
  assert.deepEqual(await history(delegated,dm),missing);
  assert.deepEqual(await post(delegated,dm,'Former installer has lost access.'),missing);

  await call(control,'PATCH',{blocked:true},member.cookie);
  const service=await createPortability({db:app.db,buckets:{FILES:await app.mf.getR2Bucket('FILES')},policy:await productPolicy(app.db)});
  const exportId=await service.exports.create(),archive=[];
  try{
   while((await service.exports.advance(exportId,{maxParts:16})).phase==='building'){}
   for await(const record of readArchive(await service.exports.download(exportId)))archive.push(record);
  }finally{await service.exports.abort(exportId)}
  restored=await installation(undefined,{bootstrap:false});
  const policy=await productPolicy(restored.db);
  const importer=await createPortability({db:restored.db,buckets:{FILES:await restored.mf.getR2Bucket('FILES')},policy,migrations:migrationHistory(policy)});
  const importId=await importer.imports.create(archive[0]);
  for(const record of archive)if(record.kind==='part')await importer.imports.uploadPart(importId,record.index,record);
  await importer.imports.finalize(importId,{contentHash:archive.at(-1).contentHash,archiveHash:archive.at(-1).archiveHash});
  for(const [table,key,value] of [['nook_notification_dms','conversation',dm],['nook_messages','id',native.id],['nook_preferences','conversation',dm],['nook_notification_apps','id',replacement.id]]){
   const query=`SELECT * FROM ${table} WHERE ${key}=?`;
   assert.deepEqual((await restored.db.prepare(query).bind(value).all()).results,(await db.prepare(query).bind(value).all()).results,table+' restores every field');
  }
  assert.equal((await restored.db.prepare('SELECT state FROM nook_notification_apps WHERE id=?').bind(delegated.id).first()).state,'reissue');
  assert.ok(!archive[0].tables.some(table=>['nook_notification_capabilities','nook_notification_secrets'].includes(table.name)));
  assert.deepEqual(await restored.call('/api/slack/conversations.history','POST',{channel:dm},'',200,{authorization:'Bearer '+delegated.token}),{ok:false,error:'invalid_auth'});
 }finally{await restored?.close();await app.close()}
});
