import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,symlinkSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {assertBuildStateSafe,persistencePath} from '../scripts/persistence.mjs'
import {lifecycle} from '../scripts/installer/local.mjs'

test('build/install refuse populated or ambiguous dist state and physical aliases before effects',async()=>{
 const root=mkdtempSync(join(tmpdir(),'nook-preserve-'))
 try{
  mkdirSync(join(root,'src'));writeFileSync(join(root,'src/branding.json'),'preserve branding')
  const legacy=join(root,'dist/server/.wrangler/state/v3/d1/private.sqlite');mkdirSync(dirname(legacy),{recursive:true});const db=new DatabaseSync(legacy);db.exec("CREATE TABLE private_state(body TEXT); INSERT INTO private_state VALUES('must survive refusal')");db.close();const bytes=readFileSync(legacy)
  const canonical=join(root,'.wrangler/state');mkdirSync(canonical,{recursive:true});writeFileSync(join(canonical,'sentinel'),'second store')
  assert.throws(()=>assertBuildStateSafe(root),/Build-local/)
  const state={},steps=[];await assert.rejects(()=>lifecycle.run(root,{WORKSPACE_NAME:'replace',PRIMARY_COLOR:'#ffffff'},{state,step:async s=>steps.push(s),phase:async phase=>state.phase=phase},()=>assert.fail('started app'),undefined),/legacy state|Build-local/)
  assert.deepEqual(steps,[]);assert.equal(readFileSync(join(root,'src/branding.json'),'utf8'),'preserve branding');assert.deepEqual(readFileSync(legacy),bytes);assert.equal(readFileSync(join(canonical,'sentinel'),'utf8'),'second store')
  rmSync(join(root,'dist'),{recursive:true});assertBuildStateSafe(root);assert.deepEqual(readFileSync(join(canonical,'sentinel')),Buffer.from('second store'))
  assert.throws(()=>persistencePath(root,'dist/custom-state'),/outside disposable/)
  rmSync(join(root,'.wrangler'),{recursive:true});mkdirSync(join(root,'.wrangler'));mkdirSync(join(root,'dist/state'),{recursive:true});symlinkSync('../dist/state',canonical);assert.throws(()=>assertBuildStateSafe(root),/outside disposable/)
  rmSync(canonical);symlinkSync(join(root,'missing'),canonical);assert.throws(()=>assertBuildStateSafe(root),/Unresolved/)
 }finally{rmSync(root,{recursive:true,force:true})}
})

test('setup of a checkout with a retained owner preserves its workspace branding bytes',async()=>{
 const root=mkdtempSync(join(tmpdir(),'nook-update-branding-'))
 try{
  const branding=join(root,'src/branding.json'),database=join(root,'.wrangler/state/v3/d1/miniflare-D1DatabaseObject/workspace.sqlite')
  mkdirSync(dirname(branding),{recursive:true});mkdirSync(dirname(database),{recursive:true})
  const source=Buffer.from('{"name":"Harborlight Ferry Operations","primaryColor":"#245a7a"}\n')
  writeFileSync(branding,source)
  const db=new DatabaseSync(database)
  try{
   db.exec(readFileSync(new URL('../migrations/0005_operator_auth.sql',import.meta.url),'utf8'))
   db.exec("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner','owner@example.test','Owner','owner','active',0); INSERT INTO oa_bootstrap VALUES(1,'owner',0)")
  }finally{db.close()}
  const input={WORKSPACE_NAME:'Nook',PRIMARY_COLOR:'#c24e5b',OWNER_EMAIL:'owner@example.test'}
  await lifecycle.hooks.prepare({root,input,store:{report:()=>{}}})
  assert.deepEqual(readFileSync(branding),source)
 }finally{rmSync(root,{recursive:true,force:true})}
})

test('first setup still writes the chosen workspace name and accent',async()=>{
 const root=mkdtempSync(join(tmpdir(),'nook-first-branding-'))
 try{
  const branding=join(root,'src/branding.json')
  mkdirSync(dirname(branding),{recursive:true})
  writeFileSync(branding,'{"name":"Nook","primaryColor":"#c24e5b"}\n')
  const input={WORKSPACE_NAME:'Harborlight Ferry Operations',PRIMARY_COLOR:'#245a7a',OWNER_EMAIL:'owner@example.test'}
  await lifecycle.hooks.prepare({root,input,store:{report:()=>{}}})
  assert.deepEqual(JSON.parse(readFileSync(branding,'utf8')),{name:input.WORKSPACE_NAME,primaryColor:input.PRIMARY_COLOR})
 }finally{rmSync(root,{recursive:true,force:true})}
})

test('setup refuses unrecovered archive identities and leaves workspace branding and data intact',async()=>{
 const root=mkdtempSync(join(tmpdir(),'nook-restore-branding-'))
 try{
  const branding=join(root,'src/branding.json'),database=join(root,'.wrangler/state/v3/d1/miniflare-D1DatabaseObject/workspace.sqlite')
  mkdirSync(dirname(branding),{recursive:true});mkdirSync(dirname(database),{recursive:true})
  const source=Buffer.from('{"name":"Harborlight Ferry Operations","primaryColor":"#245a7a"}\n')
  writeFileSync(branding,source)
  const db=new DatabaseSync(database)
  try{
   for(const migration of ['0001_workspace.sql','0005_operator_auth.sql','0010_normalized_storage.sql']){
    db.exec(readFileSync(new URL('../migrations/'+migration,import.meta.url),'utf8'))
   }
   // Native archive import retains the actor but excludes sign-in authority.
   db.exec("INSERT INTO nook_actors VALUES('archived-owner','Owner','owner@example.test','owner',1)")
  }finally{db.close()}
  const archiveState=readFileSync(database)
  const input={WORKSPACE_NAME:'Nook',PRIMARY_COLOR:'#c24e5b',OWNER_EMAIL:'owner@example.test'}
  const [result]=await Promise.allSettled([lifecycle.hooks.prepare({root,input,store:{report:()=>{}}})])
  assert.deepEqual(readFileSync(branding),source)
  assert.deepEqual(readFileSync(database),archiveState)
  assert.equal(result.status,'rejected')
  assert.equal(result.reason.exitCode,4)
 }finally{rmSync(root,{recursive:true,force:true})}
})
