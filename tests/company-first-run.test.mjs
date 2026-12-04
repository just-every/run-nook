import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {withFirstRun} from '@runeditrun/rer/modules/first-run'
import {catalogue,policy} from '@runeditrun/rer/modules/portability/catalogue'
import {normalizedPortability} from '../src/platform/storage/portability.mjs'
import {teamFixture} from './team-sql-support.mjs'
import {platformSource} from './part6/ts-source.mjs'
import {companyProduction} from './company-production.mjs'
import {pilotInstallation} from './pilot/runtime.mjs'

const root=fileURLToPath(new URL('..',import.meta.url))
const source=platformSource(root)
const {applyCompanySetup}=await source.load('src/platform/company-setup.server.ts')
const {validateNormalizedArchive}=await source.load('src/platform/storage/archive-validation.mjs')
source.close()

const intro={about:'We design gardens on Colorado’s Front Range.',offers:[{name:'Garden design'}]}
const receipt="SELECT actor,service,scope,count FROM nook_audit WHERE kind='workspace.first-content'"
const channels='SELECT id,name FROM nook_conversations ORDER BY id'

test('company setup waits for an owner claim, seeds once, and preserves owner edits',async()=>{
 const f=await teamFixture({bootstrap:false})
 try{
  const setup={DB:f.adapter}
  await applyCompanySetup(setup,intro)
  assert.deepEqual(f.db.prepare(channels).all(),[])
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM oa_operators').get().n,0)
  f.db.exec(`INSERT INTO oa_bootstrap VALUES(1,'first-owner',1);
   INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
   VALUES('first-owner','owner@example.test','Owner','owner','active',1)`)

  await Promise.all([applyCompanySetup(setup,intro),applyCompanySetup(setup,intro)])
  const seeded=f.db.prepare(channels).all()
  assert.equal(seeded.length,1)
  assert.equal(seeded[0].name,'welcome')
  const {id}=seeded[0]
  assert.deepEqual(f.db.prepare(receipt).all().map(row=>({...row})),[{actor:null,service:'installer',scope:id,count:2}])
  const message=f.db.prepare('SELECT id,body FROM nook_messages').get()
  assert.match(message.body,/Garden design/)
  assert.match(message.body,/Colorado’s Front Range/)
  const payload=JSON.parse(f.db.prepare('SELECT payload FROM nook_messages WHERE id=?').get(message.id).payload)
  assert.deepEqual(payload,{body:message.body,parent:null,attachments:[],mentions:[],urgent:false,urgentReason:null})
  const action=f.db.prepare('SELECT version,enabled,mandatory,actor FROM nook_default_actions WHERE conversation=?').get(id)
  assert.deepEqual({...action},{version:1,enabled:1,mandatory:0,actor:null})
  assert.equal(f.db.prepare('SELECT mandatory FROM nook_default_channels WHERE conversation=?').get(id).mandatory,0)
  assert.equal(f.db.prepare('SELECT singleton FROM oa_first_run').get(),undefined,'installer content does not confirm the owner account')
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM nook_notify_queue').get().n,0)
  await validateNormalizedArchive({read:async table=>f.db.prepare('SELECT * FROM '+table).all()})

  f.db.prepare('UPDATE nook_conversations SET name=? WHERE id=?').run('Team introductions',id)
  f.db.prepare('UPDATE nook_messages SET body=? WHERE id=?').run('The owner’s introduction',message.id)
  f.db.prepare('DELETE FROM nook_default_channels WHERE conversation=?').run(id)
  await applyCompanySetup(setup,{about:'Updated company details'})
  assert.equal(f.db.prepare(channels).get().name,'Team introductions')
  assert.equal(f.db.prepare('SELECT body FROM nook_messages').get().body,'The owner’s introduction')
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM nook_default_channels').get().n,0)
  assert.equal(f.db.prepare(receipt).all().length,1)
 }finally{f.close()}
})

test('company setup leaves an existing workspace and its setup confirmation alone',async()=>{
 const f=await teamFixture()
 try{
  const before=f.db.prepare(channels).all()
  await applyCompanySetup({DB:f.adapter},intro)
  assert.deepEqual(f.db.prepare(channels).all(),before)
  assert.equal(f.db.prepare(receipt).get(),undefined)
  assert.equal(f.db.prepare('SELECT singleton FROM oa_first_run').get(),undefined)
 }finally{f.close()}
})

test('a restored database has the same archive exclusions before the Worker starts',async()=>{
 const f=await teamFixture({bootstrap:false})
 try{
  const config=policy({product:'Nook',...normalizedPortability})
  const before=await catalogue(f.adapter,config)
  const worker=withFirstRun({fetch:()=>new Response(null)},{content:intro,apply:applyCompanySetup})
  await worker.fetch(new Request('https://nook.example.test/'),{DB:f.adapter})
  const started=await catalogue(f.adapter,config)
  assert.ok(started.excludedTables.includes('rer_first_run'))
 assert.ok(started.excludedTables.includes('rer_first_run_rows'))
 assert.equal(started.tables.some(table=>table.name.startsWith('rer_first_run')),false)
  assert.deepEqual(started.excludedTables,before.excludedTables)
 }finally{f.close()}
})

