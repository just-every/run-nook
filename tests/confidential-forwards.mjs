import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium,expect} from '@playwright/test';
import {installation} from './push/fixture.mjs';
import {withForwardClock} from './scheduled-forwards.mjs';
import {clickMessageAction,openConversationDetails} from './conversation-details.mjs';

const refusal=/Confidential channel messages and files can only be copied to conversations where every reader already has source access/;

test('NOOK-040 confidential channel forwards recheck the current audience before copying',{timeout:120000},async()=>{
 const app=await installation(async()=>assert.fail('forwarding has no provider'),{workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}});
 const {call,db,ownerCookie,raw}=app;
 try{
  const channel=await call('/api/conversations','POST',{name:'Budget review',kind:'private'},ownerCookie);
  const member=await app.invite('budget-member',channel.id);
  const same=await call('/api/conversations','POST',{name:'Budget handoff',kind:'dm',participants:[member.user.id]},ownerCookie);
  const wider=await call('/api/conversations','POST',{name:'Company discussion',kind:'private',participants:[member.user.id]},ownerCookie);
  const outsider=await app.invite('company-reader',wider.id);
  const settings='/api/channels/'+channel.id,details=(cookie=ownerCookie)=>call(settings+'/details','GET',undefined,cookie);
  const label=async(confidential,cookie=ownerCookie)=>call(settings+'/confidentiality','PATCH',{confidential,version:(await details(cookie)).version},cookie);
  const fileText='Budget worksheet for the review team';
  const file=await call('/api/conversations/'+channel.id+'/attachments','POST',{name:'budget.txt',mime:'text/plain',data:Buffer.from(fileText).toString('base64'),intent:crypto.randomUUID()},member.cookie);
  const source=await call('/api/conversations/'+channel.id+'/messages','POST',{body:'Budget proposal for the review team.',attachments:[file.id],intent:crypto.randomUUID()},member.cookie);
  const input={source:source.id,mode:'show',destinations:[{conversation:wider.id}]};
  const preview=(body=input,status=200)=>call('/api/forwards/preview','POST',body,member.cookie,status);
  const submit=(body,proof,extra={},status=200)=>call('/api/forwards','POST',{...body,confirmation:proof?.confirmation,intent:crypto.randomUUID(),...extra},member.cookie,status);
  const messages=()=>call('/api/conversations/'+wider.id+'/messages','GET',undefined,outsider.cookie);
  const bucket=await app.mf.getR2Bucket('FILES');
  const footprint=async()=>({
   messages:await messages(),
   attachments:await db.prepare('SELECT id FROM nook_attachments WHERE conversation=? ORDER BY id').bind(wider.id).all().then(r=>r.results),
   forwards:await db.prepare('SELECT message FROM nook_forwards WHERE conversation=? ORDER BY message').bind(wider.id).all().then(r=>r.results),
   objects:(await bucket.list()).objects.map(object=>object.key).sort()
  });

  const initial=await details();
  assert.equal(initial.confidential,false);
  assert.equal((await details(member.cookie)).canLabel,false);
  await call(settings+'/confidentiality','PATCH',{confidential:true,version:initial.version},member.cookie,403);
  await call(settings+'/confidentiality','PATCH',{confidential:true,version:initial.version},outsider.cookie,403);
  const ownedByMember=await call('/api/conversations','POST',{name:'Member-managed notes',kind:'private'},member.cookie);
  await call('/api/channels/'+ownedByMember.id+'/confidentiality','PATCH',{confidential:true,version:ownedByMember.version},member.cookie,403);
  await call('/api/channels/'+same.id+'/confidentiality','PATCH',{confidential:true,version:same.version},ownerCookie,403);

  const reviewed=await preview();
  assert.deepEqual(reviewed.audiences[0].newReaders.map(reader=>reader.id),[outsider.user.id]);
  const localAt=new Date(Date.now()+3600000).toISOString().slice(0,16);
  const schedule={localAt,zone:'UTC',recurrence:'none',endDate:null};
  const queued=await submit(input,reviewed,{schedule});
  assert.equal((await label(true)).confidential,true);
  assert.equal((await details(member.cookie)).confidential,true);
  await call(settings+'/confidentiality','PATCH',{confidential:false,version:initial.version},ownerCookie,409);
  const before=await footprint();
  const assertRefusal=result=>{
   assert.match(result.error,refusal);
   assert.ok(!JSON.stringify(result).includes(source.body));
   assert.ok(!JSON.stringify(result).includes(file.name));
  };
  assertRefusal(await preview(input,403));
  assertRefusal(await submit(input,reviewed,{},403));
  assertRefusal(await submit(input,reviewed,{schedule},403));
  await withForwardClock(app,async drain=>{
   const due=Date.parse(localAt+'Z');
   await drain(due);
   await drain(due);
  });
  const listed=(await call('/api/scheduled','GET',undefined,member.cookie)).items.find(row=>row.id===queued.id);
  assert.equal(listed.state,'failed');
  assert.match(listed.reason,refusal);
  assert.deepEqual(await footprint(),before,'blocked immediate and scheduled forwards leave no messages, attachments or object copies');

  const sameAudience={...input,destinations:[{conversation:same.id}]};
  const samePreview=await preview(sameAudience);
  assert.equal(samePreview.audiences[0].readers,2);
  assert.deepEqual(samePreview.audiences[0].newReaders,[]);
  const sameCopy=(await submit(sameAudience,samePreview)).messages[0];
  assert.equal(sameCopy.forward.body,source.body);
  assert.equal(sameCopy.attachments.length,1);
  assert.notEqual(sameCopy.attachments[0].id,file.id);
  const downloaded=await raw('/api/attachments/'+sameCopy.attachments[0].id+'/download','GET',undefined,member.cookie);
  assert.equal(downloaded.status,200);
  assert.equal(await downloaded.text(),fileText);
  assertRefusal(await preview({...input,source:sameCopy.id},403));

  const linkInput={...input,mode:'link'};
  const linkPreview=await preview(linkInput);
  assert.equal(linkPreview.body,null);
  assert.deepEqual(linkPreview.files,[]);
  const link=(await submit(linkInput,linkPreview)).messages[0];
  const recipient=await call('/api/messages/'+link.id,'GET',undefined,outsider.cookie);
  assert.equal(recipient.forward.body,null);
  assert.deepEqual(recipient.attachments,[]);
  await call('/api/forwards/'+link.id+'/source','GET',undefined,outsider.cookie,404);

  assert.equal((await label(false)).confidential,false);
  const reviewedAgain=await preview();
  assert.equal(reviewedAgain.body,source.body);
  const beforeStaging=await footprint();
  // Change the label at the boundary between R2 staging and the message
  // transaction, while sending through the same HTTP route a member uses.
  await db.prepare(`CREATE TRIGGER test_label_during_staging AFTER UPDATE OF state ON nook_attachments
   WHEN NEW.conversation='${wider.id}' AND NEW.state='staged'
   BEGIN INSERT INTO nook_confidential_channels VALUES('${channel.id}'); END`).run();
  try{assertRefusal(await submit(input,reviewedAgain,{},403))}
  finally{await db.prepare('DROP TRIGGER test_label_during_staging').run()}
  assert.equal((await details()).confidential,true);
  assert.deepEqual(await footprint(),beforeStaging,'an in-flight refusal discards staged attachment copies');
  assert.equal((await label(false)).confidential,false);

  const mixedInput={...input,destinations:[{conversation:wider.id},{conversation:same.id}]};
  const mixedAt=new Date(Date.now()+7200000).toISOString().slice(0,16);
  const mixed=await submit(mixedInput,await preview(mixedInput),{schedule:{...schedule,localAt:mixedAt}});
  const beforeMixed=await footprint();
  await db.prepare(`CREATE TRIGGER test_label_during_scheduled_staging AFTER UPDATE OF state ON nook_attachments
   WHEN NEW.conversation='${wider.id}' AND NEW.state='staged'
   BEGIN INSERT INTO nook_confidential_channels VALUES('${channel.id}'); END`).run();
  try{await withForwardClock(app,async drain=>{await drain(Date.parse(mixedAt+'Z'));await drain(Date.parse(mixedAt+'Z'))})}
  finally{await db.prepare('DROP TRIGGER test_label_during_scheduled_staging').run()}
  const mixedResult=(await call('/api/scheduled','GET',undefined,member.cookie)).items.find(row=>row.id===mixed.id);
  assert.equal(mixedResult.state,'complete','a refusal at commit still delivers to the approved subset');
  assert.equal(mixedResult.occurrences.length,1);
  assert.ok(mixedResult.reason.startsWith(wider.id+': '));
  assert.match(mixedResult.reason,refusal);
  const mixedCopy=await call('/api/messages/'+mixedResult.occurrences[0].message,'GET',undefined,member.cookie);
  assert.equal(mixedCopy.conversation,same.id);
  assert.equal(mixedCopy.forward.body,source.body);
  assert.equal(mixedCopy.attachments.length,1);
  const afterMixed=await footprint();
  assert.equal(afterMixed.objects.length,beforeMixed.objects.length+1);
  assert.deepEqual({...afterMixed,objects:afterMixed.objects.filter(key=>beforeMixed.objects.includes(key))},beforeMixed);

  assert.equal((await label(false)).confidential,false);
  const email='budget-admin@example.test';
  await call('/api/team/invitations','POST',{email,role:'admin',mode:'member',scopes:[channel.id]},ownerCookie);
  await call('/auth/invite','POST',{email,role:'admin',displayName:'Budget admin'},ownerCookie,202);
  const admin=await app.signIn(email);
  assert.equal((await label(true,admin.cookie)).confidential,true);
  const audit=(await call('/api/team/audit?kind=policy.confidentiality','GET',undefined,ownerCookie)).items;
  assert.ok(audit.some(row=>row.reason==='Confidential label removed'));
  assert.ok(audit.some(row=>row.actor===admin.user.id&&row.reason==='Confidential label added'));

  if(!process.env.NOOK_SKIP_BROWSER)await confidentialityBrowser({app,channel,wider,source,member});
 }finally{await app.close()}
});

