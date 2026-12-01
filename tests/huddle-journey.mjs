import assert from 'node:assert/strict'
import {spawn,execFile} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {chromium,expect} from '@playwright/test'
import {confirmationLink} from './mail-edge.mjs'
import {installation,until} from './push/fixture.mjs'
import {freePort} from './worker-ports.mjs'
import {test} from 'node:test'

const docker='livekit/livekit-server:v1.9.11'
const run=promisify(execFile)
const check=expect.configure({timeout:15_000})

async function liveKit({autoCreate=false}={}) {
 const dir=await mkdtemp(join(tmpdir(),'nook-huddle-'))
 const config=join(dir,'livekit.yaml'),name='nook-huddle-'+crypto.randomUUID()
 const [http,tcp,udp]=await Promise.all([freePort(),freePort(),freePort()])
 const origin='http://127.0.0.1:'+http
 const key=crypto.randomUUID(),secret=crypto.randomUUID()+crypto.randomUUID()
 await writeFile(config,JSON.stringify({
  port:http,bind_addresses:['127.0.0.1'],
  rtc:{tcp_port:tcp,udp_port:String(udp),node_ip:'127.0.0.1',use_external_ip:false,enable_loopback_candidate:true},
  room:{auto_create:autoCreate},keys:{[key]:secret},
 }),{mode:0o600})
 const binary=process.env.NOOK_LIVEKIT_BIN
 const args=binary?['--config',config]:['run','--rm','--network','host','--name',name,'--mount',`type=bind,source=${config},target=/nook-livekit.yaml,readonly`,docker,'--config','/nook-livekit.yaml']
 const child=spawn(binary||'docker',args,{stdio:'ignore'})
 // Keep logs and API credentials out of test output, including on startup failure.
 const stopped=once(child,'exit').catch(()=>null)
 try {
  await until(async()=>{
   if (child.exitCode!==null||child.signalCode!==null) throw Error('Local LiveKit exited before it was ready')
   return (await fetch(origin).catch(()=>null))?.ok
  },'local LiveKit ready',60_000)
 } catch (error) {
  await close()
  throw error
 }
 return {origin,bindings:{LIVEKIT_URL:origin,LIVEKIT_API_KEY:key,LIVEKIT_API_SECRET:secret},close}

 async function close() {
  if (!binary) await run('docker',['stop','--timeout','1',name]).catch(()=>undefined)
  child.kill('SIGTERM')
  await stopped
  await rm(dir,{recursive:true,force:true})
 }
}

async function nook(live) {
 return installation(async request=>{
  assert.equal(new URL(request.url).origin,live.origin,'only the local media service may receive a request')
  const headers={authorization:request.headers.get('authorization')}
  if (request.method==='POST') headers['content-type']=request.headers.get('content-type')
  return fetch(request.url,{method:request.method,headers,redirect:'manual',...(request.method==='POST'?{body:await request.text()}:{})})
 },{workerOptions:{bindings:live.bindings,assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}})
}

async function pageFor(browser,origin,cookie,width) {
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width,height:850}})
 if (cookie) {
  const [name,...value]=cookie.split('=')
  await context.addCookies([{name,value:value.join('='),url:origin}])
 }
 // Chromium supplies the camera and mic. Supply a synthetic screen/window
 // here so headless Chromium can exercise the real SDK's screen-share path.
 await context.addInitScript(()=>{
  navigator.mediaDevices.getDisplayMedia=async()=>{
   const canvas=document.createElement('canvas')
   canvas.width=640;canvas.height=360
   const drawing=canvas.getContext('2d')
   const draw=()=>{
    drawing.fillStyle='#ebe7fc';drawing.fillRect(0,0,640,360)
    drawing.fillStyle='#321c53';drawing.font='32px sans-serif';drawing.fillText('Nook huddle screen test',42,65)
    drawing.fillRect(Date.now()%500,125,50,40)
   }
   draw()
   const stream=canvas.captureStream(15)
   const timer=setInterval(()=>{if(stream.getVideoTracks()[0].readyState==='ended')clearInterval(timer);else draw()},65)
   return stream
  }
 })
 return context.newPage()
}

async function receives(page,kind,label) {
 const media=page.locator(kind).and(page.getByLabel(label,{exact:true}))
 await check(media).toHaveCount(1)
 await check.poll(()=>media.evaluate(node=>{
  const stream=node.srcObject,track=kindTrack(node,stream)
  return !!track&&track.readyState==='live'&&!track.muted&&node.readyState>=2&&node.currentTime>0
   &&(node.tagName==='AUDIO'||node.videoWidth>0)
  function kindTrack(node,stream) {
   return node.tagName==='AUDIO'?stream?.getAudioTracks()[0]:stream?.getVideoTracks()[0]
  }
 })).toBe(true)
}