test('company setup through rer serves private onboarding and current public contacts',async t=>{
 const company={name:'Copper Fern Studio',...intro}
 const contacts={email:'contact@copper-fern.example',website:'https://copper-fern.example'}
 const installation=await pilotInstallation(root,{company:{...company,...contacts}})
 t.after(()=>installation.close())
 const {origin,directory,key}=installation
 const request=(path,{cookie,method='GET',data,headers={}}={})=>fetch(origin+path,{
  method,redirect:'manual',headers:{origin,...headers,...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},
  ...(data?{body:JSON.stringify(data)}:{}),
 })
 const json=async(path,options)=>{
  const response=await request(path,options)
  assert.equal(response.status,200,path)
  return response.json()
 }
 const enter=async as=>{
  const response=await request('/auth/dev/enter?as='+as,{headers:{'x-rer-dev-key':key}})
  assert.equal(response.status,303)
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  assert.ok(cookie,'local persona receives a session')
  return cookie
 }

 await t.test('signed-out visitors see the name and contacts without access to staff source',async()=>{
  const lobby=await request('/')
  assert.equal(lobby.status,200)
  const html=await lobby.text()
  assert.match(html,/Copper Fern Studio/)
  assert.match(html,/href="mailto:contact@copper-fern\.example"/)
  assert.match(html,/href="https:\/\/copper-fern\.example\/"/)
  assert.match(html,/href="\/signin"/)
  assert.equal(html.includes(intro.about),false)
  for(const path of ['/src/first-run.json','/src/first-run.json?raw','/src/first-run.json?import','/@id/__x00__virtual:nook-first-run']){
   const response=await request(path)
   assert.equal((await response.text()).includes(intro.about),false,path)
  }
 })

 const owner=await enter('owner')
 const setup=await request('/app',{cookie:owner})
 assert.equal(setup.headers.get('location'),'/setup')
 const confirmation=await fetch(origin+'/setup',{method:'POST',redirect:'manual',headers:{origin,cookie:owner},
  body:new URLSearchParams({confirm:'yes'})})
 assert.equal(confirmation.status,303)
 assert.equal(confirmation.headers.get('location'),'/app')
 const [welcome]=await json('/api/conversations',{cookie:owner})
 assert.equal(welcome.name,'welcome')
 const landing='/app?conversation='+welcome.id
 const history='/api/conversations/'+welcome.id+'/messages'
 const membership='/api/conversations/'+welcome.id+'/members'
 const ownerPage=await request('/app',{cookie:owner})
 assert.equal(ownerPage.headers.get('location'),landing,'the owner opens the seeded channel')
 const messages=await json(history,{cookie:owner})
 assert.equal(messages.length,1)
 assert.ok(messages[0].body.includes(intro.offers[0].name))
 assert.equal((await request(history)).status,401)

 await t.test('a new full member with a second channel still opens the welcome',async()=>{
  const member=await enter('member')
  const person=await json('/api/me',{cookie:member})
  const channel=await json('/api/conversations',{cookie:owner,method:'POST',data:{name:'Projects',kind:'channel'}})
  await json('/api/conversations/'+channel.id+'/members',{cookie:owner,method:'POST',data:{user:person.id}})
  const response=await request('/app',{cookie:member})
  assert.equal(response.headers.get('location'),landing)
  assert.deepEqual((await json(history,{cookie:member})).map(message=>message.id),[messages[0].id])
  await json('/api/conversations/'+welcome.id+'/read',{cookie:member,method:'POST',data:{seq:messages[0].sequence}})
  assert.equal((await request('/app',{cookie:member})).status,200,'a member who read the welcome can open the channel list')
 })

 await t.test('revoking a scoped guest removes both history access and the welcome landing',async()=>{
  const guest=await enter('guest')
  const person=await json('/api/me',{cookie:guest})
  assert.equal((await request(history,{cookie:guest})).status,200)
  await json(membership,{cookie:owner,method:'POST',data:{user:person.id,remove:true}})
  assert.equal((await request(history,{cookie:guest})).status,403)
  assert.equal((await request('/app',{cookie:guest})).status,200)
 })

 await installation.stop()
 await t.test('production answers update public contacts and the lobby follows the durable owner claim',
  ()=>companyProduction(installation,contacts))

 await t.test('a new set of company answers clears removed public contacts',async()=>{
  const answers=join(directory,'company-answers.json')
  await writeFile(answers,JSON.stringify({company}),{mode:0o600})
  await installation.run('setup','--answers',answers,'--non-interactive')
  const branding=JSON.parse(await readFile(join(directory,'src/branding.json'),'utf8'))
  assert.equal(branding.name,company.name)
  assert.deepEqual(branding.contact??{},{})
 })
})
