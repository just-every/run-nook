import assert from 'node:assert/strict'
import {expect} from '@playwright/test'
import {invite} from './auth-support.mjs'

export async function offlineOutboxBrowser({browser,origin,owner}){
 const member=await invite(origin,owner.cookie,'OfflineOutboxMember')
 const [ownerContext,memberContext]=await Promise.all([owner,member].map(async actor=>{
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}})
  const [name,...value]=actor.cookie.split('=')
  await context.addCookies([{name,value:value.join('='),url:origin}])
  return context
 }))
 try{
  const post=async(path,data,status=200)=>{
   const response=await ownerContext.request.post(origin+path,{headers:{origin},data})
   assert.equal(response.status(),status,await response.text())
   return response.json()
  }
  const room=await post('/api/conversations',{name:'Offline outbox',kind:'private',participants:[member.user.id]})
  const messages=`/api/conversations/${room.id}/messages`
  const root=await post(messages,{body:'Outbox thread root',intent:crypto.randomUUID()})
  const roomUrl=`${origin}/app?conversation=${room.id}&thread=${root.id}`
  const observer=await ownerContext.newPage()
  let sender=await memberContext.newPage()
  await Promise.all([observer.goto(roomUrl),sender.goto(roomUrl)])
  for(const page of [observer,sender])await expect(page.locator('.nook-app')).toHaveAttribute('data-live-connected','true')

  const bodies={first:'First queued channel message',second:'Second queued channel message',reply:'Queued thread reply with lost acknowledgement',online:'Ordinary send with lost acknowledgement',revoked:'Queued privately before membership was revoked',signedOut:'Queued message to clear on sign-out'}
  const visiblePost=(page,body)=>page.locator('.message-body').getByText(body,{exact:true})
  const storedText=(page,body)=>page.evaluate(body=>Object.keys(localStorage).some(key=>(key.startsWith('nook:message-outbox:')||key.startsWith('nook:drafts:'))&&localStorage.getItem(key)?.includes(body)),body)
  const attempts=[]
  let incompleteReceipts=0,allowOnlineReplay=false
  await memberContext.route(url=>url.pathname===messages,async route=>{
   if(route.request().method()!=='POST')return route.continue()
   const payload=route.request().postDataJSON()
   const firstAttempt=!attempts.some(item=>item.payload.body===payload.body)
   if(payload.body===bodies.online&&!firstAttempt&&!allowOnlineReplay){
    incompleteReceipts++
    return route.fulfill({json:{}})
   }
   if(payload.body===bodies.signedOut)return route.fulfill({status:503,json:{error:'Temporarily unavailable'}})
   const response=await route.fetch()
   attempts.push({payload,status:response.status(),result:await response.json()})
   if(firstAttempt&&[bodies.reply,bodies.online].includes(payload.body))await route.abort('failed')
   else await route.fulfill({response})
  })

  await memberContext.setOffline(true)
  const message=()=>sender.getByRole('textbox',{name:'Message '+room.name,exact:true})
  const reply=sender.getByRole('textbox',{name:'Reply in thread',exact:true})
  for(const body of [bodies.first,bodies.second]){
   await message().fill(body)
   await sender.getByRole('button',{name:'Queue message',exact:true}).click()
   await expect(message()).toHaveValue('')
  }
  await reply.fill(bodies.reply)
  await reply.press('Enter')
  await expect(reply).toHaveValue('')
  await expect(sender.getByText('2 messages queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  await expect(sender.getByText('1 reply queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  for(const body of [bodies.first,bodies.second,bodies.reply])await expect(visiblePost(observer,body)).toHaveCount(0)
  assert.deepEqual(attempts,[],'offline queueing makes no message POSTs')

  await memberContext.setOffline(false)
  for(const body of [bodies.first,bodies.second,bodies.reply])await expect(visiblePost(observer,body)).toHaveCount(1)
  await expect(sender.getByText(/queued\. Nook sends/)).toHaveCount(0)
  assert.deepEqual(attempts.map(item=>item.payload.body),[bodies.first,bodies.second,bodies.reply,bodies.reply])
  assert.ok(attempts.every(item=>item.status===200))
  const [, ,lost,retried]=attempts
  assert.equal(lost.payload.parent,root.id)
  assert.equal(lost.payload.expectedAuthor,member.user.id)
  assert.deepEqual(retried.payload,lost.payload,'reconnect retries the exact saved send intent')
  assert.equal(retried.result.id,lost.result.id,'the replay returns the committed reply')
  await expect(sender.locator('.thread-log').getByText(bodies.reply,{exact:true})).toHaveCount(1)
  await expect(observer.locator('.thread-log').getByText(bodies.reply,{exact:true})).toBeVisible()

  // A dropped response can happen while the browser still reports being online.
  await message().fill(bodies.online)
  await message().press('Enter')
  await expect(message()).toHaveValue('')
  await expect.poll(()=>incompleteReceipts).toBeGreaterThanOrEqual(2)
  await expect(sender.getByText('1 message queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  assert.equal(await storedText(sender,bodies.online),true)
  await sender.close()
  allowOnlineReplay=true
  sender=await memberContext.newPage()
  await sender.goto(roomUrl)
  await expect.poll(()=>storedText(sender,bodies.online)).toBe(false)
  const [onlineSend,onlineReplay]=attempts.filter(item=>item.payload.body===bodies.online)
  assert.equal(onlineSend.status,200)
  assert.equal(onlineReplay.status,200)
  assert.deepEqual(onlineReplay.payload,onlineSend.payload,'an unfinished online send keeps its intent across reopening')
  assert.equal(onlineReplay.result.id,onlineSend.result.message.id)
  await expect(visiblePost(observer,bodies.online)).toHaveCount(1)

  // An account switch in another tab must never post this member's saved text as the owner.
  const mismatch=await post(messages,{...lost.payload,body:'Wrong-account replay',intent:crypto.randomUUID()},403)
  assert.match(mismatch.error,/different signed-in account/)
  await memberContext.setOffline(true)
  await message().fill(bodies.revoked)
  await message().press('Enter')
  await expect(sender.getByText('1 message queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  await post(`/api/conversations/${room.id}/members`,{user:member.user.id,remove:true})
  await memberContext.setOffline(false)
  await expect(sender.getByRole('alert').filter({hasText:'A queued message could not be sent. Conversation access denied'})).toBeVisible()
  await expect(message()).toHaveCount(0)
  assert.equal(await storedText(sender,bodies.revoked),false)
  assert.equal(attempts.filter(item=>item.payload.body===bodies.revoked&&item.status===403).length,1)

  await post(`/api/conversations/${room.id}/members`,{user:member.user.id})
  await sender.goto(roomUrl)
  await expect(sender.locator('.nook-app')).toHaveAttribute('data-live-connected','true')
  await expect(message()).toBeEditable()
  await memberContext.setOffline(true)
  await message().fill(bodies.signedOut)
  await message().press('Enter')
  await expect(sender.getByText('1 message queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  await memberContext.setOffline(false)
  await sender.goto(`${origin}/app?view=you`)
  assert.equal(await storedText(sender,bodies.signedOut),true)
  await sender.getByRole('button',{name:'Sign out',exact:true}).click()
  await sender.waitForURL(url=>url.pathname==='/signin')
  assert.equal(await storedText(sender,bodies.signedOut),false)

  const history=await ownerContext.request.get(origin+messages)
  assert.equal(history.status(),200)
  const posts=await history.json()
  assert.equal(posts.filter(item=>item.body===bodies.reply).length,1)
  assert.equal(posts.filter(item=>item.body===bodies.online).length,1)
  assert.ok(posts.every(item=>![bodies.revoked,bodies.signedOut,'Wrong-account replay'].includes(item.body)))
  console.log('PASS NOOK-021 web outbox queues posts and replies, retries exact intents once, reports revoked access and clears queued text at sign-out')
 }finally{
  await Promise.all([ownerContext.close(),memberContext.close()])
 }
}
