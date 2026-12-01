import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chromium,expect} from '@playwright/test'
import {installation,until} from './push/fixture.mjs'
import {subscriber} from './push/packet.mjs'

test('NOOK-116 signs out a phone and all other browsers, preserving this browser',async()=>{
 const phonePush=subscriber('sessions-phone').subscription,desktopPush=subscriber('sessions-desktop').subscription
 const otherPush=subscriber('sessions-other').subscription
 const delivered=[]
 const app=await installation(async request=>{delivered.push(request.url);return new Response(null,{status:201})},
  {workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}})
 const {call,raw,ownerCookie,origin}=app
 let browser
 try{
  const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  assert.equal(setup.status,303)
  const channel=await call('/api/conversations','POST',{name:'Session alerts',kind:'channel'},ownerCookie)
  const desktop=await app.invite('sam',channel.id),phone=await app.signIn('sam@example.test')
  assert.equal(phone.user.id,desktop.user.id)
  const privateRoom=await call('/api/conversations','POST',{name:'Private session check',kind:'private',participants:[desktop.user.id]},ownerCookie)
  const send=(room,body)=>call(`/api/conversations/${room.id}/messages`,'POST',{body,mentions:[desktop.user.id],intent:crypto.randomUUID()},ownerCookie)
  const register=(cookie,subscription,deviceClass)=>call('/api/devices','POST',{transport:'webpush',subscription,deviceClass},cookie)
  const phoneDevice=await register(phone.cookie,phonePush,'mobile')
  const desktopDevice=await register(desktop.cookie,desktopPush,'desktop')
  await send(channel,'Both browsers receive this alert')
  await until(()=>delivered.length===2,'both registered browsers received a push before revocation')
  assert.deepEqual(new Set(delivered),new Set([phonePush.endpoint,desktopPush.endpoint]))

  browser=await chromium.launch({headless:true})
  async function open(person,userAgent,width){
   const context=await browser.newContext({userAgent,viewport:{width,height:900},serviceWorkers:'block'})
   const equals=person.cookie.indexOf('=')
   await context.addCookies([{name:person.cookie.slice(0,equals),value:person.cookie.slice(equals+1),url:origin}])
   const page=await context.newPage()
   await page.goto(origin+'/app?view=you')
   const panel=page.getByRole('region',{name:'Active sessions',exact:true})
   await expect(panel).toHaveCount(1)
   await expect(panel.getByText('This browser',{exact:false})).toBeVisible()
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sessions page fits its viewport')
   return page
  }
  const mobile=await open(phone,'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',390)
  const current=await open(desktop,'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/137.0.0.0 Safari/537.36',1280)
  const panel=current.getByRole('region',{name:'Active sessions',exact:true})
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  const other=await app.signIn('sam@example.test')
  assert.equal(other.user.id,desktop.user.id)
  const secondary=await open(other,'Mozilla/5.0 (X11; Linux x86_64; rv:137.0) Gecko/20100101 Firefox/137.0',1280)
  await panel.getByRole('button',{name:'Refresh sessions',exact:true}).click()
  await expect(panel.getByRole('listitem')).toHaveCount(3)
  await expect(panel.getByText('Chrome on Windows · This browser')).toBeVisible()
  await expect(panel.getByText('Firefox on Linux')).toBeVisible()
  await expect(panel.getByText('Safari on iOS')).toBeVisible()
  await expect(panel.getByText('Last active',{exact:false})).toHaveCount(3)
  await expect(panel.getByText('Location unavailable',{exact:false})).toHaveCount(3)
  await expect(panel.getByText('Email link',{exact:false})).toHaveCount(2)
  await expect(panel.getByText('Email invitation',{exact:false})).toHaveCount(1)

  const mine=(await call('/api/sessions','GET',undefined,desktop.cookie)).sessions
  const ownerSessions=(await call('/api/sessions','GET',undefined,ownerCookie)).sessions
  assert.equal(ownerSessions.length,1,'a different account only sees its own session')
  await call('/api/sessions','GET',undefined,'',401)
  await call('/api/sessions','DELETE',{id:mine.find(s=>s.current).id},desktop.cookie,400)
  await call('/api/sessions','DELETE',{id:mine.find(s=>s.browser==='Safari').id},ownerCookie,404)
  await call('/api/sessions','DELETE',{id:ownerSessions[0].id},desktop.cookie,404)
  await call('/api/sessions','DELETE',{others:true},desktop.cookie,403,{origin:'https://another.example'})
  await call('/api/settings','PATCH',{dndUntil:Date.now()+60000},desktop.cookie)
  const held=await send(privateRoom,'Quiet time holds this alert until after the phone signs out')
  const privatePath=`/api/conversations/${privateRoom.id}/messages`
  assert.ok((await call(privatePath,'GET',undefined,phone.cookie)).some(message=>message.id===held.id))
  await call('/api/devices/sync','GET',undefined,phone.cookie)
  const delivery=()=>call('/api/devices','GET',undefined,desktop.cookie)
  assert.ok((await delivery()).alerts.some(alert=>alert.device===phoneDevice.id&&alert.state==='pending'),'phone alert was queued before sign-out')

  await panel.getByRole('button',{name:'Sign out Safari on iOS'}).click()
  await expect(panel.getByRole('status')).toHaveText('Browser signed out.')
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  await call(privatePath,'GET',undefined,phone.cookie,401)
  await call('/api/devices/sync','GET',undefined,phone.cookie,401)
  await call('/api/devices','POST',{transport:'webpush',subscription:phonePush,deviceClass:'mobile'},phone.cookie,401)
  const redirected=await raw('/app?view=you','GET',undefined,phone.cookie)
  assert.equal(redirected.status,307);assert.equal(redirected.headers.get('location'),'/signin')
  await mobile.waitForURL(url=>url.pathname==='/signin')
  const after=await delivery()
  assert.deepEqual(after.devices.filter(device=>[desktopDevice.id,phoneDevice.id].includes(device.id)).map(device=>device.id),[desktopDevice.id])
  assert.ok(after.alerts.some(alert=>alert.device===phoneDevice.id&&alert.state==='cancelled'&&alert.error==='device-removed'),'sign-out cancelled the queued phone alert')
  await call('/api/settings','PATCH',{dndUntil:null},desktop.cookie)
  await until(()=>delivered.length>=3,'remaining session still receives push')
  assert.deepEqual(delivered.slice(2),[desktopPush.endpoint])
  await call(privatePath,'GET',undefined,other.cookie)
  const otherDevice=await register(other.cookie,otherPush,'desktop')
  assert.ok((await delivery()).devices.some(device=>device.id===otherDevice.id))

  await panel.getByRole('button',{name:'Sign out all other browsers',exact:true}).click()
  await panel.getByRole('button',{name:'Confirm sign out',exact:true}).click()
  await expect(panel.getByRole('status')).toHaveText('All other browsers signed out.')
  await expect(panel.getByRole('listitem')).toHaveCount(1)
  await expect(panel.getByText('This browser',{exact:false})).toBeVisible()
  await call(privatePath,'GET',undefined,other.cookie,401)
  await secondary.waitForURL(url=>url.pathname==='/signin')
  await call(privatePath,'GET',undefined,desktop.cookie)
  assert.deepEqual((await delivery()).devices.map(device=>device.id),[desktopDevice.id])
  await call('/api/me','GET',undefined,ownerCookie)
 }finally{
  await browser?.close()
  await app.close()
 }
})
