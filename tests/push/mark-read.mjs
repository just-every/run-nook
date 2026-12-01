import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {world} from './world.mjs';

export async function notificationReadJourney(t){
 const {app,context}=await world(t);
 let browser;
 try{
  const {call,origin,member,sender,ownerCookie,device,register,room,send,delivered}=context;
  const second=await app.signIn('recipient@example.test');
  assert.equal(second.user.id,member.user.id);
  assert.ok(second.cookie!==member.cookie);
  const secondDevice=await register(second,'second session');
  await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'});
  browser=await chromium.launch({channel:'chromium',headless:true,args:['--use-mock-keychain','--password-store=basic']});
  const clients=await Promise.all([[member,device],[second,secondDevice]].map(async ([person,subscription])=>{
   const browserContext=await browser.newContext({permissions:['notifications']});
   const [name,...value]=person.cookie.split('=');
   await browserContext.addCookies([{name,value:value.join('='),url:origin}]);
   const page=await browserContext.newPage();
   await page.goto(origin+'/app?view=unreads');
   await page.locator('.nook-app[data-live-connected="true"]').waitFor();
   await page.evaluate(async()=>{await navigator.serviceWorker.ready});
   const [worker]=browserContext.serviceWorkers();
   await worker.evaluate(()=>{
    // Headless Chrome has no launcher. Observe the real worker's badging calls.
    self.navigator.setAppBadge=async count=>{self.testBadge=count};
    self.navigator.clearAppBadge=async()=>{self.testBadge=0};
   });
   return {page,worker,endpoint:subscription.subscription.endpoint};
  }));
  const display=async (message,badge,folded=false)=>{
   const packets=await delivered(message,2);
   assert.equal(packets.length,2);
   await Promise.all(clients.map(async ({worker,endpoint,page})=>{
    const {value}=packets.find(packet=>packet.endpoint===endpoint);
    if(folded)assert.match(value.body,/\(\+1 more\)$/);
    await worker.evaluate(async payload=>{
     const event=new PushEvent('push',{data:JSON.stringify(payload)});
     let lifetime;
     Object.defineProperty(event,'waitUntil',{value:promise=>{lifetime=promise}});
     self.dispatchEvent(event);
     await lifetime;
    },value);
    await expect.poll(()=>worker.evaluate(async()=>({
     badge:self.testBadge,
     action:(await self.registration.getNotifications())[0]?.actions[0]?.title,
    }))).toEqual({badge,action:'Mark as read'});
    await expect(page.getByText(message.body,{exact:true})).toBeVisible();
   }));
   return packets[0].value;
  };
  const click=async()=>{
   await clients[0].worker.evaluate(async()=>{
    const [notification]=await self.registration.getNotifications();
    const event=new NotificationEvent('notificationclick',{notification,action:'mark-read'});
    let lifetime;
    Object.defineProperty(event,'waitUntil',{value:promise=>{lifetime=promise}});
    self.dispatchEvent(event);
    await lifetime;
   });
  };
  const assertRead=async (message,later,badge)=>{
   await Promise.all(clients.map(async ({worker,page})=>{
    await expect.poll(()=>worker.evaluate(async()=>({
     badge:self.testBadge,notices:(await self.registration.getNotifications()).length,
    }))).toEqual({badge,notices:0});
    await expect(page.getByText(message.body,{exact:true})).toHaveCount(0);
    if(later)await expect(page.getByText(later.body,{exact:true})).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get('view'),'unreads','marking read leaves the open page in place');
   }));
  };
  const mentions=[member.user.id],path='/api/devices/mark-read';
  const unread=async conversation=>(await call('/api/unreads?conversation='+conversation.id,'GET',undefined,second.cookie)).items.map(item=>item.id);
  const soloChannel=await room('Clear the last unread alert');
  const solo=await send(soloChannel,{body:'The only unread alert',mentions});
  await display(solo,1);
  await click();
  await assertRead(solo,null,0);
  assert.deepEqual(await unread(soloChannel),[]);

  const channel=await room('Read from a Web Push notice');
  const message=await send(channel,{body:'The message shown in the channel alert',mentions});
  const later=await send(channel,{body:'A later channel message in the same alert',mentions});
  const notice=await display(message,2,true);
  const action={delivery:notice.ids[0],message:message.id};
  await call(path,'POST',action,'',401);
  await call(path,'POST',action,sender.cookie,404); // In the channel, outside the notification audience.
  await call(path,'POST',action,member.cookie,403,{origin:'https://elsewhere.example.test'});
  await call(path,'POST',{...action,message:later.id},member.cookie,404);
  assert.deepEqual(await unread(channel),[message.id,later.id]);
  await click();
  await assertRead(message,later,1);
  assert.deepEqual(await unread(channel),[later.id]);
  assert.deepEqual(await call(path,'POST',action,second.cookie),{active:[],badge:1});

  const threaded=await room('Read a reply from Web Push');
  const root=await send(threaded,{body:'Thread root'});
  const outside=await send(threaded,{body:'An unread message outside the thread'});
  const reply=await send(threaded,{body:'The reply shown in the thread alert',parent:root.id,mentions});
  const nextReply=await send(threaded,{body:'A later reply in the same alert',parent:root.id,mentions});
  await display(reply,3,true);
  await click();
  await assertRead(reply,nextReply,2);
  assert.deepEqual(await unread(threaded),[outside.id,nextReply.id]);

  const revoked=await room('Revoked push access');
  const stale=await send(revoked,{body:'An alert from before channel access was revoked',mentions});
  const staleNotice=await display(stale,3);
  const membership='/api/conversations/'+revoked.id+'/members';
  await call(membership,'POST',{user:member.user.id,remove:true},ownerCookie);
  await call(path,'POST',{delivery:staleNotice.ids[0],message:stale.id},member.cookie,403);
  await call(membership,'POST',{user:member.user.id},ownerCookie);
  assert.deepEqual(await unread(revoked),[stale.id],'the refused action left the message unread');
 }finally{
  await browser?.close();
  await app.close();
 }
}
