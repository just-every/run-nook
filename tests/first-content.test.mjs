import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {withFirstRun} from '@runeditrun/rer/modules/first-run'
import {teamFixture} from './team-sql-support.mjs'

const {starter}=JSON.parse(readFileSync(new URL('../src/first-run.json',import.meta.url),'utf8'))

test('fresh Nook reserves the owner’s private starter before claim, once per installation',async()=>{
 const fixture=await teamFixture({bootstrap:false})
 try {
  const env={DB:fixture.adapter}
  const request=new Request('https://willow-workshop.example/health')
  const health={fetch:()=>Response.json({ok:true})}
  const coldOpen=()=>withFirstRun(health,{starter}).fetch(request,env)
  assert.equal((await coldOpen()).status,200)
  const receipt=fixture.db.prepare("SELECT outcome FROM nook_audit WHERE id='workspace:starter'")
  assert.equal(fixture.db.prepare('SELECT count(*) AS n FROM oa_operators').get().n,0)
  assert.equal(fixture.db.prepare('SELECT count(*) AS n FROM nook_conversations').get().n,0)
  assert.equal(receipt.get()?.outcome,'uncertain','fresh migrations reserve the starter for its future owner')
  await coldOpen()
  assert.equal(fixture.db.prepare('SELECT count(*) AS n FROM rer_first_run').get().n,1)
  fixture.db.prepare("DELETE FROM nook_audit WHERE id='workspace:starter'").run()
  await coldOpen()
  assert.equal(receipt.get(),undefined)
 }finally{fixture.close()}
})
