import assert from 'node:assert/strict'
import {expect} from '@playwright/test'
import {browserWidths,checkScreen,evidenceDirectory} from './browser-support.mjs'

const original='La reunión empieza a las nueve.'
const translated='The meeting starts at nine.'

export async function translationBrowser({origin,owner,member,outsider,request,sql}){
 const policyPath='/api/translation/policy'
 await request(policyPath,{status:401})
 assert.deepEqual((await request(policyPath,{cookie:member.cookie})).data,{enabled:false,version:0})
 await request(policyPath,{method:'PATCH',body:{enabled:true,version:0},cookie:member.cookie,status:403})
 const {data:room}=await request('/api/conversations',{method:'POST',cookie:owner.cookie,body:{name:'Translation journey',kind:'private',participants:[member.user.id]}})
 const {data:message}=await request(`/api/conversations/${room.id}/messages`,{method:'POST',cookie:owner.cookie,body:{body:original,intent:crypto.randomUUID()}})
 const messagePath='/api/messages/'+message.id
 const authorizationPath=messagePath+'/translation?version='+message.version
 await request(messagePath,{cookie:outsider.cookie,status:404})
 await request(authorizationPath,{cookie:outsider.cookie,status:404})
 const stored=async()=>(await request(messagePath,{cookie:member.cookie})).data
 const revisions=()=>sql(`SELECT version,body FROM nook_revisions WHERE message='${message.id}' ORDER BY version`)
 const before=await stored()
 assert.equal(before.body,original)
 assert.deepEqual(await revisions(),[{version:1,body:original}])
 const destination=evidenceDirectory('translation')
 await browserWidths(async(width,open)=>{
  const errors=[]
  const admin=await open({cookie:owner.cookie,origin}),reader=await open({cookie:member.cookie,origin},{errors})
  const unsupported=await open({cookie:member.cookie,origin})
  try{
   const {page}=reader,url=origin+'/app?conversation='+room.id
   // Keep real app, auth and storage. Substitute only the browser's native model.
   await page.addInitScript(({original,translated})=>{
    const calls=[]
    Object.defineProperty(window,'translationCalls',{value:calls})
    Object.defineProperty(window,'Translator',{configurable:true,value:{
     async create({sourceLanguage,targetLanguage,signal}){
      calls.push(['create',sourceLanguage,targetLanguage])
      if(!navigator.userActivation.isActive)throw new DOMException('User activation required','NotAllowedError')
      if(sourceLanguage!=='es'||targetLanguage!=='en')throw new DOMException('Unsupported pair','NotSupportedError')
      signal.throwIfAborted()
      return {
       async translate(text,{signal}){
        signal.throwIfAborted()
        if(text!==original)throw Error('Unexpected source')
        calls.push(['translate',text])
        return translated
       },
       destroy(){calls.push(['destroy'])},
      }
     },
    }})
   },{original,translated})
   await unsupported.page.addInitScript(()=>Object.defineProperty(window,'Translator',{configurable:true,value:undefined}))
   const browserRequests=[]
   page.on('request',entry=>browserRequests.push({url:entry.url(),body:entry.postData()}))
   await page.goto(url)
   const row=page.locator('#message-'+message.id),body=row.locator('.message-body')
   const more=row.locator('summary[aria-label="More actions"]'),entry=row.getByRole('button',{name:'Translate message',exact:true})
   const openMore=async()=>{await body.click();await more.click()}
   await expect(body).toHaveText(original)
   await openMore()
   await expect(entry).toHaveCount(0)
   assert.deepEqual(await page.evaluate(()=>window.translationCalls),[])
   await more.press('Escape')

   await admin.page.goto(origin+'/app?view=team')
   const settings=admin.page.getByRole('region',{name:'Message translation',exact:true})
   const setting=settings.getByLabel('On-device translation',{exact:true})
   const save=settings.getByRole('button',{name:'Save translation policy',exact:true})
   const setPolicy=async(value)=>{
    const saved=admin.page.waitForResponse(response=>response.url()===origin+policyPath&&response.request().method()==='PATCH')
    await setting.selectOption(value)
    await save.click()
    assert.equal((await saved).status(),200)
    await expect(save).toBeEnabled()
    await expect(settings.getByRole('status')).toHaveText('Translation policy saved.')
   }
   await expect(setting).toHaveValue('off')
   await setPolicy('on')
   const currentPolicy=(await request(policyPath,{cookie:owner.cookie})).data
   assert.deepEqual((await request(authorizationPath,{cookie:member.cookie})).data,currentPolicy)
   await request(messagePath+'/translation?version=99',{cookie:member.cookie,status:409})
   // The already-open reader gets the policy through the workspace's live refresh.
   await openMore()
   await entry.click()
   const picker=row.getByRole('form',{name:'Translate message'}),from=picker.getByLabel('From'),to=picker.getByLabel('To')
   const submit=picker.getByRole('button',{name:'Translate',exact:true})
   await expect(from).toBeFocused()
   await from.selectOption('es')
   await to.selectOption('ja')
   await submit.click()
   await expect(picker.getByRole('status')).toHaveText('This browser cannot translate between these languages.')
   await expect(body).toHaveText(original)
   await to.selectOption('en')
   await expect(picker.getByRole('status')).toBeEmpty()
   await checkScreen(page,destination,'picker-'+width,errors)
   let callsBeforeAuthorization
   await page.route(origin+authorizationPath,async route=>{
    callsBeforeAuthorization??=await page.evaluate(()=>window.translationCalls)
    await route.continue()
   })
   await submit.click()
   await expect(body).toHaveText(translated)
   await expect(body).toHaveAttribute('lang','en')
   assert.deepEqual(await stored(),before,'translated view leaves the public message record unchanged')
   assert.deepEqual(await revisions(),[{version:1,body:original}],'translation creates no stored revision')
   assert.deepEqual(callsBeforeAuthorization,[['create','es','ja'],['create','es','en']])
   assert.deepEqual(await page.evaluate(()=>window.translationCalls),[
    ['create','es','ja'],['create','es','en'],['translate',original],['destroy'],
   ])
   const restore=row.getByRole('button',{name:'Show original',exact:true})
   await expect(restore).toBeFocused()
   await checkScreen(page,destination,'translated-'+width,errors)
   await restore.click()
   await expect(body).toHaveText(original)
   await expect(more).toBeFocused()
   assert.deepEqual(await stored(),before,'Show original leaves the public message record unchanged')
   assert.ok(browserRequests.every(({url,body})=>new URL(url).origin===origin&&!body?.includes(original)&&!body?.includes(translated)),'translation sends neither text to a server')

   await unsupported.page.goto(url)
   const unsupportedRow=unsupported.page.locator('#message-'+message.id)
   await expect(unsupportedRow.locator('.message-body')).toHaveText(original)
   await unsupportedRow.locator('.message-body').click()
   await unsupportedRow.locator('summary[aria-label="More actions"]').click()
   await expect(unsupportedRow.getByRole('button',{name:'Translate message',exact:true})).toHaveCount(0)

   await openMore();await entry.click()
   await from.selectOption('es');await submit.click()
   await expect(body).toHaveText(translated)
   await setPolicy('off')
   await expect(body).toHaveText(original)
   await expect(restore).toHaveCount(0)
   await openMore()
   await expect(entry).toHaveCount(0)
   await request(policyPath,{method:'PATCH',body:{enabled:true,version:0},cookie:owner.cookie,status:409})
  }finally{await admin.close();await reader.close();await unsupported.close()}
 },destination)
 const current=(await request(policyPath,{cookie:owner.cookie})).data
 await request(policyPath,{method:'PATCH',body:{...current,enabled:true},cookie:owner.cookie})
 await request(`/api/conversations/${room.id}/members`,{method:'POST',body:{user:member.user.id,remove:true},cookie:owner.cookie})
 await request(authorizationPath,{cookie:member.cookie,status:404})
 assert.equal((await request(authorizationPath,{cookie:owner.cookie})).data.enabled,true)
 await request(policyPath,{method:'PATCH',body:{enabled:false,version:current.version+1},cookie:owner.cookie})
}
