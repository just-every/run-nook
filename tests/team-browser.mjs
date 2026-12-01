import {clickMessageAction} from './conversation-details.mjs'
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {confirmationLink} from './mail-edge.mjs';
import {tinyPng} from './team-runtime.mjs';
// The parent supplies and closes its one browser/runtime. This journey closes
// every context it creates and never writes provider messages or credential URLs.
export async function runTeamBrowser({browser,origin,ownerCookie,destination}){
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
   const who=await (await memberContext.request.get(origin+'/api/me')).json();assert.equal((await ownerContext.request.post(origin+'/auth/operator/status',{headers:{Origin:origin},data:{operatorId:who.id,status:'inactive'}})).status(),200);await member.waitForURL(url=>url.pathname==='/signin');assert.equal(await member.getByText('Ready to work together',{exact:true}).count(),0);assert.equal((await memberContext.request.get(origin+'/auth/session')).status(),401);await member.screenshot({path:join(destination,`team-deactivated-${width}.png`),fullPage:true});
   checks.push({width,status:'passed',flows:['owner UI actual Base invitation','provider link GET preview and one-use native confirmation','People invitation request and status after Team approval','native image upload and inline private preview','reaction add and persistence','public unjoined directory and join','guest scope denial','existing client clears after deactivation'],credentialsCaptured:false});
  }finally{await Promise.all([ownerContext.close(),memberContext.close(),guestContext.close()])}
 }
 const report={checks,notificationEvidence:'Separate browser permission/constructor journey required; no OS toast observation claimed',runtime:'parent-owned actual Worker/D1/R2/React',resourcesClosed:true};await writeFile(join(destination,'team-browser-results.json'),JSON.stringify(report,null,2)+'\n');return report;
}

export async function runTeamBrowserSuite(input){
 if(process.env.TEAM_CHAT_BROWSER_HOLD==='1')throw Error('Browser launch hold is active; no browser was started');
 const {chromium}=await import('@playwright/test'),{keyed}=await import('./dev-key.mjs'),browser=await keyed(chromium).launch({headless:true});
 try{await runTeamBrowser({...input,browser});await(await import('./team-notifications.mjs')).runTeamNotifications({...input,browser})}finally{await browser.close()}
}
