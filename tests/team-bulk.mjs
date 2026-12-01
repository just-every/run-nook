import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {signIn} from './auth-support.mjs';
import {confirmationLink} from './mail-edge.mjs';

// Bulk invitations through the real Worker: preview flags, one invitation per remaining address through the ordinary one-use door,
// resend and revoke, acceptance into the named and default channels. Mail goes only to the harness's fake provider.
export async function runBulkInvitations({origin,call,json,launch,review,member,guest,stamp}){
 const post=(path,body,options={})=>call(path,{method:'POST',body,headers:{Connection:'close'},...options}),head='email,name,role,channels',people=async()=>json('/api/team');
 const email=i=>`bulk-${i}-${stamp}@example.test`;
 // 50 pasted rows: 48 distinct addresses (6 guests of the private channel), one repeated address and one invalid address.
 const lines=Array.from({length:48},(_,i)=>i<6?`${email(i)},Guest ${i},guest,${review.name}`:`${email(i)},Person ${i},member,${launch.name}`);
 const csv=[head,...lines,lines[0],'not-an-address,Nobody,member,'+launch.name].join('\n');
 const before=(await people()).length;
 const preview=await (await post('/api/team/invitations/preview',{csv})).json();
 assert.equal(preview.counts.total,50);assert.equal(preview.counts.sendable,48);assert.equal(preview.counts['duplicate-in-batch'],1);assert.equal(preview.counts['invalid-address'],1);
 assert.equal((await people()).length,before,'a preview writes nothing');
 // Other flags: an existing account, a role the bulk door never issues, an unknown channel, a guest with no channel and a missing name; a member with no channel is sendable into the default channels.
 const noChannel=`bulk-d-${stamp}@example.test,Default,member,`,flagCsv=[head,`${member.email},Existing,member,${launch.name}`,`bulk-admin-${stamp}@example.test,Admin,admin,${launch.name}`,`bulk-x-${stamp}@example.test,Unknown,member,No such channel`,`bulk-g-${stamp}@example.test,Guest,guest,`,`bulk-n-${stamp}@example.test,,member,${launch.name}`,noChannel].join('\n'),flagRows=async()=>(await (await post('/api/team/invitations/preview',{csv:flagCsv})).json()).rows.map(r=>r.status)
 // Its own precondition: a member row with no channel needs an enabled default channel (NOOK-060). A workspace with none flags that row; saving one through the policy door makes it sendable.
 const policy=await json('/api/team/default-channels');
 if(!policy.channels.some(c=>c.enabled)){
  assert.equal((await flagRows()).at(-1),'no-default-channel');
  await call('/api/team/default-channels',{method:'PATCH',body:{version:policy.version,channels:[{id:launch.id,mandatory:false}]}});
 }
 assert.deepEqual(await flagRows(),['existing-account','role-not-allowed','unknown-channel','guest-needs-channel','name-missing','ok']);
 // Refusals: members and guests cannot use the door; a batch over 1,000 rows or 256 KiB is refused; sending needs confirmation.
 for(const cookie of [member.cookie,guest.cookie])for(const path of ['preview','bulk'])await post('/api/team/invitations/'+path,{csv,confirm:true},{cookie,status:403});
 await post('/api/team/invitations/preview',{csv:Array.from({length:1001},(_,i)=>`over-${i}-${stamp}@example.test,Over,member,${launch.name}`).join('\n')},{status:400});
 await post('/api/team/invitations/preview',{csv:'x'.repeat(262145)},{status:413});
 await post('/api/team/invitations/bulk',{csv},{status:400});
 // One action: a bounded chunk per call until nothing remains sendable.
 let sent=0,remaining=48,calls=0;
 while(remaining&&calls++<20){const result=await (await post('/api/team/invitations/bulk',{csv,confirm:true})).json();assert.deepEqual(result.failed,[]);sent+=result.sent;remaining=result.remaining}
 assert.equal(sent,48);assert.equal(remaining,0);
 const again=await (await post('/api/team/invitations/preview',{csv})).json();assert.equal(again.counts.sendable,0);assert.equal(again.counts['already-pending'],48,'a second send issues nothing');
 const pending=(await people()).filter(p=>p.email.startsWith('bulk-')&&p.status==='invited');assert.equal(pending.length,48);
 // Acceptance lands the person in the named channel plus the default channels; a guest keeps only the named private channel.
 const defaults=(await json('/api/team/default-channels')).channels.filter(c=>c.enabled).map(c=>c.id);assert.ok(defaults.length,'this installation has default channels');
 const accepted=await signIn(origin,email(10),{requestLink:false}),visible=async cookie=>(await json('/api/conversations',{cookie})).map(c=>c.id);
 const ids=await visible(accepted.cookie);assert.ok(ids.includes(launch.id)&&defaults.every(id=>ids.includes(id)),'named plus default channels');
 const acceptedGuest=await signIn(origin,email(0),{requestLink:false}),guestIds=await visible(acceptedGuest.cookie);assert.ok(guestIds.includes(review.id)&&!guestIds.includes(launch.id)&&!defaults.some(id=>guestIds.includes(id)),'a guest keeps only the named private channel');
 // Resend re-issues the single-use link; revoking stops it. Neither is open to a member.
 for(const cookie of [member.cookie,guest.cookie])for(const address of [email(11),email(99)])await post('/api/team/invitations/resend',{email:address},{cookie,status:403});
 await post('/api/team/invitations/resend',{email:email(10)},{status:404});
 await post('/api/team/invitations/resend',{email:email(11)});assert.ok(await signIn(origin,email(11),{requestLink:false}),'the resent link signs the person in');
 const revoked=(await people()).find(p=>p.email===email(12));await post('/auth/invite/cancel',{operatorId:revoked.id});assert.notEqual((await people()).find(p=>p.email===email(12)).status,'invited');
 await post('/api/team/invitations/resend',{email:email(12)},{status:404});

 const expiryHead=head+',expiry',futureDate=new Date(Date.now()+7*86_400_000).toISOString().slice(0,10);
 const row=(i,expiry,role='guest')=>`${email(i)},Guest ${i},${role},${review.name},${expiry}`;
 const invalidCsv=[expiryHead,row(50,'tomorrow'),row(51,'2099-02-31'),row(52,'2000-01-01'),row(53,futureDate,'member'),row(57,','+futureDate),row(58,'"'+futureDate)].join('\n');
 const invalid=await json('/api/team/invitations/preview',{method:'POST',body:{csv:invalidCsv}});
 assert.deepEqual(invalid.rows.map(r=>r.status),['invalid-guest-expiry','invalid-guest-expiry','invalid-guest-expiry','expiry-guest-only','invalid-row','invalid-row']);
 assert.deepEqual(await json('/api/team/invitations/bulk',{method:'POST',body:{csv:invalidCsv,confirm:true}}),{sent:0,failed:[],remaining:0});
 const dateOnly=await json('/api/team/invitations/preview',{method:'POST',body:{csv:row(54,futureDate)}});
 assert.equal(dateOnly.rows[0].guestExpiresAt,futureDate+'T00:00:00.000Z','a date expires at midnight UTC at its start');
 const adminEmail=`bulk-admin-control-${stamp}@example.test`;
 await post('/api/team/invitations',{email:adminEmail,role:'admin',mode:'member',scopes:[launch.id]});
 await post('/auth/invite',{email:adminEmail,role:'admin',displayName:'Invitation admin'},{status:202});
 const admin=await signIn(origin,adminEmail,{requestLink:false});

 // Accept one guest and leave the other pending. Both use the same absolute
 // deadline, including after a resend. Use the real authorization clock.
 const expires=Date.now()+15_000,expiry=new Date(expires).toISOString();
 const expiringCsv=[expiryHead,row(55,expiry),row(56,expiry)].join('\n');
 const reviewed=await json('/api/team/invitations/preview',{method:'POST',body:{csv:expiringCsv}});
 assert.deepEqual(reviewed.rows.map(r=>[r.status,r.guestExpiresAt]),[['ok',expiry],['ok',expiry]]);
 assert.deepEqual(await json('/api/team/invitations/bulk',{method:'POST',body:{csv:expiringCsv,confirm:true}}),{sent:2,failed:[],remaining:0});
 await post('/api/team/invitations/resend',{email:email(55)});
 const otherResend=await post('/api/team/invitations/resend',{email:email(55)},{cookie:admin.cookie,status:409});
 assert.match((await otherResend.json()).error,/original inviter/);
 const first=await signIn(origin,email(55),{requestLink:false}),second=await signIn(origin,email(55));
 const messages=`/api/conversations/${review.id}/messages`;
 const marker=await json(messages,{method:'POST',body:{body:'Guest access before expiry '+stamp,intent:crypto.randomUUID()}});
 for(const {cookie} of [first,second]){
  assert.deepEqual(await visible(cookie),[review.id],'the expiring guest only sees the granted channel');
  const history=await json(messages,{cookie});
  assert.ok(history.some(m=>m.id===marker.id),'the guest can open the granted channel before expiry');
 }
 await delay(Math.max(0,expires-Date.now()+50));
 for(const {cookie} of [first,second]){
  await call('/api/conversations',{cookie,status:401});
  await call(messages,{cookie,status:401});
  await call(messages,{cookie,method:'POST',body:{body:'After expiry',intent:crypto.randomUUID()},status:401});
 }
 const afterExpiry=await signIn(origin,email(55),{productStatus:401});
 await call(messages,{cookie:afterExpiry.cookie,status:401});
 await call(messages,{cookie:acceptedGuest.cookie});
 await post('/api/team/invitations/resend',{email:email(56)},{status:409});
 const token=confirmationLink(origin,email(56)).searchParams.get('token');
 assert.ok(token,'synthetic confirmation token');
 const late=await post('/auth/confirm',{token},{cookie:'',status:400});
 assert.equal(late.headers.has('set-cookie'),false,'an expired invitation cannot issue a session');
 const pendingGuest=(await people()).find(p=>p.email===email(56));
 assert.equal(pendingGuest.status,'invited','late confirmation did not admit the guest');
 assert.equal(pendingGuest.guestExpiresAt,expires,'Team retains the expired pending deadline for the owner');
 const paged=await json('/api/team?page=1&q='+encodeURIComponent(email(56)));
 assert.deepEqual(paged.items,[pendingGuest],'the paginated directory used by Team includes the same deadline');
 assert.equal((await people()).find(p=>p.email===email(55)).guestExpiresAt,expires,'Team retains the accepted deadline after a resend');
 await post('/auth/invite/cancel',{operatorId:pendingGuest.id});
 const replacementCsv=row(56,futureDate);
 const replacement=await json('/api/team/invitations/preview',{method:'POST',body:{csv:replacementCsv}});
 assert.equal(replacement.rows[0].status,'ok','a cancelled guest invitation can be replaced');
 assert.deepEqual(await json('/api/team/invitations/bulk',{method:'POST',body:{csv:replacementCsv,confirm:true}}),{sent:1,failed:[],remaining:0});
 await post('/auth/confirm',{token},{cookie:'',status:400});
 const renewed=await signIn(origin,email(56),{requestLink:false});
 assert.deepEqual(await visible(renewed.cookie),[review.id],'the replacement grants only its selected channel');
}
