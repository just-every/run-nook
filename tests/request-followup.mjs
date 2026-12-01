import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {installation} from './push/fixture.mjs'

export async function requestFollowupJourney({browser=false}={}){
 const midnight=Date.UTC(2034,0,17,8),deadline='2034-01-16'
 const app=await installation(undefined,{now:midnight-60000,workerOptions:{assets:{directory:resolve('dist/client'),binding:'ASSETS',run_worker_first:true}}})
 const {call,raw,ownerCookie,origin}=app
 const attention=(cookie,at)=>call('/api/attention','GET',undefined,cookie,200,at===undefined?{}:{'x-test-clock':String(at)})
 const followups=list=>list.items.filter(item=>item.id.startsWith('request-due:'))
 const patch=(outcome,cookie,action)=>call(`/api/outcomes/${outcome.id}`,'PATCH',{version:outcome.version,action},cookie)
 const triage=(item,cookie,action,until,status=200)=>call(`/api/attention/${item.id}`,'POST',{action,until},cookie,status)
 try{
  const channel=await call('/api/conversations','POST',{name:'Private deadlines',kind:'private'},ownerCookie)
  const path=`/api/conversations/${channel.id}`
  const recipient=await app.invite('deadline-recipient',channel.id)
  const peer=await app.invite('deadline-peer',channel.id)
  const {cookie}=recipient
  await call('/api/profile','POST',{zone:'America/Los_Angeles'},cookie)
  const source=await call(`${path}/messages`,'POST',{body:'Source discussion for the deadline',intent:'deadline-source'},ownerCookie)
  const request=(body,due=deadline)=>call(`${path}/outcomes`,'POST',{kind:'commitment',assignee:recipient.user.id,body,source:source.id,deadline:due},ownerCookie)
  const waiting=await request('Book the review room')
  const accepted=await patch(await request('Send the review invite'),cookie,'accept')
  const undated=await request('Prepare the agenda',null)
  const snoozed=await request('Share the room directions')
  const before=await attention(cookie,midnight-1)
  assert.deepEqual(followups(before),[],'the due day is inclusive in the assignee’s time zone')
  assert.equal(before.nextWakeAt,midnight)
  const normal=before.items.find(item=>item.outcome?.id===waiting.id)
  await triage(normal,cookie,'done')
  const originalNotice=before.items.find(item=>item.outcome?.id===snoozed.id)
  const originalWake=midnight+15*60000
  await triage(originalNotice,cookie,'snooze',originalWake)

  const due=await attention(cookie,midnight)
  const proposal=due.items.find(item=>item.outcome?.id===waiting.id)
  const commitment=due.items.find(item=>item.outcome?.id===accepted.id)
  assert.deepEqual([proposal.reason,proposal.outcome.status,proposal.outcome.version,proposal.outcome.source],['request-awaiting-agreement-overdue','proposed',waiting.version,source.id])
  assert.deepEqual([commitment.reason,commitment.outcome.status,commitment.outcome.version],['commitment-overdue','accepted',accepted.version])
  assert.equal(due.items.filter(item=>item.outcome?.id===accepted.id).length,1,'open original proposal and follow-up share one card')
  assert.equal(due.items.find(item=>item.outcome?.id===undated.id).reason,'commitment-proposal')
  assert.deepEqual(followups(await attention(peer.cookie)),[],'other channel members cannot see the assignee’s follow-ups')
  assert.deepEqual(followups(await attention(ownerCookie)),[])
  await triage(proposal,peer.cookie,'done',undefined,404)
  const snoozedId=`request-due:${snoozed.id}:${snoozed.version}`
  assert.ok(due.heldItems.some(item=>item.id===snoozedId),'an existing proposal snooze survives the overdue transition')
  assert.equal(due.items.some(item=>item.outcome?.id===snoozed.id),false)
  assert.equal(due.nextWakeAt,originalWake)
  assert.ok(followups(await attention(cookie,originalWake)).some(item=>item.id===snoozedId))
  await patch(snoozed,ownerCookie,'cancel')
  assert.equal((await attention(cookie)).items.some(item=>item.outcome?.id===snoozed.id),false,'cancellation clears the original notice as well')

  if(browser)await verifyRequestCards({origin,ownerCookie,cookie,midnight,waiting,accepted})

  const snoozeUntil=midnight+3600000
  await triage(proposal,cookie,'snooze',snoozeUntil)
  const held=await attention(cookie,snoozeUntil-1)
  assert.equal(held.items.some(item=>item.id===proposal.id),false)
  assert.ok(held.heldItems.some(item=>item.id===proposal.id))
  assert.equal(held.nextWakeAt,snoozeUntil)
  assert.ok(followups(await attention(cookie,snoozeUntil)).some(item=>item.id===proposal.id))
  await triage(proposal,cookie,'done')
  assert.equal(followups(await attention(cookie)).some(item=>item.id===proposal.id),false)
  assert.equal((await call(`${path}/outcomes`,'GET',undefined,cookie)).find(item=>item.id===waiting.id).status,'proposed')

  const newlyAccepted=await patch(waiting,cookie,'accept')
  const revised=followups(await attention(cookie)).find(item=>item.outcome.id===waiting.id)
  assert.deepEqual([revised.reason,revised.outcome.version],['commitment-overdue',newlyAccepted.version])
  assert.notEqual(revised.id,proposal.id)
  await triage(proposal,cookie,'done',undefined,404)
  if(!browser)await patch(accepted,cookie,'complete')
  assert.equal((await attention(cookie)).items.some(item=>item.outcome?.id===accepted.id),false,'completion clears the original notice as well')
  const completion=(await attention(ownerCookie)).items.find(item=>item.outcome?.id===accepted.id)
  assert.deepEqual([completion.reason,completion.outcome.status],['commitment-update','reported-complete'],'the requester still receives the completion update')
  await triage(commitment,cookie,'done',undefined,404)

  const waitingAtRevocation=await request('Send the meeting agenda')
  assert.ok(followups(await attention(cookie)).some(item=>item.outcome.id===waitingAtRevocation.id))
  await triage(revised,cookie,'snooze',snoozeUntil+3600000)
  const fnId=await loadWorkspaceId()
  const snapshot=async()=> {
   const response=await raw('/_serverFn/'+fnId,'GET',undefined,cookie,{'x-tsr-serverFn':'true'})
   assert.equal(response.status,200)
   return response.text()
  }
  assert.ok((await snapshot()).includes(newlyAccepted.id),'the authorized workspace includes the snoozed request')
  await call(`${path}/members`,'POST',{user:recipient.user.id,remove:true},ownerCookie)
  const removed=await attention(cookie)
  assert.equal(removed.items.some(item=>item.conversation===channel.id),false)
  assert.equal(removed.heldItems.some(item=>item.conversation===channel.id),false)
  assert.equal(removed.nextWakeAt,null)
  assert.ok(!(await snapshot()).includes(newlyAccepted.id),'the workspace signature must not expose a revoked request ID')
  await triage(revised,cookie,'done',undefined,404)
  await call(`${path}/outcomes`,'GET',undefined,cookie,403)
 }finally{await app.close()}
}

