import assert from 'node:assert/strict'
import {expect} from '@playwright/test'
import {browserWidths,evidenceDirectory} from './browser-support.mjs'

export async function requestDraftsBrowser({origin,owner,member,outsider,registered,request}){
 const bystander=await registered('RequestDraftBystander')
 const call=async(person,path,body,status=200,method=body?'POST':'GET')=>
  (await request('/api/'+path,{cookie:person.cookie,method,body,status})).data

 await browserWidths(async(width,open)=>{
  const author=await open({...owner,origin}),assignee=await open({...member,origin})
  try{
   const channel=await call(owner,'conversations',{name:'Draft requests '+width,kind:'private',participants:[member.user.id,bystander.user.id]})
   const base='conversations/'+channel.id
   const send=(person,body,parent=null)=>call(person,base+'/messages',{body,parent,intent:crypto.randomUUID()})
   const threadUrl=(thread,focus=thread)=>'/app?'+new URLSearchParams({view:'chat',conversation:channel.id,thread,focus})
   const review=author.page.getByRole('button',{name:'Review request draft',exact:true})
   const dialog=author.page.getByRole('dialog',{name:'Review request draft',exact:true})
   const name=member.user.name
   const openThread=async(thread,message=thread)=>{
    await author.page.goto(origin+threadUrl(thread.id))
    await expect(author.page.locator('.thread-log').getByText(message.body,{exact:true})).toBeVisible()
   }

   for(const [askText,replyText,replier] of [
    ['Could someone book the room?', 'Yes, I’ll do it.',member],
    [name+', could you do me a favor?', 'Yes, I’ll do it.',member],
    [name+', could you book the room?', 'No, I can’t do it.',member],
    [name+', could you book the room?', 'Yes, but only if Jo is there.',member],
    [name+', could you book the room?', 'I can do it.',member],
    [name+', could you book the room?', 'Yes, I’ll do it.',bystander],
   ]){
    const ask=await send(owner,askText),reply=await send(replier,replyText,ask.id)
    await openThread(ask,reply)
    await expect(review).toHaveCount(0)
   }

   const changedAsk=await send(owner,name+', could you book the room?')
   const earlierReply=await send(member,'Yes, I’ll do it.',changedAsk.id)
   const editedAsk=await call(owner,'messages/'+changedAsk.id,{
    body:name+', could you pay the room deposit?',version:changedAsk.version,
   },200,'PATCH')
   await openThread(editedAsk,earlierReply)
   await expect(review).toHaveCount(0)
   await call(owner,base+'/outcomes',{kind:'commitment',body:'pay the room deposit',assignee:member.user.id,source:changedAsk.id,
    draft:{thread:changedAsk.id,sourceVersion:editedAsk.version,agreement:earlierReply.id,agreementVersion:earlierReply.version}},409)

   const interrupted=await send(owner,name+', could you book the room?')
   const intervening=await send(bystander,'Could we move this to next week?',interrupted.id)
   const replyToInterruption=await send(member,'Yes, I’ll do it.',interrupted.id)
   await call(bystander,'messages/'+intervening.id,{delete:true,version:intervening.version},200,'PATCH')
   await openThread(interrupted,replyToInterruption)
   await expect(review).toHaveCount(0)

   const dismissed=await send(owner,'@'+name+' could you print the agenda?')
   await send(member,'I’ll print the agenda.',dismissed.id)
   await openThread(dismissed)
   await review.click()
   await dialog.getByRole('button',{name:'Dismiss draft',exact:true}).click()
   await expect(dialog).toHaveCount(0)
   await expect(review).toHaveCount(0)
   await author.page.reload()
   await expect(author.page.locator('.thread-log').getByText(dismissed.body,{exact:true})).toBeVisible()
   await expect(review).toHaveCount(0)
   await assignee.page.goto(origin+threadUrl(dismissed.id))
   await expect(assignee.page.getByRole('button',{name:'Review request draft',exact:true})).toBeVisible()
   assert.deepEqual(await call(owner,base+'/outcomes'),[],'viewing and dismissing drafts creates no request')

   const thread=await send(owner,'Set up the conference room')
   const ask=await send(owner,'@'+name+', could you book the conference room by 2026-12-07?',thread.id)
   const reply=await send(member,'Yes, I’ll do it.',thread.id)
   await call(outsider,base+'/messages/window?thread='+thread.id,undefined,403)
   const draftInput={kind:'commitment',body:'book the conference room',assignee:member.user.id,source:ask.id,
    draft:{thread:thread.id,sourceVersion:ask.version,agreement:reply.id,agreementVersion:reply.version}}
   await call(owner,base+'/outcomes',{...draftInput,assignee:bystander.user.id},409)
   await call(owner,base+'/outcomes',{...draftInput,draft:{...draftInput.draft,agreementVersion:reply.version+1}},409)
   await openThread(thread,reply)
   await review.click()
   const body=dialog.getByLabel('What needs to happen?',{exact:true}),due=dialog.getByLabel('Do by',{exact:true})
   await expect(body).toHaveValue('book the conference room')
   await expect(due).toHaveValue('2026-12-07')
   await expect(dialog.getByRole('link',{name:'Original ask'})).toHaveAttribute('href',threadUrl(thread.id,ask.id))
   await expect(dialog.getByRole('link',{name:'Agreement reply'})).toHaveAttribute('href',threadUrl(thread.id,reply.id))
   const edited='Book the conference room for 12 people'
   await body.fill(edited)
   await due.fill('2026-12-08')
   await dialog.getByRole('button',{name:'Send request',exact:true}).click()
   await expect(dialog).toHaveCount(0)
   await expect(review).toHaveCount(0)
   const [saved,...others]=await call(owner,base+'/outcomes')
   assert.deepEqual(others,[])
   assert.equal(saved.body,edited)
   assert.equal(saved.deadline,'2026-12-08')
   assert.equal(saved.assignee,member.user.id)
   assert.equal(saved.status,'proposed','agreement in chat leaves the request awaiting acceptance')
   assert.equal(saved.source,ask.id)
   assert.equal(saved.agreement,reply.id)
   await call(owner,base+'/outcomes',draftInput,409)
   await call(owner,'outcomes/'+saved.id,{action:'accept',version:saved.version},403,'PATCH')
   await call(member,'outcomes/'+saved.id,{action:'accept',version:saved.version-1},409,'PATCH')

   const outcomeUrl='/app?'+new URLSearchParams({view:'chat',conversation:channel.id,panel:'outcomes',focus:saved.id})
   await author.page.goto(origin+outcomeUrl)
   const card=page=>page.locator('article[data-outcome="'+saved.id+'"]')
   await expect(card(author.page).getByText('Awaiting agreement',{exact:true})).toBeVisible()
   await expect(card(author.page).getByRole('button',{name:'Accept',exact:true})).toHaveCount(0)
   await expect(card(author.page).getByRole('link',{name:'Original ask'})).toHaveAttribute('href',threadUrl(thread.id,ask.id))
   await card(author.page).getByRole('link',{name:'Agreement reply'}).click()
   await expect(author.page.locator('.thread-log').getByText(reply.body,{exact:true})).toBeVisible()

   await assignee.page.goto(origin+outcomeUrl)
   await expect(card(assignee.page).getByText(edited,{exact:true})).toBeVisible()
   await card(assignee.page).getByRole('button',{name:'Accept',exact:true}).click()
   await expect(card(assignee.page).getByText('Accepted',{exact:true})).toBeVisible()
   const [accepted]=await call(owner,base+'/outcomes')
   assert.equal(accepted.version,saved.version+1)
   assert.equal(accepted.status,'accepted')
   assert.equal(accepted.body,edited)
   if(width===390){
    await call(member,'messages/'+reply.id,{delete:true,version:reply.version},200,'PATCH')
    const [afterErase]=await call(owner,base+'/outcomes')
    assert.equal(afterErase.agreement,null)
    assert.equal(afterErase.agreementState,'deleted')
    assert.equal(afterErase.status,'accepted')
    await author.page.goto(origin+outcomeUrl)
    await expect(card(author.page).getByRole('link',{name:'Original ask'})).toBeVisible()
    await expect(card(author.page).getByRole('link',{name:'Agreement reply'})).toHaveCount(0)
   }
  }finally{await author.close();await assignee.close()}
 },evidenceDirectory('request-drafts'))
}
