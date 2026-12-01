import {expect} from '@playwright/test'
import {browserWidths,evidenceDirectory} from './browser-support.mjs'
import {openConversationDetails} from './conversation-details.mjs'

export async function reactionWorkflowBrowser({origin,post,owner,member}){
 await browserWidths(async(width,session)=>{
  const room=(await post('/api/conversations',{name:'Reaction request '+width,kind:'private',participants:[member.user.id]})).data
  const {page,close}=await session({...owner,origin})
  try{
   await page.goto(origin+'/app?conversation='+room.id)
   await openConversationDetails(page)
   const dialog=page.getByRole('dialog')
   await dialog.getByText('Reaction workflow',{exact:true}).click()
   await dialog.getByLabel('Trigger reaction').selectOption('👀')
   await dialog.getByLabel('Request assignee').selectOption(member.user.id)
   await dialog.getByLabel('Request text').fill('Review the design with the team.')
   await dialog.getByRole('button',{name:'Preview workflow'}).click()
   const preview=dialog.getByRole('region',{name:'Workflow preview'})
   await expect(preview).toContainText(room.name)
   await expect(preview).toContainText(member.user.name)
   await expect(preview).toContainText('Review the design with the team.')
   await expect(dialog.getByText('No workflow published',{exact:true})).toBeVisible()
   await preview.getByRole('button',{name:'Publish workflow'}).click()
   await expect(dialog.getByText(`Published · 👀 requests work from ${member.user.name}`,{exact:true})).toBeVisible()
   await dialog.getByRole('button',{name:'Pause workflow'}).click()
   await expect(dialog.getByText('Paused',{exact:true})).toBeVisible()
   await expect(dialog.getByRole('button',{name:'Pause workflow'})).toHaveCount(0)
  }finally{await close()}
 },evidenceDirectory('reaction-workflows'))
}
