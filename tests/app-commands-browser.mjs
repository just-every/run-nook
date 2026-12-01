import assert from 'node:assert/strict'
import {createHmac,randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {chromium,expect} from '@playwright/test'
import {installation} from './push/fixture.mjs'

export async function appCommandsBrowser(){
 const secret=randomBytes(32).toString('hex'),requests=[]
 const reply='Jamie is on call until 17:00.'
 const receiver=createServer(async(req,res)=>{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  requests.push({body:Buffer.concat(chunks).toString(),headers:req.headers,method:req.method,path:req.url})
  res.writeHead(200,{'content-type':'application/json'})
  res.end(JSON.stringify({text:reply}))
 })
 receiver.listen(0,'127.0.0.1')
 await once(receiver,'listening')
 const endpoint='http://127.0.0.1:'+receiver.address().port+'/command'
 let app,browser,edgeError
 try{
  // The real Worker signs the request. Its only non-mail outbound route leads to this local HTTP receiver.
  app=await installation(async request=>{
   assert.equal(request.url,endpoint)
   try{
    const headers=new Headers(request.headers)
    // Node supplies transport headers for this second HTTP connection.
    for(const header of ['connection','transfer-encoding','keep-alive','content-length','host'])headers.delete(header)
    const response=await fetch(endpoint,{method:request.method,headers,body:await request.arrayBuffer(),redirect:'error'})
    return new Response(await response.arrayBuffer(),{status:response.status,headers:{'content-type':response.headers.get('content-type')}})
   }catch(error){edgeError=error.cause?.code??error.name;throw error}
  },{workerOptions:{assets:{directory:process.cwd()+'/dist/client',binding:'ASSETS',run_worker_first:true}}})
  const {origin,ownerCookie,call}=app
  const create=name=>call('/api/conversations','POST',{name,kind:'private',participants:[]},ownerCookie)
  const room=await create('dispatch'),other=await create('planning')
  const member=await app.invite('Analyst',room.id),outsider=await app.invite('Planner',other.id)
  await call('/api/conversations/'+other.id+'/members','POST',{user:member.user.id},ownerCookie)
  const {approvals:[approval]}=await call('/api/notification-apps','POST',{name:'Duty roster',channels:[room.id]},ownerCookie)
  const register='/api/notification-apps/'+approval.id+'/commands',config={name:'oncall',endpoint,signingSecret:secret}
  await call(register,'POST',config,member.cookie,403)
  await call(register,'POST',{...config,name:'/WHO'},ownerCookie,409)
  await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
  async function open(cookie){
   const context=await browser.newContext({serviceWorkers:'block'})
   const [name,...parts]=cookie.split('=')
   await context.addCookies([{name,value:parts.join('='),url:origin}])
   return context.newPage()
  }
  const ownerPage=await open(ownerCookie),page=await open(member.cookie)
  await ownerPage.goto(origin+'/app?view=team')
  const approvalCard=ownerPage.getByRole('article',{name:'Duty roster in dispatch'})
  await approvalCard.getByText('Register a slash command').click()
  await approvalCard.getByLabel('Command name').fill('/oncall')
  await approvalCard.getByLabel('Receiver URL').fill(endpoint)
  await approvalCard.getByLabel('Receiver signing secret').fill(secret)
  await approvalCard.getByRole('button',{name:'Register command'}).click()
  await expect(approvalCard).toContainText('/oncall is available in this channel.')
  await expect(approvalCard.getByLabel('Receiver signing secret')).toHaveValue('')

  const path=id=>'/api/conversations/'+id+'/app-commands'
  const invocation={app:approval.id,name:'oncall',text:'next & backup?',intent:crypto.randomUUID()}
  await call(path(room.id),'GET',undefined,outsider.cookie,403)
  await call(path(room.id),'POST',invocation,outsider.cookie,403)
  const field=page.locator('#compose-root'),result=page.getByLabel('Command result')
  const openRoom=async room=>{await page.goto(origin+'/app?conversation='+room.id);await field.fill('/')}
  await openRoom(room)
  const suggestion=page.getByRole('button',{name:/^\/oncall .*Duty roster/})
  await expect(suggestion).toBeVisible()
  const names=await page.locator('.builtin-suggestions strong').allTextContents()
  assert.equal(names.at(-1),'/oncall')
  assert.ok(names.includes('/who')&&names.includes('/expand'))
  await suggestion.click()
  await expect(field).toHaveValue('/oncall ')
  await field.fill('/oncall '+invocation.text)
  const sent=page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname===path(room.id))
  await field.press('Enter')
  const attempted=(await sent).postDataJSON()
  const response=await (await sent).response()
  assert.equal(response?.status(),200,`invoke: receiver calls ${requests.length}, edge error ${edgeError??'none'}`)
  await expect(result).toContainText('Only visible to you')
  await expect(result).toContainText(reply)
  await expect(field).toHaveValue('')
  assert.equal(requests.length,1)
  const [{headers,body,method,path:requestPath}]=requests
  assert.equal(method,'POST');assert.equal(requestPath,'/command')
  assert.match(headers['content-type'],/^application\/x-www-form-urlencoded/)
  const timestamp=headers['x-slack-request-timestamp']
  assert.ok(Math.abs(Date.now()/1000-Number(timestamp))<60)
  const signature='v0='+createHmac('sha256',secret).update('v0:'+timestamp+':'+body).digest('hex')
  assert.ok(headers['x-slack-signature']===signature,'the receiver can authenticate the exact body')
  assert.ok(!headers.cookie&&!headers.authorization&&!body.includes(secret))
  assert.deepEqual(Object.fromEntries(new URLSearchParams(body)),{command:'/oncall',text:invocation.text,channel_id:room.id,user_id:member.user.id,api_app_id:approval.id,trigger_id:attempted.intent})
  await call(path(room.id),'POST',attempted,member.cookie,409)
  const messages='/api/conversations/'+room.id+'/messages'
  assert.deepEqual(await call(messages,'GET',undefined,ownerCookie),[],'the other member sees neither invocation nor reply')
  await ownerPage.goto(origin+'/app?conversation='+room.id)
  await expect(ownerPage.locator('#compose-root')).toBeVisible()
  await expect(ownerPage.getByText(reply,{exact:true})).toHaveCount(0)

  async function refusedIn(room){
   await openRoom(room)
   assert.deepEqual((await call(path(room.id),'GET',undefined,member.cookie)).commands,[])
   await field.fill('/oncall next');await field.press('Enter')
   await expect(result).toContainText('Nothing was posted')
   // Direct submission with a known approval must be refused even when discovery is bypassed.
   await call(path(room.id),'POST',{...invocation,intent:crypto.randomUUID()},member.cookie,404)
   assert.equal(requests.length,1)
  }
  await refusedIn(other)
  await result.getByRole('button',{name:'Send as a message'}).click()
  await expect(field).toHaveValue('')
  const literal=await call('/api/conversations/'+other.id+'/messages','GET',undefined,ownerCookie)
  assert.deepEqual(literal.map(message=>message.body),['/oncall next'])
  assert.equal(requests.length,1)
  await openRoom(room)
  await expect(suggestion).toBeVisible()
  await ownerPage.goto(origin+'/app?view=team')
  await approvalCard.getByRole('button',{name:'Revoke Duty roster in dispatch'}).click()
  await expect(approvalCard).toContainText('Revoked')
  await suggestion.click() // This member still has the pre-revocation menu.
  await field.fill('/oncall stale');await field.press('Enter')
  await expect(result).toContainText('Command unavailable in this channel')
  await refusedIn(room)
  assert.deepEqual(await call(messages,'GET',undefined,ownerCookie),[])
 }finally{
  await browser?.close()
  await app?.close()
  await new Promise(resolve=>receiver.close(resolve))
 }
}
