import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve} from 'node:path'
import {chromium,expect} from '@playwright/test'
import {openConversationDetails} from './conversation-details.mjs'
import {installation,until} from './push/fixture.mjs'

const day=86_400_000
const noProvider=async()=>assert.fail('Message retention does not call a provider')

test('NOOK-038 previews channel retention and the restarted alarm erases due content and files',{timeout:65_000},async t=>{
 const app=await installation(noProvider)
 t.after(()=>app.close())
 const {call,raw,db,ownerCookie}=app
 const post=(path,body,cookie=ownerCookie)=>call(path,'POST',body,cookie)
 const get=(path,cookie=ownerCookie)=>call(path,'GET',undefined,cookie)
 const room=await post('/api/conversations',{kind:'private',name:'Retention test'})
 const member=await app.invite('reader',room.id)
 const other=await post('/api/conversations',{kind:'channel',name:'Keep this history'})
 const outsider=await app.invite('outsider',other.id)
 const unreadable=await post('/api/conversations',{kind:'private',name:'Private without owner'},member.cookie)
 const dm=await post('/api/conversations',{kind:'dm',name:'Direct',participants:[member.user.id]})
 const policy=`/api/channels/${room.id}/retention`,history=`/api/conversations/${room.id}/messages`
 const preview=(days,cookie=ownerCookie)=>post(policy,{days},cookie)
 const save=(days,preview,cookie=ownerCookie,status=200)=>call(policy,'PATCH',{days,preview},cookie,status)
 const send=(conversation,body,extra={})=>post(`/api/conversations/${conversation}/messages`,{body,intent:crypto.randomUUID(),...extra})
 const find=async()=> (await get('/api/search?q=retentionsample&conversation='+room.id,member.cookie)).items

 assert.deepEqual(await get(policy),{days:null,version:0})
 for(const actor of [member,outsider]){
  await call(policy,'GET',undefined,actor.cookie,403)
  await call(policy,'POST',{days:1},actor.cookie,403)
  await save(1,'unused',actor.cookie,403)
 }
 await call(policy,'GET',undefined,'',401)
 await call(`/api/channels/${unreadable.id}/retention`,'POST',{days:1},ownerCookie,403)
 await call(`/api/channels/${dm.id}/retention`,'POST',{days:1},ownerCookie,403)
 await call(policy,'POST',{days:1.5},ownerCookie,400)
 await save(1,undefined,ownerCookie,400)

 const file=await post(`/api/conversations/${room.id}/attachments`,{
  name:'retention.txt',mime:'text/plain',data:Buffer.from('An expiring attachment.').toString('base64'),intent:crypto.randomUUID(),
 })
 const original=await send(room.id,'retentionsample original text',{attachments:[file.id]})
 const old=await call('/api/messages/'+original.id,'PATCH',{body:'retentionsample revised text',version:1},ownerCookie)
 const previous=await preview(1)
 const reply=await send(room.id,'retentionsample newer reply',{parent:old.id})
 await save(1,previous.token,ownerCookie,409)
 const keep=await send(other.id,'retentionsample other channel')
 const direct=await send(dm.id,'retentionsample direct conversation')

 // Only the fixture ages stored posts. Every write, preview and assertion of
 // visibility goes through the same application doors participants use.
 const expiry=Date.now()+10_000
 await db.prepare('UPDATE nook_messages SET created=? WHERE id IN (?,?,?)')
  .bind(new Date(expiry-day).toISOString(),old.id,keep.id,direct.id).run()
 const review=await preview(1)
 assert.equal(review.expiresNow,0)
 assert.deepEqual(review.messages.map(row=>row.id),[old.id,reply.id])
 assert.equal(review.messages[0].expiresAt,expiry)
 assert.match(review.messages[0].excerpt,/revised text/)
 assert.equal((await raw('/api/attachments/'+file.id+'/download','GET',undefined,member.cookie)).status,200)
 assert.ok((await find()).some(item=>item.id===old.id))
 const object=await db.prepare('SELECT object_key FROM nook_attachments WHERE id=?').bind(file.id).first()
 assert.ok(await (await app.mf.getR2Bucket('FILES')).head(object.object_key))

 const longer=await preview(2)
 assert.deepEqual(await save(2,longer.token),{days:2,version:1})
 const off=await preview(null)
 assert.deepEqual(await save(null,off.token),{days:null,version:2})
 await save(1,review.token,ownerCookie,409)
 const current=await preview(1)
 assert.deepEqual(await save(1,current.token),{days:1,version:3})
 assert.ok((await get(history,member.cookie)).some(row=>row.id===old.id&&!row.deleted))
 // Reload the emitted Worker at the exact expiry boundary. Depending on when
 // the first hint ran, the persisted alarm is either an immediate wakeup or
 // one already armed for the fixture's expiry time on the host clock.
 await app.restartAt(expiry)
 const bucket=await app.mf.getR2Bucket('FILES')
 await until(async()=>await bucket.head(object.object_key)===null,'expired attachment bytes removed by the alarm')

 const tombstone=(await get(history,member.cookie)).find(row=>row.id===old.id)
 assert.equal(tombstone?.body??'','')
 assert.ok(!tombstone||tombstone.deleted)
 assert.ok(!(await find()).some(row=>row.id===old.id))
 await call('/api/attachments/'+file.id+'/download','GET',undefined,member.cookie,404)
 assert.equal((await db.prepare('SELECT count(*) AS total FROM nook_revisions WHERE message=?').bind(old.id).first()).total,0)
 const thread=await get(history+'/window?thread='+old.id,member.cookie)
 assert.ok(thread.items.some(row=>row.id===reply.id&&row.body==='retentionsample newer reply'))
 assert.ok((await find()).some(row=>row.id===reply.id))
 assert.ok((await get(`/api/conversations/${other.id}/messages`)).some(row=>row.id===keep.id&&!row.deleted))
 assert.ok((await get(`/api/conversations/${dm.id}/messages`)).some(row=>row.id===direct.id&&!row.deleted))
 assert.deepEqual(await get(policy),{days:1,version:3})
 assert.ok((await get('/api/team/audit?format=json')).items.some(row=>row.kind==='policy.retention'))

 for(let index=0;index<20;index++)await send(other.id,'Retention preview page '+index)
 const publicPolicy=`/api/channels/${other.id}/retention`
 const first=await post(publicPolicy,{days:1}),second=await post(publicPolicy,{days:1,after:first.next,preview:first.token})
 assert.equal(first.expiresNow,1)
 assert.equal(first.messages[0].id,keep.id)
 assert.equal(first.messages.length,20)
 assert.equal(second.messages.length,1)
 assert.ok(!first.messages.some(row=>row.id===second.messages[0].id))
 assert.equal(second.next,null)
})

