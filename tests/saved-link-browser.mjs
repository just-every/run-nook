import assert from 'node:assert/strict'
import {expect} from '@playwright/test'

const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
async function visitSaved(page){
 await page.locator('.nook-app[data-live-connected="true"]').waitFor()
 await button(page.getByRole('navigation',{name:'Workspace',exact:true}),'Search').click()
 await button(page.getByRole('navigation',{name:'Search sections'}),'Saved').click()
 await page.getByRole('list',{name:'Saved items'}).waitFor({state:'attached'})
 return page.locator('.saved-page')
}

// Two ordinary owner sessions immediately after setup, before any conversations exist.
export async function firstSavedLink(desktop,phone){
 for(const page of [desktop,phone]){
  const view=await visitSaved(page)
  await expect(button(view,'Save a link')).toHaveCount(0)
  await expect(button(view,'Create a channel')).toBeEnabled()
  await expect(view.getByRole('link',{name:'Browse channels'})).toHaveAttribute('href','/app?view=channels')
 }
 const name='Paper kites',url='https://example.test/flight-plan?day=1#supplies'
 await button(phone.locator('.saved-page'),'Create a channel').click()
 const dialog=phone.getByRole('dialog')
 await dialog.getByLabel('Channel name').fill(name)
 await button(dialog,'Create channel').click()
 await expect(phone.getByRole('heading',{name,exact:true})).toBeVisible()
 const view=await visitSaved(phone),conversation=view.getByLabel('Conversation',{exact:true}),input=view.getByLabel('Link',{exact:true})
 await expect(conversation.locator('option:checked')).toContainText(name)
 const id=await conversation.inputValue()
 const save=button(view,'Save link')
 await save.click()
 assert.ok(await input.evaluate(field=>field.validity.valueMissing))
 await input.fill('https://')
 await save.click()
 assert.ok(await input.evaluate(field=>field.validity.typeMismatch))
 // Truncating the final character would silently change the fragment.
 for(const long of ['https://example.test/'.padEnd(2046,'p')+'#35','https://example.test/'+'é'.repeat(350)]){
  await input.fill(long)
  await save.click()
  await expect(view.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue(long)
 }
 await expect(view.locator('[data-saved]')).toHaveCount(0)

 const submit=async()=>{
  await input.fill(url)
  const result=phone.waitForResponse(r=>new URL(r.url()).pathname==='/api/saved'&&r.request().method()==='POST')
  await save.click()
  const response=await result
  assert.equal(response.status(),200)
  return response.json()
 }
 const item=await submit()
 assert.equal(item.kind,'link')
 assert.equal(item.conversation,id)
 assert.equal(item.url,url)
 const check=async page=>{
  const row=page.locator('[data-saved]')
  await expect(row).toHaveCount(1)
  await expect(row).toHaveAttribute('data-saved',item.id)
  await expect(row.getByRole('link')).toHaveAttribute('href',url)
  await expect(row.locator('time')).toHaveAttribute('datetime',item.created)
 }
 await check(phone)
 await button(view,'Save a link').click()
 assert.deepEqual(await submit(),item,'saving the same URL in this conversation keeps the original record')
 for(const page of [phone,desktop]){
  await visitSaved(page)
  await check(page)
  await page.reload()
  await check(page)
 }
}

// The local guest has no grant to any of the private channels created in this journey.
export async function guestSavedList(page){
 const view=await visitSaved(page)
 await expect(view.locator('.empty-state p')).toBeVisible()
 await expect(view.locator('button,a,form,[data-saved]')).toHaveCount(0)
}