test('NOOK-022 private channel and DM huddles deliver real browser tracks, deny copied links and disconnect revoked members',{timeout:180_000},async()=>{
 const live=await liveKit()
 let app,browser
 try {
  app=await nook(live)
  const {call,raw,origin,ownerCookie}=app
  const setup=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  assert.equal(setup.status,303)
  const channel=await call('/api/conversations','POST',{name:'Huddle check',kind:'private'},ownerCookie)
  // A restored workspace can carry opaque pre-UUID conversation IDs.
  const historicalChannel='legacy:other-channel'
  await app.db.batch([
   app.db.prepare("INSERT INTO nook_conversations(id,name,kind,owner) VALUES(?,'Other channel','private',?)").bind(historicalChannel,app.owner.id),
   app.db.prepare('INSERT INTO nook_members(conversation,user) VALUES(?,?)').bind(historicalChannel,app.owner.id),
  ])
  const a=await app.invite('Ana',channel.id),b=await app.invite('Lee',channel.id),third=await app.invite('Jo',channel.id)
  const outsider=await app.invite('Morgan',historicalChannel)
  const endpoint='/api/conversations/'+channel.id+'/huddle'
  const link='/huddle?conversation='+channel.id
  browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']})
  const [ana,lee,out]=await Promise.all([pageFor(browser,origin,a.cookie,1440),pageFor(browser,origin,b.cookie,390),pageFor(browser,origin,outsider.cookie,390)])

  await ana.goto(origin+'/app?conversation='+channel.id)
  const button=ana.getByRole('link',{name:'Start or join huddle'})
  await check(button).toHaveAttribute('href',link)
  await button.click()
  await check(ana.getByRole('heading',{name:'Huddle',exact:true})).toBeVisible()
  await ana.context().grantPermissions(['clipboard-read','clipboard-write'],{origin})
  await ana.getByRole('button',{name:'Copy huddle link'}).click()
  await check(ana.getByText('Huddle link copied.')).toBeVisible()
  const shared=await ana.evaluate(()=>navigator.clipboard.readText())
  assert.equal(shared,origin+link,'copied link carries only the conversation ID')
  assert.equal((await out.goto(shared)).status(),403)
  assert.ok(!(await out.locator('body').innerText()).includes(channel.name))
  await call(endpoint,'GET',undefined,outsider.cookie,403)
  await call(endpoint,'POST',{},outsider.cookie,403)
  await call(endpoint,'POST',{},'',401)
  await call(endpoint,'POST',{},a.cookie,403,{origin:'https://other.example.test'})
  await call(endpoint,'POST',{room:'other-room'},a.cookie,400)

  const signedOut=await raw(link,'GET')
  assert.equal(signedOut.status,307)
  const signin=new URL(signedOut.headers.get('location'),origin)
  assert.equal(signin.pathname,'/signin')
  assert.equal(signin.searchParams.get('returnTo'),link)
  const email='lee@example.test'
  await call('/auth/magic-link','POST',{email,returnTo:signin.searchParams.get('returnTo')},'',202)
  const tokenForSignIn=confirmationLink(origin,email).searchParams.get('token')
  const signedIn=await raw('/auth/confirm','POST',{token:tokenForSignIn})
  assert.equal(signedIn.status,303)
  assert.equal(signedIn.headers.get('location'),link)
  assert.equal((await raw(link,'GET',undefined,signedIn.headers.get('set-cookie').split(';')[0])).status,200)

  await lee.goto(shared)
  const leeTicket=lee.waitForResponse(response=>new URL(response.url()).pathname===endpoint&&response.request().method()==='POST')
  await Promise.all([ana.getByRole('button',{name:'Join with video'}).click(),lee.getByRole('button',{name:'Join with video'}).click()])
  const admission=await leeTicket
  assert.equal(admission.status(),200,admission.ok()?undefined:(await admission.json()).error)
  assert.match(admission.headers()['cache-control'],/no-store/)
  await Promise.all([
   receives(ana,'audio','Lee’s microphone'),receives(ana,'video','Lee’s camera'),
   receives(lee,'audio','Ana’s microphone'),receives(lee,'video','Ana’s camera'),
  ])
  await call(endpoint,'POST',{},third.cookie,409)
  await ana.getByRole('button',{name:'Share screen'}).click()
  await receives(lee,'video','Ana’s screen share')
  assert.equal(await lee.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'call fits at 390px')
  await ana.getByRole('button',{name:'Stop sharing'}).click()
  await check(lee.getByLabel('Ana’s screen share',{exact:true})).toHaveCount(0)
  await ana.getByRole('button',{name:'Mute microphone'}).click()
  await check(lee.getByLabel('Ana’s microphone',{exact:true})).toHaveCount(0)
  await ana.getByRole('button',{name:'Unmute microphone'}).click()
  await receives(lee,'audio','Ana’s microphone')

  // A real, already-usable token cannot resurrect the revoked room.
  const {token}=await call(endpoint,'POST',{},b.cookie)
  const validate=()=>fetch(live.origin+'/rtc/validate',{headers:{authorization:'Bearer '+token}})
  assert.equal((await validate()).status,200)
  await call('/api/team/remove','POST',{user:b.user.id,conversation:channel.id},ownerCookie)
  await check(lee.getByRole('alert')).toHaveText('Conversation access denied')
  await check(lee.locator('audio,video')).toHaveCount(0)
  await check(ana.getByText('The huddle ended. You can join again.')).toBeVisible()
  assert.equal((await validate()).status,404,'LiveKit refuses the original room even with the issued token')
  await call(endpoint,'POST',{},b.cookie,403)
  assert.equal((await raw(link,'GET',undefined,b.cookie)).status,403)

  await call('/api/conversations/'+channel.id+'/members','POST',{user:b.user.id},ownerCookie)
  await ana.getByRole('button',{name:'Join with voice'}).click()
  await lee.goto(shared)
  await lee.getByRole('button',{name:'Join with voice'}).click()
  await receives(ana,'audio','Lee’s microphone')
  const {token:beforeRegrant}=await call(endpoint,'POST',{},b.cookie)
  // Both writes commit together so no alarm can observe the missing row.
  await app.db.batch([
   app.db.prepare('DELETE FROM nook_members WHERE conversation=? AND user=?').bind(channel.id,b.user.id),
   app.db.prepare('INSERT INTO nook_members(conversation,user) VALUES(?,?)').bind(channel.id,b.user.id),
  ])
  await check(lee.getByText('The huddle ended. You can join again.')).toBeVisible()
  assert.equal((await fetch(live.origin+'/rtc/validate',{headers:{authorization:'Bearer '+beforeRegrant}})).status,404)
  await call(endpoint,'GET',undefined,b.cookie)

  const dm=await call('/api/conversations','POST',{kind:'dm',name:'Huddle DM',participants:[b.user.id]},a.cookie)
  const dmLink='/huddle?conversation='+dm.id
  assert.equal((await raw(dmLink,'GET',undefined,ownerCookie)).status,403,'an owner outside a DM has no call access')
  await ana.goto(origin+'/app?conversation='+dm.id)
  const composer=ana.locator('.composer textarea:visible')
  await composer.fill('/huddle')
  await composer.press('Enter')
  await check(ana).toHaveURL(origin+dmLink)
  assert.equal((await call('/api/conversations/'+dm.id+'/messages','GET',undefined,a.cookie)).length,0,'the command posts no message')
  await lee.goto(origin+dmLink)
  await Promise.all([ana.getByRole('button',{name:'Join with voice'}).click(),lee.getByRole('button',{name:'Join with voice'}).click()])
  await Promise.all([receives(ana,'audio','Lee’s microphone'),receives(lee,'audio','Ana’s microphone')])
  await check(lee.locator('video')).toHaveCount(0)
  await ana.getByRole('button',{name:'Leave huddle'}).click()
  await check(ana.getByText('You left the huddle.')).toBeVisible()
  await check(lee.getByText('In huddle · Waiting for someone to join')).toBeVisible()

  const historicalEndpoint='/api/conversations/'+encodeURIComponent(historicalChannel)+'/huddle'
  await call(historicalEndpoint,'GET',undefined,outsider.cookie)
  await call(historicalEndpoint,'POST',{},a.cookie,403)
  await out.goto(origin+'/huddle?'+new URLSearchParams({conversation:historicalChannel}))
  await out.getByRole('button',{name:'Join with voice'}).click()
  await check(out.getByText('In huddle · Waiting for someone to join')).toBeVisible()
 } finally {
  await browser?.close()
  await app?.close()
  await live.close()
 }
})

test('NOOK-022 refuses LiveKit with automatic room creation enabled',{timeout:90_000},async()=>{
 const live=await liveKit({autoCreate:true})
 let app
 try {
  app=await nook(live)
  const channel=await app.call('/api/conversations','POST',{name:'Unsafe server check',kind:'private'},app.ownerCookie)
  const result=await app.call('/api/conversations/'+channel.id+'/huddle','POST',{},app.ownerCookie,503)
  assert.match(result.error,/room auto-creation disabled/)
  assert.equal(Object.hasOwn(result,'token'),false)
 } finally {
  await app?.close()
  await live.close()
 }
})
