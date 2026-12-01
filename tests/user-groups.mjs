import assert from 'node:assert/strict'

export async function userGroupsJourney({get,post,owner,member,outsider,registered,check}){
 await check('NOOK-060 owner groups, current channel audience and idempotent group Attention',async()=>{
  const [departed,recipient,other]=await Promise.all(['GroupDeparted','GroupRecipient','GroupNonmember'].map(registered))
  const actors=[owner,member,outsider,departed,recipient,other]
  const room=(await post('/api/conversations',{name:'Design review',kind:'private',participants:[member.user.id,departed.user.id,recipient.user.id,other.user.id]})).data
  const roomPath='/api/conversations/'+room.id,groupsPath='/api/team/user-groups'
  const members=[owner,member,outsider,departed,recipient].map(actor=>actor.user.id)
  await get(groupsPath,member.cookie,403)
  await post(groupsPath,{handle:'design',members},member.cookie,403)
  await post(groupsPath,{handle:'channel',members},owner.cookie,400)
  await post(groupsPath,{handle:'design',members:[crypto.randomUUID()]},owner.cookie,400)
  assert.deepEqual((await post(groupsPath,{handle:'design',members})).data,{handle:'design',members})
  await post(groupsPath,{handle:'design',members:[other.user.id]},owner.cookie,409)
  assert.deepEqual((await get(groupsPath)).data.find(group=>group.handle==='design').members.sort(),members.slice().sort())
  await get(roomPath+'/user-groups',outsider.cookie,403)
  const audience=async()=>(await get(roomPath+'/user-groups',member.cookie)).data
  const people=(...actors)=>actors.map(({user:{id,name}})=>({id,name}))
  assert.deepEqual(await audience(),[{handle:'design',recipients:people(departed,recipient,owner)}])
  await post('/api/team/remove',{conversation:room.id,user:departed.user.id})
  assert.deepEqual(await audience(),[{handle:'design',recipients:people(recipient,owner)}])
  await get(roomPath+'/user-groups',departed.cookie,403)

  const dm=(await post('/api/conversations',{name:'Group scope control',kind:'dm',participants:[member.user.id]})).data
  assert.deepEqual((await get('/api/conversations/'+dm.id+'/user-groups',member.cookie)).data,[])
  await post('/api/conversations/'+dm.id+'/messages',{body:'@design',groupMentions:['design'],intent:crypto.randomUUID()},member.cookie,400)
  await post(roomPath+'/messages',{body:'No token here',groupMentions:['design'],intent:crypto.randomUUID()},member.cookie,400)
  const attention=async(actor,id)=>(await get('/api/attention',actor.cookie)).data.items.filter(item=>item.message?.id===id).map(item=>item.reason)
  const plain=(await post(roomPath+'/messages',{body:'Use @design as a label',intent:crypto.randomUUID()},member.cookie)).data
  assert.deepEqual(await attention(owner,plain.id),[],'plain text does not select a group')

  const intent={body:'Please review the drawings, @design',groupMentions:['design'],mentions:[owner.user.id],intent:crypto.randomUUID()}
  const send=()=>post(roomPath+'/messages',intent,member.cookie)
  const [first,concurrent]=await Promise.all([send(),send()])
  assert.equal(concurrent.data.id,first.data.id)
  const expected=[['mention'],[],[],[],['mention'],[]]
  assert.deepEqual(await Promise.all(actors.map(actor=>attention(actor,first.data.id))),expected)
  const posted=async id=>(await get(roomPath+'/messages',other.cookie)).data.find(message=>message.id===id)
  assert.deepEqual((await posted(first.data.id)).notified,people(owner,recipient),'another channel member sees the committed recipients without duplicates')
  await post(roomPath+'/members',{user:departed.user.id})
  assert.equal((await send()).data.id,first.data.id)
  assert.deepEqual(await Promise.all(actors.map(actor=>attention(actor,first.data.id))),expected)
  assert.deepEqual((await posted(first.data.id)).notified,people(owner,recipient),'a rejoined member is not added to the old audience')
  await post(roomPath+'/messages',{...intent,groupMentions:[]},member.cookie,409)

  await post(groupsPath,{handle:'channel-design',members:[recipient.user.id]})
  const hyphenated=(await post(roomPath+'/messages',{body:'A narrower note for @channel-design',groupMentions:['channel-design'],intent:crypto.randomUUID()},member.cookie)).data
  assert.equal((await posted(hyphenated.id)).broadcast,null)
  assert.deepEqual(await Promise.all(actors.map(actor=>attention(actor,hyphenated.id))),[[],[],[],[],['mention'],[]])
 })
}

