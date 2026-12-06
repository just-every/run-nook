import assert from 'node:assert/strict';
import {deliveries} from './retention.mjs';
import {until} from './fixture.mjs';
import {deliveryBrowser} from './delivery-browser.mjs';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// The recipient's desktop and phone, with the heartbeat and delivery helpers both
// the ordered journey and the real-clock shard use.
async function desk(c){
 const {call,db,member,device,received,rows,register}=c;
 const phone=await register(member,'Ana’s phone',undefined,'mobile'),page=crypto.randomUUID();
 const beat=(visible=true,lastInputAt=Date.now(),cookie=member.cookie,id=device.id)=>call('/api/devices/presence','POST',{id,page,visible,lastInputAt},cookie);
 const phoneRow=async message=>(await rows(message)).find(r=>r.device===phone.id);
 const complete=async message=>{try{return await until(async()=>(await rows(message)).every(r=>['sent','folded'].includes(r.state)),'both devices delivered '+message.id)}catch(error){console.error('Delivery rows',await rows(message));console.error('Presence',(await db.prepare('SELECT * FROM nook_push_presence').all()).results);throw error}};
 const count=message=>received.filter(r=>new URL(r.value.url).searchParams.get('focus')===message.id);
 return {phone,page,beat,phoneRow,complete,count};
}

// The chosen mobile delay runs on the real clock, through the real Durable Object
// alarm. The browser proof, when asked for, runs inside the waiting window.
async function mobileDelay(c,{phone,beat,phoneRow,count},minutes,browser){
 const {call,member,room,send,read}=c;
 // The desktop keeps the client's 15-second heartbeat until it hides, and hides only once a delivery run has
 // recorded it active past this moment. On a slow runner a single beat lapses after its 45-second presence
 // window, or delivery runs lag the beats, and the five-minute delay would start before the hide.
 let beatAt=0;const alive=async()=>{if(Date.now()-beatAt>=15_000){beatAt=Date.now();await beat()}};
 await call('/api/notify','PATCH',{mobileDelayMinutes:minutes},member.cookie);await alive();const delayRoom=await room(minutes+' minute mobile handoff');await alive();const delayed=await send(delayRoom,{mentions:[member.user.id]},c.ownerCookie);
 await until(async()=>{await alive();const row=await phoneRow(delayed);return row?.held_at&&row.active_until>Date.now()},'delayed mobile hold observed while the desktop is active',120_000);const hiddenAt=Date.now();await beat(false);
 if(browser)await deliveryBrowser(c,minutes);
 // The row records when its hold released. A live read at second 299 would instead race this runner's own timer and query.
 await pause(Math.max(0,hiddenAt+minutes*60000-1000-Date.now()));
 await until(async()=>(await phoneRow(delayed))?.state==='sent',`${minutes}-minute delay releases on real alarm`,15000);assert.ok((await phoneRow(delayed)).released_at-hiddenAt>=minutes*60000-1000,`${minutes}-minute choice holds through ${minutes*60-1} seconds`);const delayedAlert=count(delayed).find(r=>r.endpoint===phone.subscription.endpoint);assert.ok(delayedAlert.at-hiddenAt>=minutes*60000);await read(delayRoom);
 const delayRecord=(await deliveries(c,delayRoom)).find(r=>r.id===`push:${delayed.id}:${member.user.id}:${phone.id}`);assert.ok(delayRecord);for(const kind of ['activity','mobile-delay'])assert.ok(delayRecord.holds.some(h=>h.kind===kind&&h.start>0&&h.release>=h.start),kind+' retains its own interval');return delayRecord;
}

// An active desktop alerts and holds the phone; a read on the desktop cancels the held alert.
async function handoff(c,{beat,phoneRow,phone,complete,count}){
 const {call,db,member,device,room,send,rows,read}=c;
 await beat();
 const dm=await room('Desktop handoff DM','dm'),mentionRoom=await room('Launch handoff');
 const direct=await send(dm),mention=await send(mentionRoom,{mentions:[member.user.id]});
 await until(async()=>{const a=await rows(direct),b=await rows(mention);return a.find(r=>r.device===device.id)?.state==='sent'&&b.find(r=>r.device===device.id)?.state==='sent'&&(await phoneRow(direct))?.held_at&&(await phoneRow(mention))?.held_at},'desktop alerts and phone holds');
 assert.equal(count(direct).length,1);assert.equal(count(mention).length,1);
 assert.equal((await call('/api/attention','GET',undefined,member.cookie)).items.find(i=>i.message?.id===mention.id)?.reason,'mention','active client keeps the alert in app');
 const view=await call('/api/devices','GET',undefined,member.cookie);assert.ok(view.devices.find(d=>d.id===phone.id).routing.includes('Phone held'));assert.equal(view.devices.find(d=>d.id===device.id).active,1);
 await read(dm);
 await beat(false);
 await until(async()=>(await phoneRow(direct))?.error==='held-active-elsewhere','read cancels activity-held phone alert');
 await complete(mention);assert.equal(count(direct).length,1);assert.equal(count(mention).length,2);assert.ok((await phoneRow(mention)).released_at);await read(mentionRoom);
 return {direct,mention};
}

