import assert from 'node:assert/strict'
import {test} from 'node:test'
import {teamFixture} from './team-sql-support.mjs'
import {platformSource} from './part6/ts-source.mjs'

const source=platformSource(new URL('..',import.meta.url).pathname)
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
  assert.equal(f.db.prepare('SELECT completed_by FROM oa_first_run').get().completed_by,f.db.prepare('SELECT claim_id FROM oa_bootstrap').get().claim_id)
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