export async function userGroupsBrowser({post,origin,owner,member,outsider,check}){
 await check('NOOK-060 create a group in Team and preview its recipients in the composer at both widths',async()=>{
  const {chromium,expect}=await import('@playwright/test'),{keyed}=await import('./dev-key.mjs')
  const browser=await keyed(chromium).launch({headless:true})
  try{
   for(const width of [1440,390]){
    const handle='channel-design-'+width
    const channel=(await post('/api/conversations',{name:'User groups '+width,kind:'private',participants:[member.user.id]})).data
    const settings=await browser.newPage({viewport:{width,height:900}}),chat=await browser.newPage({viewport:{width,height:900}})
    try{
     for(const [page,actor] of [[settings,owner],[chat,member]]){
      const [name,...value]=actor.cookie.split('=')
      await page.context().addCookies([{name,value:value.join('='),url:origin}])
     }
     await settings.goto(origin+'/app?view=team')
     const groups=settings.getByRole('region',{name:'User groups',exact:true})
     await groups.getByLabel('Group handle').fill(handle)
     for(const actor of [owner,member,outsider]){
      await groups.getByLabel('Find group members').fill(actor.user.name)
      await groups.getByRole('checkbox',{name:actor.user.name,exact:false}).check()
     }
     await groups.getByRole('button',{name:'Create user group'}).click()
     await expect(groups.getByRole('status')).toHaveText(`Created @${handle}.`)

     await chat.goto(origin+'/app?conversation='+channel.id)
     const composer=chat.locator('form.composer'),text=composer.getByRole('textbox',{name:'Message '+channel.name})
     await text.fill('Can you review this? @channel-des')
     await composer.getByText('Format, mention or emoji',{exact:true}).click()
     await composer.getByLabel('Find a mention').fill(handle)
     await composer.getByRole('group',{name:'User group mentions'}).getByRole('button',{name:'@'+handle,exact:true}).click()
     await expect(text).toHaveValue('Can you review this? @'+handle+' ')
     await expect(composer.getByText('Channel-wide mentions', {exact:false})).toHaveCount(0)
     const preview=composer.getByRole('group',{name:'Group recipients',exact:true})
     await expect(preview).toContainText('Will notify '+owner.user.name)
     await expect(preview).not.toContainText(outsider.user.name)
     await expect(preview).not.toContainText(member.user.name)
     assert.ok(await chat.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
     const response=chat.waitForResponse(r=>r.url().includes(`/api/conversations/${channel.id}/messages?`)&&r.request().method()==='POST')
     await composer.getByRole('button',{name:'Send',exact:true}).click()
     assert.equal((await response).status(),200)
     const message=chat.locator('.message').filter({hasText:'Can you review this? @'+handle})
     await expect(message.getByText('Can you review this? @'+handle,{exact:true})).toBeVisible()
     await expect(message.getByText('Notified: '+owner.user.name,{exact:true})).toBeVisible()
     await settings.goto(origin+'/app?view=attention')
     await expect(settings.getByText('Can you review this? @'+handle,{exact:true})).toBeVisible()
     if(width===1440){
      const prefix='x'.repeat(39996),longText=prefix+'\t@'+handle
      await text.fill(longText)
      await composer.getByLabel('Find a mention').fill(handle)
      await composer.getByRole('group',{name:'User group mentions'}).getByRole('button',{name:'@'+handle,exact:true}).click()
      await expect(text).toHaveValue(longText)
      await composer.getByRole('button',{name:'Split into messages'}).click()
      await expect(text).toBeEmpty({timeout:15000})
      const splitMention=chat.locator('.message').filter({has:chat.getByText('@'+handle,{exact:true})})
      await expect(splitMention.getByText('Notified: '+owner.user.name,{exact:true})).toBeVisible()
     }
    }finally{await Promise.all([settings.close(),chat.close()])}
   }
  }finally{await browser.close()}
 })
}
