import {chromium,expect} from '@playwright/test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
const require=createRequire(import.meta.url)
export async function reportsBrowser({origin,owner,fixture,destination=process.env.TEAM_CHAT_EVIDENCE_DIR??'evidence/reports'}){
 const base=typeof origin==='function'?origin():origin
 await mkdir(destination,{recursive:true})
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 try{for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:true})
  try{
   const [name,...value]=owner.cookie.split('=');await context.addCookies([{name,value:value.join('='),url:base}])
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
   const cardPath=base+'/app?conversation='+fixture.shared.id+'&panel=outcomes'
   const assignee=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'})
   try{
    const [session,...parts]=fixture.member.cookie.split('=')
    await assignee.addCookies([{name:session,value:parts.join('='),url:base}])
    const chat=await assignee.newPage()
    await chat.goto(cardPath)
    const card=chat.locator('[data-outcome="'+fixture.accepted.id+'"]')
    await card.getByRole('button',{name:'Clear blocker'}).click()
    await expect(card.locator('.status')).toHaveText('Accepted')
    await card.getByRole('button',{name:'Mark blocked'}).click()
    await expect(card.locator('.status')).toHaveText('Accepted · Blocked')
    await chat.reload()
    await expect(card.getByRole('button',{name:'Clear blocker'})).toBeVisible()
   }finally{await assignee.close()}
   await page.goto(cardPath)
   const readOnlyCard=page.locator('[data-outcome="'+fixture.accepted.id+'"]')
   await expect(readOnlyCard.locator('.status')).toHaveText('Accepted · Blocked')
   await expect(readOnlyCard.getByRole('button',{name:/Clear blocker|Mark blocked/})).toHaveCount(0)
   await page.goto(base+'/reports');await expect(page.locator('[data-report-ready]')).toBeVisible()
   await expect(page.getByRole('heading',{name:'Membership',exact:true})).toBeVisible()
   await page.getByLabel('From (UTC)').fill('2000-01-01T00:00');await page.getByLabel('Until (UTC)').fill('2099-01-01T00:00');await page.getByRole('button',{name:'Apply range'}).click();await expect(page.locator('[data-report-ready]')).toBeVisible()
   await expect(page.getByText('Range: 2000-01-01T00:00:00.000Z to 2099-01-01T00:00:00.000Z',{exact:false})).toBeVisible()
   await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'));return r.violations.filter(v=>['serious','critical'].includes(v.impact))});assert.deepEqual(violations,[])
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:resolve(destination,`reports-administration-${width}.png`),fullPage:true})
   await page.getByRole('button',{name:'Commitments',exact:true}).click();await expect(page.locator('[data-report-ready]')).toBeVisible();await expect(page.getByText('=SUM(1,2)',{exact:true})).toBeVisible()
   const target=page.locator('li').filter({hasText:'=SUM(1,2)'})
   await expect(target).toContainText('accepted · blocked · overdue')
   await expect(page.getByText(/Accepted: .*Blocked: 1 · Overdue:/)).toBeVisible()
   const downloading=page.waitForEvent('download');await page.getByRole('link',{name:'Download CSV',exact:true}).click();const download=await downloading;const chunks=[];for await(const chunk of await download.createReadStream())chunks.push(chunk);const line=Buffer.concat(chunks).toString().split('\r\n').find(row=>row.startsWith('"'+fixture.accepted.id+'",'));assert.match(line,/'=SUM\(1,2\).*"yes"$/)
   assert.equal(await page.evaluate(()=>window.__rerHydration?.count??0),0);assert.deepEqual(await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'));return r.violations.filter(v=>['serious','critical'].includes(v.impact))}),[]);await page.screenshot({path:resolve(destination,`reports-commitments-${width}.png`),fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await target.getByRole('link',{name:'Open source',exact:true}).click();await expect(page).toHaveURL(new RegExp('focus='+fixture.source.id));await expect(page.getByText('PRIVATE-MESSAGE-BODY-NEVER-IN-REPORT',{exact:true})).toBeVisible()
   const [adminName,...adminValue]=fixture.admin.cookie.split('=');await context.addCookies([{name:adminName,value:adminValue.join('='),url:base}]);await page.goto(base+'/reports');await expect(page.locator('[data-report-ready]')).toBeVisible()
   await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});await expect(page.getByLabel('Anonymous private summary')).toContainText('Conversations: 5');await expect(page.locator('main')).not.toContainText('PRIVATE-REPORT-MANAGEMENT');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await page.evaluate(()=>window.__rerHydration?.count??0),0);assert.deepEqual(await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'));return r.violations.filter(v=>['serious','critical'].includes(v.impact))}),[]);await page.screenshot({path:resolve(destination,`reports-anonymous-${width}.png`),fullPage:true})
   await page.getByRole('button',{name:'Commitments',exact:true}).click()
   await expect(page.getByRole('heading',{name:'Commitments and decisions'})).toBeVisible()
   await expect(page.getByText('=SUM(1,2)',{exact:true})).toHaveCount(0)
   await page.goto(base+fixture.sourceHref)
   await expect(page.getByRole('alert')).toContainText('This conversation is unavailable')
   await expect(page.getByText(fixture.source.body,{exact:true})).toHaveCount(0)
   assert.deepEqual(errors,[])
  }finally{await context.close()}
 }}finally{await browser.close()}
}
