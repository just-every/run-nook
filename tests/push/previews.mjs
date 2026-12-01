import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {subscriber} from './packet.mjs';
import {world} from './world.mjs';

const policy='/api/team/push-preview-policy',devicePreview='/api/devices/preview';

async function openYou(browser,origin,person,width,device){
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width,height:900}});
 if(device)await context.addInitScript(({subscription})=>{
  // Supply only the browser's subscription machinery. The page still
  // registers and saves the choice through the authenticated Worker.
  let subscribed=null;
  const registration={pushManager:{
   getSubscription:async()=>subscribed,
   subscribe:async()=>subscribed={expirationTime:null,options:{},toJSON:()=>subscription},
  }};
  Object.defineProperty(window,'PushManager',{value:class {}});
  Object.defineProperty(Notification,'permission',{value:'granted'});
  Object.defineProperty(navigator,'serviceWorker',{value:Object.assign(new EventTarget(),{
   register:async()=>registration,getRegistration:async()=>registration,ready:Promise.resolve(registration),
  })});
 },{subscription:device.subscription});
 const [name,...value]=person.cookie.split('=');
 await context.addCookies([{name,value:value.join('='),url:origin}]);
 const page=await context.newPage();
 await page.goto(origin+'/app?view=you');
 return page;
}

export async function previewJourney(t){
 const {app,context}=await world(t);
 const {call,origin,member,sender,device,ownerCookie,register,recipients,room,send,rows,delivered,received}=context;
 try{
  const senderOnly=await register(member,'sender browser'),generic=subscriber('generic-browser');
  recipients.set(generic.subscription.endpoint,generic);
  assert.equal(device.preview,'full','new browser subscriptions default to full');
  await call(devicePreview,'PATCH',{id:device.id,preview:'generic'},'',401);
  await call(devicePreview,'PATCH',{id:device.id,preview:'generic'},ownerCookie,404);
  await call(devicePreview,'PATCH',{id:device.id,preview:'unknown'},member.cookie,400);
  await call(policy,'PATCH',{scope:'private',level:'generic'},member.cookie,403);
  await call(policy,'PATCH',{scope:'channel',level:'generic'},ownerCookie,400);
  await call(policy,'PATCH',{scope:'private',level:'unknown'},ownerCookie,400);
  await call(devicePreview,'PATCH',{id:senderOnly.id,preview:'sender'},member.cookie);
  const renewed=await call('/api/devices','POST',{transport:'webpush',subscription:senderOnly.subscription,preview:'full'},member.cookie);
  assert.equal(renewed.id,senderOnly.id);
  assert.equal(renewed.preview,'sender','reconciliation preserves the stored browser choice');

  const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'});
  assert.equal(setup.status,303);
  const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
  try{
   const memberPage=await openYou(browser,origin,member,390,generic);
   const selector=memberPage.getByLabel('Notification preview on this browser',{exact:true});
   await memberPage.getByRole('button',{name:'Enable push on this device'}).click();
   await expect(selector).toHaveValue('full');
   const devices=()=>call('/api/devices','GET',undefined,member.cookie);
   const genericDevice=(await devices()).devices.find(d=>d.id!==device.id&&d.id!==senderOnly.id);
   assert.equal(genericDevice.preview,'full','the first browser opt-in saves a full preview');
   await selector.selectOption('generic');
   await expect(selector).toHaveValue('generic');
   await expect(memberPage.getByRole('group',{name:'Workspace push preview limits'})).toHaveCount(0);
   await memberPage.reload();
   await expect(selector).toHaveValue('generic');
   assert.deepEqual(Object.fromEntries((await devices()).devices.map(d=>[d.id,d.preview])),
    {[device.id]:'full',[senderOnly.id]:'sender',[genericDevice.id]:'generic'});
   await memberPage.context().close();

   const ownerPage=await openYou(browser,origin,{cookie:ownerCookie},1440);
   const caps=ownerPage.getByRole('group',{name:'Workspace push preview limits'});
   const dmCap=caps.getByLabel('Direct messages'),privateCap=caps.getByLabel('Private channels');
   await expect(dmCap).toHaveValue('full');
   await expect(privateCap).toHaveValue('full');

   const hold=()=>call('/api/settings','PATCH',{dndUntil:Date.now()+60_000},member.cookie);
   const release=()=>call('/api/settings','PATCH',{dndUntil:null},member.cookie);
   const alerts=async message=>Object.fromEntries((await delivered(message,3)).map(({endpoint,value})=>[endpoint,value]));
   const pick=(notifications,target)=>notifications[target.subscription.endpoint];
   const firstRoom=await room('Preview revisions');
   const revokedRoom=await room('Revoked preview access');
   await hold();
   const first=await send(firstRoom,{body:'Original wording removed before delivery',mentions:[member.user.id]});
   const deleted=await send(firstRoom,{body:'Deleted before delivery',mentions:[member.user.id]});
   const revoked=await send(revokedRoom,{body:'Membership ended before delivery',mentions:[member.user.id]});
   assert.equal((await rows(deleted)).length,3);
   assert.equal((await rows(revoked)).length,3);
   const excerpt='Latest permitted wording '+ '🧪'.repeat(135);
   const latest=await call('/api/messages/'+first.id,'PATCH',{body:excerpt+' hidden after the limit',version:first.version},sender.cookie);
   assert.equal(latest.version,first.version+1);
   assert.equal([...excerpt].length,160);
   await call('/api/messages/'+deleted.id,'PATCH',{delete:true,version:deleted.version},sender.cookie);
   await call(`/api/conversations/${revokedRoom.id}/members`,'POST',{user:member.user.id,remove:true},ownerCookie);
   assert.deepEqual(await rows(deleted),[]);
   assert.deepEqual((await rows(revoked)).map(row=>row.state),['cancelled','cancelled','cancelled']);
   await release();
   const firstPackets=await alerts(first);
   assert.equal(Object.keys(firstPackets).length,3);
   assert.equal(pick(firstPackets,device).body,'sender mentioned you in #Preview revisions\n'+excerpt);
   assert.equal(pick(firstPackets,senderOnly).body,'sender in #Preview revisions');
   assert.equal(pick(firstPackets,generic).body,'New message in Nook');
   assert.doesNotMatch(JSON.stringify(pick(firstPackets,generic)),/sender|Preview revisions|Latest permitted wording/);
   assert.doesNotMatch(JSON.stringify(firstPackets),/Original wording|hidden after the limit/);

   const privateRoom=await room('Capped private room');
   await hold();
   const pending=await send(privateRoom,{body:'Private text under the new cap',mentions:[member.user.id]});
   assert.deepEqual((await rows(pending)).map(row=>row.state),['pending','pending','pending']);
   await privateCap.selectOption('sender');
   await expect(privateCap).toHaveValue('sender');
   await release();
   const capped=await alerts(pending);
   assert.equal(pick(capped,device).body,'sender in #Capped private room');
   assert.equal(pick(capped,senderOnly).body,'sender in #Capped private room');
   assert.equal(pick(capped,generic).body,'New message in Nook','member can choose a stricter level than the cap');
   assert.doesNotMatch(JSON.stringify(capped),/Private text under the new cap/);

   const dm=await room('Capped DM','dm'),publicRoom=await room('Public previews','channel');
   await dmCap.selectOption('generic');
   await expect(dmCap).toHaveValue('generic');
   await expect(privateCap).toHaveValue('sender');
   const direct=await send(dm,{body:'DM text under its separate cap'});
   const publicMessage=await send(publicRoom,{body:'Public text stays full',mentions:[member.user.id]});
   const dmPackets=await alerts(direct),publicPackets=await alerts(publicMessage);
   assert.deepEqual(Object.values(dmPackets).map(value=>value.body),Array(3).fill('New message in Nook'));
   assert.doesNotMatch(JSON.stringify(dmPackets),/sender|Capped DM|DM text/);
   assert.equal(pick(publicPackets,device).body,'sender mentioned you in #Public previews\nPublic text stays full');
   assert.equal(pick(publicPackets,senderOnly).body,'sender in #Public previews');
   assert.equal(pick(publicPackets,generic).body,'New message in Nook');
   assert.ok(received.every(({value})=>![deleted.id,revoked.id].includes(new URL(value.url).searchParams.get('focus'))),
    'deleted and revoked messages never reached a browser');
  }finally{await browser.close()}
 }finally{await app.close()}
}