export async function presence(c){
 const {call,member,room,send,read,register,rows,device}=c;
 const desktop=await desk(c),{phone,page,beat,phoneRow,complete,count}=desktop;
 const {direct,mention}=await handoff(c,desktop);
 // Input idleness, even with a visible fresh heartbeat, counts as inactive.
 await beat(true,Date.now()-601000);const idleRoom=await room('Idle desktop'),idle=await send(idleRoom,{mentions:[member.user.id]});await complete(idle);await read(idleRoom);
 // Account preference bypasses activity while preserving desktop delivery.
 await beat();await call('/api/notify','PATCH',{mobileWhenActive:'always'},member.cookie);const alwaysRoom=await room('Always mobile'),always=await send(alwaysRoom,{mentions:[member.user.id]});await complete(always);assert.equal((await phoneRow(always)).held_at,null);await read(alwaysRoom);
 // One phone alone is set to always while the account holds phones: it alerts with the desktop active and a second phone stays held.
 await call('/api/notify','PATCH',{mobileWhenActive:'inactive'},member.cookie);
 const second=await register(member,'Second phone',undefined,'mobile');await beat();
 await call('/api/devices','PATCH',{id:device.id,mobileWhenActive:'always'},member.cookie,400);await call('/api/devices','PATCH',{id:phone.id,mobileWhenActive:'sometimes'},member.cookie,400);await call('/api/devices','PATCH',{id:phone.id,mobileWhenActive:'always'},c.ownerCookie,404);
 await call('/api/devices','PATCH',{id:phone.id,mobileWhenActive:'always'},member.cookie);
 const soloRoom=await room('One phone always'),solo=await send(soloRoom,{mentions:[member.user.id]}),byDevice=async()=>Object.fromEntries((await rows(solo)).map(r=>[r.device,r]));
 await until(async()=>{const r=await byDevice();return r[device.id]?.state==='sent'&&r[phone.id]?.state==='sent'},'the desktop and the always-send phone alert');
 const solos=await byDevice();assert.equal(solos[phone.id].held_at,null);assert.ok(solos[second.id].held_at&&solos[second.id].state==='pending','a second phone stays held while the desktop is active');assert.equal(count(solo).length,2);
 const listed=(await call('/api/devices','GET',undefined,member.cookie)).devices;assert.equal(listed.find(d=>d.id===phone.id).routing,'Always send: this device');assert.match(listed.find(d=>d.id===second.id).routing,/^Phone held: active on/);
 assert.ok(!(await call('/api/devices','GET',undefined,c.ownerCookie)).devices.some(d=>d.id===phone.id),'an owner never reads another member’s devices');
 await read(soloRoom);await call('/api/devices','PATCH',{id:phone.id,mobileWhenActive:'account'},member.cookie);await call('/api/devices','DELETE',{id:second.id},member.cookie);
 await call('/api/notify','PATCH',{mobileWhenActive:'inactive',push:{urgentQuiet:true}},member.cookie);await call('/api/settings','PATCH',{dndUntil:Date.now()+60000},member.cookie);await beat();
 const urgentRoom=await room('Urgent bypass'),urgent=await send(urgentRoom,{mentions:[member.user.id],urgent:true,urgentReason:'Please join the incident response'});await complete(urgent);assert.equal((await phoneRow(urgent)).held_at,null);await read(urgentRoom);await call('/api/settings','PATCH',{dndUntil:null},member.cookie);
 // Use a second real sign-in, revoke only it, and replay its last heartbeat.
 const other=await c.signIn((await call('/api/notify','GET',undefined,member.cookie)).address),revoked=await register(other,'Revoked desktop');await beat(true,Date.now(),other.cookie,revoked.id);await call('/api/logout','POST',{},other.cookie);await call('/api/devices/presence','POST',{id:revoked.id,page,visible:true,lastInputAt:Date.now()},other.cookie,401);await beat(false);
 const revokedRoom=await room('Revoked heartbeat holds nothing'),replayed=await send(revokedRoom,{mentions:[member.user.id]});await complete(replayed);assert.equal((await phoneRow(replayed)).held_at,null);await read(revokedRoom);
 // A one-minute choice keeps this ordered chain short; its record joins the archive proof.
 c.holdWitnesses.push(await mobileDelay(c,desktop,1,false));
 await call('/api/notify','PATCH',{mobileDelayMinutes:0},member.cookie);await call('/api/devices','DELETE',{id:phone.id},member.cookie);
 c.presenceSources=[direct.id,mention.id];
 // P8 deliberately uses the non-erased owner for the released delay record.
 c.t.diagnostic('NOOK-073: desktop+in-app DM/mention, mobile hold/read cancellation, idle, a real one-minute mobile delay, always-mobile, urgent bypass, revoked heartbeat and delivery UI at both widths.');
}

// The heartbeat expiry and the five-minute mobile delay, alone on their own
// installation: nothing else in the ordered chain waits on a real clock this long.
export async function presenceClock(c){
 const {member,room,send,read}=c;
 const desktop=await desk(c),{phone,beat,phoneRow,count}=desktop;
 await handoff(c,desktop);
 // No heartbeat or request between enqueue and receipt: real alarm and expiry.
 const expiryRoom=await room('Heartbeat stops'),start=Date.now();await beat();const expiry=await send(expiryRoom,{mentions:[member.user.id]});
 await pause(Math.max(0,start+44000-Date.now()));assert.equal(count(expiry).length,1,'desktop alone alerts before 45 seconds');
 await until(async()=>(await phoneRow(expiry))?.state==='sent','alarm releases actual 45-second expiry',15000);assert.ok(count(expiry).find(r=>r.endpoint===phone.subscription.endpoint).at-start>=45000);await read(expiryRoom);
 await mobileDelay(c,desktop,5,true);
 c.t.diagnostic('NOOK-073 real clocks: desktop-alone alert before and phone release at the actual 45-second heartbeat expiry; five-minute mobile delay holds through 299 seconds, releases on the real alarm and retains its activity and mobile-delay intervals.');
}