async function loadWorkspaceId(){
 const {readdir,readFile}=await import('node:fs/promises')
 for(const name of await readdir('dist/server/assets')){
  if(!name.startsWith('loaders-')||!name.endsWith('.js'))continue
  const source=await readFile(resolve('dist/server/assets',name),'utf8')
  const match=source.match(/id: "([a-f0-9]{64})",\s*name: "loadWorkspace"/)
  if(match)return match[1]
 }
 assert.fail('the emitted workspace loader must exist')
}

async function verifyRequestCards({origin,ownerCookie,cookie,midnight,waiting,accepted}){
 const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{origin,cookie:ownerCookie,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
 assert.equal(setup.status,303)
 const {chromium,expect}=await import('@playwright/test')
 const browser=await chromium.launch({channel:'chromium',headless:true})
 try{
  const page=await browser.newPage()
  const separator=cookie.indexOf('=')
  await page.context().addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:origin}])
  await page.clock.setFixedTime(midnight+1000)
  await page.goto(origin+'/app?view=attention')
  const waitingCard=page.locator('.attention-card').filter({hasText:waiting.body})
  const acceptedCard=page.locator('.attention-card').filter({hasText:accepted.body})
  await expect(waitingCard.getByText('Past due · Awaiting agreement',{exact:true})).toBeVisible()
  await expect(waitingCard.getByText(/Accept if you can take this on/)).toBeVisible()
  await expect(waitingCard.getByRole('button',{name:'Accept',exact:true})).toBeVisible()
  await expect(acceptedCard.getByText('Past due · Accepted commitment',{exact:true})).toBeVisible()
  await expect(acceptedCard.getByText(/Report done if the work is finished/)).toBeVisible()
  await expect(acceptedCard.getByRole('button',{name:'Report done',exact:true})).toBeVisible()
  await acceptedCard.getByRole('link',{name:'Open request',exact:true}).click()
  const request=page.locator(`#outcome-${accepted.id}`)
  await expect(request).toBeFocused()
  await request.getByRole('button',{name:'Report done',exact:true}).click()
  await expect(request.getByText('Reported done',{exact:true})).toBeVisible()
 }finally{await browser.close()}
}