test('NOOK-038 owners can preview and save retention from channel details on desktop and phone',{timeout:65_000},async t=>{
 const app=await installation(noProvider,{workerOptions:{assets:{directory:resolve('dist/client'),binding:'ASSETS',run_worker_first:true}}})
 t.after(()=>app.close())
 const {call,raw,ownerCookie,origin}=app
 const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
 assert.equal(setup.status,303,await setup.text())
 const browser=await chromium.launch({headless:true})
 t.after(()=>browser.close())
 for(const width of [1440,390]){
  const channel=await call('/api/conversations','POST',{kind:'private',name:'Retention '+width},ownerCookie)
  const phrase='Review this retention sample '+width
  await call(`/api/conversations/${channel.id}/messages`,'POST',{body:phrase,intent:crypto.randomUUID()},ownerCookie)
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width,height:900}})
  try{
   const equal=ownerCookie.indexOf('=')
   await context.addCookies([{name:ownerCookie.slice(0,equal),value:ownerCookie.slice(equal+1),url:origin}])
   const page=await context.newPage()
   await page.goto(origin+'/app?conversation='+channel.id)
   await expect(page.getByText(phrase,{exact:true})).toBeVisible()
   await openConversationDetails(page)
   const section=page.getByRole('region',{name:'Message retention'})
   const input=section.getByLabel('Retention in days')
   await expect(input).toHaveValue('')
   await input.fill('14')
   await section.getByRole('button',{name:'Preview expiry'}).click()
   await expect(section.getByText(phrase)).toBeVisible()
   await section.getByRole('button',{name:'Save message retention'}).click()
   await expect(section.getByText('Messages expire after 14 days.')).toBeVisible()
   const saved=await raw(`/api/channels/${channel.id}/retention`,'GET',undefined,ownerCookie)
   assert.deepEqual(await saved.json(),{days:14,version:1})
  }finally{await context.close()}
 }
})