async function confidentialityBrowser({app,channel,wider,source,member}){
 const {origin,ownerCookie}=app;
 const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'});
 assert.equal(setup.status,303);
 const browser=await chromium.launch({headless:true});
 try{
  const open=async(cookie,width)=>{
   const context=await browser.newContext({serviceWorkers:'block',viewport:{width,height:900}});
   const separator=cookie.indexOf('=');
   await context.addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:origin}]);
   const page=await context.newPage();
   await page.goto(origin+'/app?conversation='+channel.id+'&focus='+source.id);
   return page;
  };
  const owner=await open(ownerCookie,1440);
  await openConversationDetails(owner);
  const ownerSettings=owner.getByRole('region',{name:'Channel settings',exact:true});
  await ownerSettings.getByRole('button',{name:'Remove Confidential label',exact:true}).click();
  await expect(ownerSettings.getByRole('button',{name:'Mark as Confidential',exact:true})).toBeVisible();
  await ownerSettings.getByRole('button',{name:'Mark as Confidential',exact:true}).click();
  await expect(ownerSettings.getByRole('button',{name:'Remove Confidential label',exact:true})).toBeVisible();
  const page=await open(member.cookie,390);
  await openConversationDetails(page);
  const memberSettings=page.getByRole('region',{name:'Channel settings',exact:true});
  await expect(memberSettings).toContainText('Confidential. Forwarding from a confidential channel');
  await expect(memberSettings.getByRole('button',{name:/Confidential/})).toHaveCount(0);
  await page.goto(origin+'/app?conversation='+channel.id+'&focus='+source.id);
  const row=page.locator('[data-message="'+source.id+'"]').first();
  await clickMessageAction(row.getByLabel('More actions',{exact:true}));
  await row.getByRole('button',{name:'Forward',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Forward message',exact:true});
  await dialog.getByRole('checkbox',{name:'#'+wider.name,exact:true}).check();
  await dialog.getByRole('button',{name:'Review forward',exact:true}).click();
  await expect(dialog.getByRole('alert')).toHaveText(refusal);
  await expect(dialog.getByRole('region',{name:'Disclosure preview'})).toHaveCount(0);
 }finally{await browser.close()}
}
