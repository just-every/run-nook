import assert from 'node:assert/strict'
import {expect} from '@playwright/test'

export async function offlineOutboxBrowser({browser,origin,owner,member}){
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
  const [observer,sender]=await Promise.all([ownerContext.newPage(),memberContext.newPage()])
  await Promise.all([observer.goto(roomUrl),sender.goto(roomUrl)])
  for(const page of [observer,sender])await expect(page.locator('.nook-app')).toHaveAttribute('data-live-connected','true')

  const bodies={first:'First queued channel message',second:'Second queued channel message',reply:'Queued thread reply with lost acknowledgement',revoked:'Queued privately before membership was revoked'}
  const visiblePost=(page,body)=>page.locator('.message-body').getByText(body,{exact:true})
  const attempts=[]
  await memberContext.route(url=>url.pathname===messages,async route=>{
   if(route.request().method()!=='POST')return route.continue()
   const payload=route.request().postDataJSON()
   const firstReply=payload.body===bodies.reply&&!attempts.some(item=>item.payload.body===bodies.reply)
   const response=await route.fetch()
   attempts.push({payload,status:response.status(),result:await response.json()})
   if(firstReply)await route.abort('failed')
   else await route.fulfill({response})
  })

  await memberContext.setOffline(true)
  const message=sender.getByRole('textbox',{name:'Message '+room.name,exact:true})
  const reply=sender.getByRole('textbox',{name:'Reply in thread',exact:true})
  for(const body of [bodies.first,bodies.second]){
   await message.fill(body)
   await sender.getByRole('button',{name:'Queue message',exact:true}).click()
   await expect(message).toHaveValue('')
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

  // An account switch in another tab must never post this member's saved text as the owner.
  await post(messages,{...lost.payload,body:'Wrong-account replay',intent:crypto.randomUUID()},403)
  await memberContext.setOffline(true)
  await message.fill(bodies.revoked)
  await message.press('Enter')
  await expect(sender.getByText('1 message queued. Nook sends them when connected.',{exact:true})).toBeVisible()
  await post(`/api/conversations/${room.id}/members`,{user:member.user.id,remove:true})
  await memberContext.setOffline(false)
  await expect(sender.getByRole('alert').filter({hasText:'A queued message could not be sent. Conversation access denied'})).toBeVisible()
  await expect(message).toHaveCount(0)
  assert.equal(attempts.filter(item=>item.payload.body===bodies.revoked&&item.status===403).length,1)
  const history=await ownerContext.request.get(origin+messages)
  assert.equal(history.status(),200)
  const posts=await history.json()
  assert.equal(posts.filter(item=>item.body===bodies.reply).length,1)
  assert.ok(posts.every(item=>![bodies.revoked,'Wrong-account replay'].includes(item.body)))
  console.log('PASS NOOK-021 web outbox queues channel posts and thread replies, replays a lost acknowledgement once, and reports revoked access')
 }finally{
  await Promise.all([ownerContext.close(),memberContext.close()])
 }
}
