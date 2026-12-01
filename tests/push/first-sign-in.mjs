import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {installation,until} from './fixture.mjs';
import {subscriber,packet} from './packet.mjs';

export async function firstSignIn(){
 const recipient=subscriber('first-sign-in'),received=[];
 let publicKey,edgeError,browser;
 const app=await installation(async request=>{
  try{
   assert.equal(request.url,recipient.subscription.endpoint);
   received.push(await packet(request,recipient,publicKey));
   return new Response(null,{status:201});
  }catch(error){edgeError=error;throw error}
 },{workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}});
 try{
  const {call,origin,ownerCookie,invite}=app;
  const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'});
  assert.equal(setup.status,303);
  const room=await call('/api/conversations','POST',{name:'Launch alerts',kind:'channel'},ownerCookie);
  const defaults=await call('/api/team/notification-defaults','GET',undefined,ownerCookie);
  const push={...defaults.push,threads:false};
  await call('/api/team/notification-defaults','PATCH',{version:defaults.version,push,channels:[],awayEmail:false},ownerCookie);
  const member=await invite('new-push-member',room.id);
  // Seed only the personal keyword; every push preference comes from admission.
  await call('/api/notify','PATCH',{keywords:['invoice']},member.cookie);
  publicKey=(await call('/api/devices','GET',undefined,member.cookie)).publicKey;

  // The bundled headless shell lacks the service worker's BadgeService.
  browser=await chromium.launch({channel:'chromium',headless:true,args:['--use-mock-keychain','--password-store=basic']});
  const context=await browser.newContext();
  const [name,value]=member.cookie.split('=');
  await context.addCookies([{name,value,url:origin}]);
  let permissionRequests=0;
  await context.exposeBinding('allowFixtureNotifications',async(_source,active)=>{
   assert.equal(active,true,'permission requested from a user gesture');
   permissionRequests++;
   await context.grantPermissions(['notifications'],{origin});
  });
  // Replace only the browser vendor subscription and consent dialog. The app
  // registers through its ordinary API and uses its own service worker.
  await context.addInitScript(subscription=>{
   const requestPermission=Notification.requestPermission.bind(Notification);
   Notification.requestPermission=async()=>{
    await window.allowFixtureNotifications(navigator.userActivation.isActive);
    return requestPermission();
   };
   let current=null;
   PushManager.prototype.getSubscription=async()=>current;
   PushManager.prototype.subscribe=async options=>{
    if(Notification.permission!=='granted'||!options.userVisibleOnly)throw new Error('Browser permission required');
    current={expirationTime:null,options,toJSON:()=>subscription,unsubscribe:async()=>{current=null;return true}};
    return current;
   };
  },recipient.subscription);
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  let registrationId;
  cdp.on('ServiceWorker.workerRegistrationUpdated',({registrations})=>{
   registrationId=registrations.find(r=>r.scopeURL===origin+'/'&&!r.isDeleted)?.registrationId??registrationId;
  });
  await cdp.send('ServiceWorker.enable');
  await page.goto(origin+'/app');
  const offer=page.getByRole('region',{name:'Push notification offer'});
  await expect(offer).toBeVisible();
  assert.equal(permissionRequests,0,'loading the workspace never requests permission');
  await expect(page.getByRole('region',{name:'Email notification offer'})).toContainText('Email is off.');
  await offer.getByRole('button',{name:'Enable push on this device'}).click();
  await expect(offer).toHaveCount(0);
  assert.equal(permissionRequests,1);
  assert.equal(new URL(page.url()).searchParams.get('view')==='you',false);
  const notify=await call('/api/notify','GET',undefined,member.cookie);
  assert.equal(notify.pushOffer,false);
  assert.equal(notify.awayEmail,false);
  for(const [key,value] of Object.entries(push))assert.equal(notify.push[key],value,key+' keeps the workspace default');
  const devices=await call('/api/devices','GET',undefined,member.cookie);
  assert.equal(devices.devices.filter(d=>d.transport==='webpush').length,1);

  const dm=await call('/api/conversations','POST',{name:'First-sign-in DM',kind:'dm',participants:[member.user.id]},ownerCookie);
  const keywordRoom=await call('/api/conversations','POST',{name:'Billing alerts',kind:'private',participants:[member.user.id]},ownerCookie);
  const send=async(conversation,input)=>{
   const path=`/api/conversations/${conversation.id}/messages`,body={intent:crypto.randomUUID(),...input};
   const message=await call(path,'POST',body,ownerCookie);
   assert.equal((await call(path,'POST',body,ownerCookie)).id,message.id,'retry is idempotent');
   return message.id;
  };
  const messages=new Map([
   [await send(dm,{body:'Hello from a DM'}),/sent a message in a direct conversation/],
   [await send(room,{body:'Please review the launch plan',mentions:[member.user.id]}),/mentioned you in #Launch alerts/],
   [await send(keywordRoom,{body:'Can you check this invoice?'}),/one of your keywords in #Billing alerts/],
  ]);
  await until(async()=>{
   if(edgeError)throw edgeError;
   const {alerts}=await call('/api/devices','GET',undefined,member.cookie);
   return alerts.filter(alert=>alert.channel==='push'&&alert.state==='sent').length===messages.size;
  },'alarm delivers the new member’s alerts');
  assert.equal(received.length,messages.size,'one encrypted packet per message');
  assert.ok(registrationId,'the browser registered the workspace service worker');
  for(const payload of received){
   const id=new URL(payload.url).searchParams.get('focus');
   assert.ok(messages.has(id),'each packet targets a different expected message');
   assert.match(payload.body,messages.get(id));
   messages.delete(id);
   // Play the decrypted vendor payload into the real browser push event.
   await cdp.send('ServiceWorker.deliverPushMessage',{origin,registrationId,data:JSON.stringify(payload)});
  }
  assert.equal(messages.size,0);
  await expect.poll(()=>page.evaluate(async()=>{
   const registration=await navigator.serviceWorker.ready;
   return (await registration.getNotifications()).map(notice=>notice.data.url).sort();
  })).toEqual(received.map(payload=>payload.url).sort());
  await page.reload();
  await expect(offer).toHaveCount(0);
  assert.equal(permissionRequests,1);

  const updated=await call('/api/team/notification-defaults','GET',undefined,ownerCookie);
  await call('/api/team/notification-defaults','PATCH',{version:updated.version,push,channels:[],awayEmail:true},ownerCookie);
  const other=await invite('new-push-skip',room.id),skipContext=await browser.newContext();
  const [otherName,otherValue]=other.cookie.split('=');
  await skipContext.addCookies([{name:otherName,value:otherValue,url:origin}]);
  const skipPage=await skipContext.newPage();
  await skipPage.goto(origin+'/app');
  const skipOffer=skipPage.getByRole('region',{name:'Push notification offer'});
  await expect(skipOffer).toBeVisible();
  await expect(skipPage.getByRole('region',{name:'Email notification offer'})).toHaveCount(0);
  await skipOffer.getByRole('button',{name:'Skip for now'}).click();
  await expect(skipOffer).toHaveCount(0);
  await skipPage.reload();
  await expect(skipOffer).toHaveCount(0);
  const skipped=await call('/api/notify','GET',undefined,other.cookie);
  assert.equal(skipped.pushOffer,false);
  assert.equal(skipped.awayEmail,true);
  assert.equal((await call('/api/devices','GET',undefined,other.cookie)).devices.some(d=>d.transport==='webpush'),false);
 }finally{
  await browser?.close();
  await app.close();
 }
}
