import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {expect} from '@playwright/test'
import {browserWidths,checkScreen,evidenceDirectory} from './browser-support.mjs'

// NOOK-070 at 1440 and 390: named and anonymous polls, live results in a second session and final counts.
export async function pollsBrowser({origin,owner,member,room,destination=evidenceDirectory('polls')}){
 await browserWidths(async(width,open)=>{
  const errors=[],manager=await open({cookie:owner.cookie,origin},{errors}),reader=await open({cookie:member.cookie,origin}),url=origin+'/app?conversation='+room.id
  try{
   const {page}=manager,mine=reader.page,named='Which day for the launch review? '+width,anonymous='Which rooms should we book? '+width
   const openPoll=async()=>{await page.getByLabel('Conversation options',{exact:true}).click();await page.getByRole('button',{name:'Create poll',exact:true}).click()};
   await page.goto(url);await openPoll()
   const form=page.getByRole('form',{name:'Create a poll'});if(width===1440)await expect(form.getByLabel('Question',{exact:true})).toBeFocused();await form.getByLabel('Question',{exact:true}).fill(named);await form.getByLabel('Option 1',{exact:true}).fill('Tuesday');await form.getByLabel('Option 2',{exact:true}).fill('Wednesday')
   await form.getByRole('button',{name:'Add option',exact:true}).click();await form.getByLabel('Option 3',{exact:true}).fill('Thursday');await form.getByRole('button',{name:'Remove option 3',exact:true}).click()
   await expect(form.getByLabel('Option 3',{exact:true})).toHaveCount(0)
   const visibility=form.getByLabel('Vote visibility',{exact:true})
   await expect(visibility).toHaveValue('anonymous')
   await visibility.selectOption('named')
   await expect(form.getByText('Conversation members and authorized exports',{exact:false})).toBeVisible()
   await checkScreen(page,destination,'poll-create-'+width,errors)
   await form.getByRole('button',{name:'Post poll',exact:true}).click()
   const card=page.getByRole('region',{name:'Poll: '+named,exact:true});await expect(card).toBeVisible()
   await mine.goto(url);const theirs=mine.getByRole('region',{name:'Poll: '+named,exact:true});await expect(theirs).toBeVisible();await expect(theirs.getByText('Named poll · members can see who voted',{exact:false})).toBeVisible()
   await card.getByLabel(/^Tuesday/).check();await card.getByRole('button',{name:'Vote',exact:true}).click()
   const option=(region,label)=>region.locator('.poll-option').filter({hasText:label})
   await expect(option(theirs,'Tuesday').locator('.poll-voters')).toHaveText('Owner')
   await theirs.getByLabel(/^Wednesday/).check();await theirs.getByRole('button',{name:'Vote',exact:true}).click()
   await expect(theirs.getByRole('button',{name:'Change vote',exact:true})).toBeVisible()
   await expect(option(card,'Wednesday').locator('.poll-count')).toHaveText('1')
   await expect(option(card,'Wednesday').locator('.poll-voters')).toHaveText(member.user.name)
   await theirs.getByLabel(/^Tuesday/).check();await theirs.getByRole('button',{name:'Change vote',exact:true}).click()
   await expect(option(card,'Wednesday').locator('.poll-count')).toHaveText('0')
   await expect(option(card,'Wednesday').locator('.poll-voters')).toHaveCount(0)
   await expect(option(card,'Tuesday').locator('.poll-count')).toHaveText('2')
   await expect(option(card,'Tuesday').locator('.poll-voters')).toContainText(member.user.name)
   await checkScreen(page,destination,'poll-named-'+width,errors)
   await card.getByRole('button',{name:'Close poll',exact:true}).click();await expect(card.getByText('closed · final count',{exact:false})).toBeVisible();await expect(card.getByRole('button',{name:'Vote'})).toHaveCount(0)
   await expect(theirs.getByText('closed · final count',{exact:false})).toBeVisible()
   await expect(option(theirs,'Tuesday').locator('.poll-count')).toHaveText('2')
   await expect(option(theirs,'Tuesday').locator('.poll-voters')).toHaveText(member.user.name+', Owner')

   await openPoll()
   const second=page.getByRole('form',{name:'Create a poll'});await second.getByLabel('Question',{exact:true}).fill(anonymous);await second.getByLabel('Option 1',{exact:true}).fill('Atrium');await second.getByLabel('Option 2',{exact:true}).fill('Studio')
   await second.getByLabel('Allow several choices').check();await second.getByRole('button',{name:'Post poll',exact:true}).click()
   await mine.reload();const secret=mine.getByRole('region',{name:'Poll: '+anonymous,exact:true});await secret.getByLabel(/^Atrium/).check();await secret.getByLabel(/^Studio/).check();await secret.getByRole('button',{name:'Vote',exact:true}).click()
   await expect(secret.getByRole('button',{name:'Change vote',exact:true})).toBeVisible();await expect(secret.getByText('Anonymous poll · counts only',{exact:false})).toBeVisible();await expect(secret.locator('.poll-voters')).toHaveCount(0)
   const anonymousCard=page.getByRole('region',{name:'Poll: '+anonymous,exact:true})
   await expect(option(anonymousCard,'Studio').locator('.poll-count')).toHaveText('1')
   await secret.getByLabel(/^Studio/).uncheck()
   await secret.getByRole('button',{name:'Change vote',exact:true}).click()
   await expect(option(anonymousCard,'Studio').locator('.poll-count')).toHaveText('0')
   await expect(anonymousCard.locator('.poll-voters')).toHaveCount(0)
   await anonymousCard.getByRole('button',{name:'Close poll',exact:true}).click()
   await expect(secret.getByText('closed · final count',{exact:false})).toBeVisible()
   await expect(option(secret,'Atrium').locator('.poll-count')).toHaveText('1')
   await expect(option(secret,'Studio').locator('.poll-count')).toHaveText('0')
   await checkScreen(mine,destination,'poll-anonymous-'+width,[])
   if(width===1440){
    await page.getByRole('button',{name:'Members and details',exact:true}).click()
    const exporter=page.getByRole('region',{name:'Readable export',exact:true})
    await exporter.getByLabel(/I will keep downloaded copies private/).check()
    await exporter.getByRole('button',{name:'Prepare conversation',exact:true}).click()
    const downloadButton=exporter.getByRole('button',{name:'Download offline HTML',exact:true})
    await expect(downloadButton).toBeEnabled({timeout:20000})
    const [download]=await Promise.all([page.waitForEvent('download'),downloadButton.click()])
    const offline=await page.context().newPage()
    try{
     await offline.setContent(await readFile(await download.path(),'utf8'))
     const results=question=>offline.locator('article').filter({has:offline.getByText(question,{exact:true})}).getByRole('list',{name:'Poll results'})
     await expect(results(named).getByRole('listitem')).toHaveText([`Tuesday · 2 votes · ${member.user.name}, Owner`,'Wednesday · 0 votes'])
     await expect(results(anonymous).getByRole('listitem')).toHaveText(['Atrium · 1 vote','Studio · 0 votes'])
    }finally{await offline.close()}
   }
  }finally{await manager.close();await reader.close()}
 },destination)
}
