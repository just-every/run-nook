import {clickMessageAction} from './conversation-details.mjs'
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {confirmationLink,deliveredMail} from './mail-edge.mjs';
import {tinyPng} from './team-runtime.mjs';
// The parent supplies and closes its one browser/runtime. This journey closes
// every context it creates and never writes provider messages or credential URLs.
export async function runTeamBrowser({browser,origin,ownerCookie,sql,destination}){
 await mkdir(destination,{recursive:true});const checks=[];
 const [cookieName,...cookieValue]=ownerCookie.split('=');
 for(const width of [1440,390]){
  const ownerContext=await browser.newContext({viewport:{width,height:900}}),memberContext=await browser.newContext({viewport:{width,height:900}}),guestContext=await browser.newContext({viewport:{width,height:900}});
  try{
   await ownerContext.addCookies([{name:cookieName,value:cookieValue.join('='),url:origin}]);
   const owner=await ownerContext.newPage(),member=await memberContext.newPage(),guest=await guestContext.newPage();
   const stamp=crypto.randomUUID().slice(0,8),name='Invitee '+stamp,email=`invitee-${stamp}@example.test`,guestEmail=`guest-${stamp}@example.test`;
   const create=await ownerContext.request.post(origin+'/api/conversations',{data:{name:'Launch '+stamp,kind:'channel'}});assert.equal(create.status(),200);const channel=await create.json();
   const privateCreate=await ownerContext.request.post(origin+'/api/conversations',{data:{name:'Review '+stamp,kind:'private'}});assert.equal(privateCreate.status(),200);const review=await privateCreate.json();
   await owner.goto(origin+'/app?view=team');const form=owner.locator('.team-invite');await form.getByLabel('Name',{exact:true}).fill(name);await form.getByLabel('Email',{exact:true}).fill(email);await form.getByLabel(channel.name,{exact:true}).check();
   const issued=owner.waitForResponse(r=>r.url()===origin+'/auth/invite'&&r.request().method()==='POST');await form.getByRole('button',{name:'Send invitation',exact:true}).click();assert.equal((await issued).status(),202);
   {const date=new Date(Date.now()+7*86_400_000).toISOString().slice(0,10),bulkEmail=`bulk-ui-${stamp}@example.test`,bulk=`${bulkEmail},Bulk ${stamp},guest,${review.name},${date}`,csv=[bulk,bulk,'not-an-address,Nobody,member,'+channel.name].join('\n');
    const draft=owner.getByLabel('Paste rows or upload a CSV',{exact:true}),reviewInvitations=owner.getByRole('button',{name:'Preview invitations',exact:true});
    await draft.fill(csv);await reviewInvitations.click();
    const preview=owner.getByRole('region',{name:'Invitation preview',exact:true});await preview.getByText('3 rows: 1 ready to send, 2 flagged.',{exact:true}).waitFor();await preview.getByText(/appears earlier in the batch/).waitFor();await preview.getByText(/not a valid email address/).waitFor();
    const deadline=preview.getByText(date+' 00:00:00 UTC',{exact:true});await deadline.waitFor();assert.equal(await deadline.getAttribute('datetime'),date+'T00:00:00.000Z');
    assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await preview.scrollIntoViewIfNeeded();await owner.screenshot({path:join(destination,`team-bulk-preview-${width}.png`)});
    await draft.fill(csv.replaceAll(','+date,','));await preview.waitFor({state:'hidden'});
    await draft.fill(csv);await reviewInvitations.click();await deadline.waitFor();
    const sentBulk=owner.waitForResponse(r=>r.url()===origin+'/api/team/invitations/bulk'&&r.request().method()==='POST');await preview.getByRole('button',{name:'Send 1 invitation',exact:true}).click();assert.equal((await sentBulk).status(),200);await owner.getByText(/Sent 1 invitation\./).waitFor();await preview.getByText('3 rows: 0 ready to send, 3 flagged.',{exact:true}).waitFor();
    const people=owner.locator('[aria-label="Team people"]');await people.getByLabel('Find teammates',{exact:true}).fill(bulkEmail);
    await people.getByText('Guest · Invitation pending',{exact:true}).waitFor();
    assert.equal(await people.getByText(date+' 00:00:00 UTC',{exact:true}).getAttribute('datetime'),date+'T00:00:00.000Z');
   }
   async function accept(page,mailbox){try{await page.goto(confirmationLink(origin,mailbox).href)}catch{throw Error('Native invitation preview failed; credential-bearing browser diagnostics withheld')}assert.equal((await page.request.get(origin+'/auth/session')).status(),401);await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.waitForURL(url=>url.pathname==='/app');}
   await accept(member,email);await member.getByLabel('Message '+channel.name,{exact:true}).fill('Ready to work together');await member.getByLabel('Attach file',{exact:true}).setInputFiles({name:'team-preview.png',mimeType:'image/png',buffer:tinyPng});await member.locator('.staged-files').getByText('team-preview.png',{exact:false}).waitFor();await member.getByRole('button',{name:'Send',exact:true}).click();const row=member.locator('.message').filter({hasText:'Ready to work together'});await row.waitFor();
   await clickMessageAction(row.getByRole('button',{name:/^Add 👍 reaction/}));await row.getByRole('button',{name:/^Remove 👍 reaction/}).waitFor();await row.getByAltText('team-preview.png',{exact:true}).waitFor();assert.equal(await row.getByAltText('team-preview.png',{exact:true}).evaluate(img=>img.complete&&img.naturalWidth>0),true);
   await member.reload();await member.locator('.message').filter({hasText:'Ready to work together'}).getByRole('button',{name:/^Remove 👍 reaction/}).waitFor();
   assert.equal(await member.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await member.screenshot({path:join(destination,`team-journey-${width}.png`),fullPage:true});
   const requested='Requested '+stamp;
   await member.goto(origin+'/app?view=people');
   const ownRequests=member.getByRole('region',{name:'Invitation requests',exact:true});
   await ownRequests.getByRole('button',{name:'Request an invitation',exact:true}).click();
   await ownRequests.getByLabel('Invitee name',{exact:true}).fill(requested);
   await ownRequests.getByLabel('Invitee email',{exact:true}).fill(`request-ui-${stamp}@example.test`);
   await ownRequests.getByRole('button',{name:'Submit request',exact:true}).click();
   const ownRow=ownRequests.getByRole('listitem').filter({hasText:requested});
   await ownRow.getByText('Awaiting review',{exact:true}).waitFor();
   const queue=owner.getByRole('region',{name:'Invitation requests',exact:true});
   await queue.getByRole('button',{name:'Refresh requests',exact:true}).click();
   await queue.getByRole('listitem').filter({hasText:requested}).getByRole('button',{name:'Review request',exact:true}).click();
   const grant=queue.getByRole('group',{name:'Channels for '+requested,exact:true});
   await grant.getByRole('checkbox',{name:review.name,exact:true}).check();
   await queue.getByRole('button',{name:'Approve and send invitation',exact:true}).click();
   await queue.getByText('Invitation approved and sent.',{exact:true}).waitFor();
   await ownRequests.getByRole('button',{name:'Refresh requests',exact:true}).click();
   await ownRow.getByText('Approved',{exact:true}).waitFor();
   assert.equal(await member.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const discover=await ownerContext.request.post(origin+'/api/conversations',{data:{name:'Discover '+stamp,kind:'channel'}});const publicChannel=await discover.json();await member.goto(origin+'/app?view=channels');const item=member.locator('.team-channel-list li').filter({hasText:publicChannel.name});
   await member.locator('.team-channels form button:enabled').waitFor();
   // Earlier paging fixtures legitimately put this new channel beyond page one.
   // Follow the public directory cursor rather than assuming an unbounded list.
   while(await item.count()===0){await member.getByRole('button',{name:'More channels',exact:true}).click();await member.locator('.team-channels form button:enabled').waitFor()}
   await item.getByRole('button',{name:'Join with full history',exact:true}).click();await member.getByLabel('Message '+publicChannel.name,{exact:true}).waitFor();
   const channelDetails=await memberContext.request.get(origin+'/api/channels/'+publicChannel.id+'/details');assert.equal(channelDetails.status(),200);const leave=await memberContext.request.post(origin+'/api/channels/'+publicChannel.id+'/leave',{data:{version:(await channelDetails.json()).version}});assert.equal(leave.status(),200);
   await member.goto(origin+'/app?view=channels');await member.getByLabel('Find public channels',{exact:true}).fill(publicChannel.name);await member.getByRole('button',{name:'Search channels',exact:true}).click();await member.locator('.team-channels form button:enabled').waitFor();assert.equal(await member.locator('.team-channel-list li').count(),1);await item.getByRole('button',{name:'Join with full history',exact:true}).click();await member.getByLabel('Message '+publicChannel.name,{exact:true}).waitFor();
   const prepare=await ownerContext.request.post(origin+'/api/team/invitations',{data:{email:guestEmail,role:'member',mode:'guest',scopes:[review.id]}});assert.equal(prepare.status(),200);assert.equal((await ownerContext.request.post(origin+'/auth/invite',{headers:{Origin:origin},data:{email:guestEmail,displayName:'Guest '+stamp,role:'member',returnTo:'/app?conversation='+review.id}})).status(),202);await accept(guest,guestEmail);
   await guest.getByLabel('Message '+review.name,{exact:true}).waitFor();assert.equal((await guestContext.request.get(origin+`/api/conversations/${channel.id}/messages`)).status(),403);assert.equal((await guestContext.request.get(origin+'/api/channels')).status(),403);await guest.screenshot({path:join(destination,`team-guest-${width}.png`),fullPage:true});
   await invitationLinkJourney({browser,owner,memberContext,origin,channel,review,stamp,sql,width});
   const who=await (await memberContext.request.get(origin+'/api/me')).json();assert.equal((await ownerContext.request.post(origin+'/auth/operator/status',{headers:{Origin:origin},data:{operatorId:who.id,status:'inactive'}})).status(),200);await member.waitForURL(url=>url.pathname==='/signin');assert.equal(await member.getByText('Ready to work together',{exact:true}).count(),0);assert.equal((await memberContext.request.get(origin+'/auth/session')).status(),401);await member.screenshot({path:join(destination,`team-deactivated-${width}.png`),fullPage:true});
   checks.push({width,status:'passed',flows:['owner UI actual Base invitation','provider link GET preview and one-use native confirmation','People invitation request and status after Team approval','native image upload and inline private preview','reaction add and persistence','public unjoined directory and join','guest scope denial','shareable link join, limits and revocation','existing client clears after deactivation'],credentialsCaptured:false});
  }finally{await Promise.all([ownerContext.close(),memberContext.close(),guestContext.close()])}
 }
 const report={checks,notificationEvidence:'Separate browser permission/constructor journey required; no OS toast observation claimed',runtime:'parent-owned actual Worker/D1/R2/React',resourcesClosed:true};await writeFile(join(destination,'team-browser-results.json'),JSON.stringify(report,null,2)+'\n');return report;
}

export async function runTeamBrowserSuite(input){
 if(process.env.TEAM_CHAT_BROWSER_HOLD==='1')throw Error('Browser launch hold is active; no browser was started');
 const {chromium}=await import('@playwright/test'),{keyed}=await import('./dev-key.mjs'),browser=await keyed(chromium).launch({headless:true});
 try{await runTeamBrowser({...input,browser});await(await import('./team-notifications.mjs')).runTeamNotifications({...input,browser})}finally{await browser.close()}
}

async function invitationLinkJourney({browser,owner,memberContext,origin,channel,review,stamp,sql,width}){
 const route=origin+'/api/team/invitation-links';
 const section=owner.getByRole('region',{name:'Invitation links',exact:true});
 assert.equal((await memberContext.request.get(route)).status(),403);
 assert.equal((await memberContext.request.post(route,{data:{days:1,useLimit:1}})).status(),403);
 assert.equal((await owner.request.post(route,{data:{days:31,useLimit:1}})).status(),400);
 assert.equal((await owner.request.post(route,{data:{days:1,useLimit:401}})).status(),400);
 const defaultsPath=origin+'/api/team/default-channels';
 const before=await (await owner.request.get(defaultsPath)).json();
 const previous=before.channels.filter(row=>row.enabled).map(row=>({id:row.id,mandatory:!!row.mandatory}));
 const policy=await owner.request.patch(defaultsPath,{data:{version:before.version,channels:[{id:channel.id,mandatory:false}]}});
 assert.equal(policy.status(),200);
 const visitor=await browser.newContext({viewport:{width,height:900}});
 const winner=await browser.newContext({viewport:{width,height:900}});
 try {
  const signedOut=await visitor.newPage(),joiner=await winner.newPage();
  async function createLink(limit){
   await section.getByLabel('Expires in days',{exact:true}).fill('7');
   await section.getByLabel('Use limit',{exact:true}).fill(String(limit));
   const issued=owner.waitForResponse(r=>r.url()===route&&r.request().method()==='POST');
   await section.getByRole('button',{name:'Create invitation link',exact:true}).click();
   const response=await issued;assert.equal(response.status(),201);
   const {id}=await response.json();
   const row=section.getByRole('listitem').filter({has:owner.locator(`input[value*="${id}"]`)});
   const url=new URL(await row.getByLabel('Invitation URL',{exact:true}).inputValue());
   assert.equal(url.origin,origin);
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   return {id,row,url};
  }
  async function requestJoin(page,link,email){
   try{await page.goto(link.url.href)}catch{throw Error('Share page navigation failed; credential-bearing diagnostics withheld')}
   await page.getByRole('heading',{name:'Join this workspace',exact:true}).waitFor();
   await page.getByLabel('Name',{exact:true}).fill('Link invitee');
   await page.getByLabel('Work email',{exact:true}).fill(email);
   await page.getByRole('button',{name:'Send confirmation email',exact:true}).click();
   await page.getByRole('heading',{name:'Check your email',exact:true}).waitFor();
   assert.equal((await page.request.get(origin+'/auth/session')).status(),401,'a share does not sign in before mailbox confirmation');
   assert.equal((await page.request.get(origin+'/api/me')).status(),401);
  }
  async function openConfirmation(page,email){
   try{await page.goto(confirmationLink(origin,email).href)}catch{throw Error('Mailbox preview failed; credential-bearing diagnostics withheld')}
   await page.getByRole('button',{name:'Confirm',exact:true}).waitFor();
   assert.equal((await page.request.get(origin+'/auth/session')).status(),401,'previewing a mailbox link does not sign in');
  }
  async function rejectAfterChange(page,link,closedState){
   const result=page.waitForResponse(r=>r.url()===origin+'/auth/confirm'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'Confirm',exact:true}).click();
   assert.equal((await result).status(),400,`${closedState} rejects a previously mailed confirmation`);
   assert.equal((await page.request.get(origin+'/auth/session')).status(),401);
   assert.equal((await page.request.get(origin+'/api/me')).status(),401);
   const newEmail=`${closedState}-late-${stamp}@example.test`;
   const beforeMail=deliveredMail(origin).length;
   const post=await page.request.post(origin+'/join',{headers:{Origin:origin},data:{id:link.id,code:link.url.searchParams.get('code'),email:newEmail,name:'Late joiner'}});
   assert.equal(post.status(),410,`${closedState} rejects a fresh join request`);
   let get;
   try{get=await page.goto(link.url.href)}catch{throw Error('Closed share page navigation failed; credential-bearing diagnostics withheld')}
   assert.equal(get.status(),410);
   await page.getByRole('heading',{name:'Invitation link unavailable',exact:true}).waitFor();
   assert.equal(deliveredMail(origin).length,beforeMail,'closed links send no new confirmation');
   assert.equal((await page.request.get(origin+'/api/me')).status(),401);
  }
  const limited=await createLink(1),lateEmail=`link-last-${stamp}@example.test`,joinEmail=`link-member-${stamp}@example.test`;
  await requestJoin(signedOut,limited,lateEmail);
  await openConfirmation(signedOut,lateEmail);
  await requestJoin(joiner,limited,joinEmail);
  await openConfirmation(joiner,joinEmail);
  await joiner.getByRole('button',{name:'Confirm',exact:true}).click();
  await joiner.waitForURL(url=>url.pathname==='/app');
  const account=await (await joiner.request.get(origin+'/auth/session')).json();
  assert.equal(account.operator.email,joinEmail);
  assert.equal(account.operator.role,'member');
  assert.equal((await joiner.request.get(origin+`/api/conversations/${channel.id}/messages`)).status(),200,'joined the default channel');
  assert.equal((await joiner.request.get(origin+`/api/conversations/${review.id}/messages`)).status(),403,'no private channel grant');
  assert.equal((await joiner.request.get(origin+'/api/channels')).status(),200,'joiner has full member access');
  await rejectAfterChange(signedOut,limited,'exhausted');

  const revoked=await createLink(2);
  await requestJoin(signedOut,revoked,`link-revoked-${stamp}@example.test`);
  await openConfirmation(signedOut,`link-revoked-${stamp}@example.test`);
  await revoked.row.getByRole('button',{name:'Revoke link',exact:true}).click();
  await section.getByText('Invitation link revoked.',{exact:true}).waitFor();
  await rejectAfterChange(signedOut,revoked,'revoked');

  const expired=await createLink(2);
  await requestJoin(signedOut,expired,`link-expired-${stamp}@example.test`);
  await openConfirmation(signedOut,`link-expired-${stamp}@example.test`);
  // Move the stored clock for the synthetic share only. The emailed proof is still fresh.
  assert.match(expired.id,/^[a-f0-9-]{36}$/);
  await sql(`UPDATE nook_invitation_links SET created_at=expires_at-8*86400000,expires_at=created_at-1 WHERE id='${expired.id}'`);
  await rejectAfterChange(signedOut,expired,'expired');
  const shares=await (await owner.request.get(route)).json();
  for(const [link,status,uses] of [[limited,'exhausted',1],[revoked,'revoked',0],[expired,'expired',0]]){
   const entry=shares.find(row=>row.id===link.id);
   assert.deepEqual([entry.status,entry.uses,entry.path],[status,uses,null]);
  }
  const audit=await (await owner.request.get(origin+'/api/team/audit?kind=invitation-link.used')).json();
  const used=audit.items.filter(row=>row.reason===`Invitation link ${limited.id}`);
  assert.equal(used.length,1);
  assert.equal(used[0].actor,account.operator.id);
  assert.ok(!audit.items.some(row=>[revoked,expired].some(link=>row.reason===`Invitation link ${link.id}`)));
 }finally{
  await Promise.all([visitor.close(),winner.close()]);
  const {version}=await (await owner.request.get(defaultsPath)).json();
  assert.equal((await owner.request.patch(defaultsPath,{data:{version,channels:previous}})).status(),200);
 }
}
