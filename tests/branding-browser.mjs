import assert from 'node:assert/strict'
import {signIn} from './auth-support.mjs'
import {chromium,expect} from '@playwright/test'

export async function brandingBrowser({origin,owner,member,sql,request}){
 const name='Juniper & Fieldworks'
 const youTitle=/^(?:\(\d+\) )?You · Juniper & Fieldworks$/
 // Seed the existing Base override slot on this isolated D1 installation.
 await sql(`INSERT INTO bs_overrides(field,value,actor,changed_at) VALUES('display_name','${JSON.stringify(name)}','branding-fixture',CURRENT_TIMESTAMP)`)
 let browser
 try{
  const room=await request('/api/conversations',{method:'POST',cookie:owner.cookie,body:{name:'Branding customer room',kind:'private'}})
  const email='branding-guest@example.test'
  await request('/api/team/invitations',{method:'POST',cookie:owner.cookie,body:{email,role:'member',mode:'guest',scopes:[room.data.id]}})
  await request('/auth/invite',{method:'POST',cookie:owner.cookie,body:{email,displayName:'Customer',role:'member'},status:202})
  const guest=await signIn(origin,email,{requestLink:false})
  assert.equal(guest.user.mode,'guest')
  const manifest=await fetch(origin+'/manifest.webmanifest')
  assert.equal(manifest.status,200)
  assert.match(manifest.headers.get('content-type'),/^application\/manifest\+json/)
  const {name:installName,short_name}=await manifest.json()
  assert.equal(installName,name)
  assert.equal(short_name,name)
  browser=await chromium.launch({channel:'chromium',headless:true,args:['--use-mock-keychain','--password-store=basic']})
  for(const [width,height] of [[1440,1000],[390,844]]){
   const context=await browser.newContext({viewport:{width,height}})
   const page=await context.newPage()
   await page.goto(origin+'/')
   await expect(page.getByRole('heading',{name,exact:true})).toBeVisible()
   await expect(page.getByRole('link',{name:'Nook',exact:true})).toBeVisible()
   await expect(page).toHaveTitle(name)
   await page.goto(origin+'/signin')
   await expect(page.getByRole('heading',{name:`Sign in to ${name}`,exact:true})).toBeVisible()
   for(const path of ['/auth/confirm','/auth/owner-signin']){
    const response=await page.goto(origin+path)
    assert.equal(response.status(),400)
    await expect(page.locator('.brand [data-rer-name]')).toHaveText(name)
   }
   await page.goto(origin+'/docs')
   await expect(page).toHaveTitle(`${name} docs`)
   await expect(page.locator('.site-brand')).toHaveAccessibleName(name)
   await page.goto(origin+'/export')
   await expect(page).toHaveTitle(`Export workspace · ${name}`)
   await expect(page.locator('.frame-brand')).toHaveAccessibleName(`${name} home`)
   for(const actor of [owner,member,guest]){
    const [cookieName,...value]=actor.cookie.split('=')
    await context.addCookies([{name:cookieName,value:value.join('='),url:origin}])
    await page.goto(origin+'/app?view=you')
    await expect(page.getByRole('heading',{name:'You',exact:true})).toBeVisible()
    await expect(page).toHaveTitle(youTitle)
    await expect(page.locator('.workspaces-section [aria-current] strong')).toHaveText(name)
    if(width===1440){
     await expect(page.locator('.workspace-brand')).toHaveAccessibleName(`${name} home`)
     await expect(page.locator('.workspace-brand [data-rer-name]')).toHaveText(name)
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    if(actor===owner){
     await page.goto(origin+'/reports')
     await expect(page).toHaveTitle(`Workspace reports · ${name}`)
     await page.goto(origin+'/imports')
     await expect(page.getByRole('heading',{name:`Bring your Slack history into ${name}`,exact:true})).toBeVisible()
    }
   }
   await context.close()
  }
 }finally{
  await browser?.close()
  await sql("DELETE FROM bs_overrides WHERE field='display_name' AND actor='branding-fixture'")
 }
}
