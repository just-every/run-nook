import {installDependencies} from './install-dependencies.mjs'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtemp,readFile,mkdir,rm,rename,appendFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {released} from './worker-ports.mjs'
import {approveInstaller,launchInstaller} from './installer-approval.mjs'
import {chromium,expect} from '@playwright/test'
import {devKey,keyed} from './dev-key.mjs'
import {copyWorkingTree} from './working-tree-copy.mjs'

async function checkWorkspaceBranding(origin,name){
 const browser=await keyed(chromium).launch({headless:true})
 try{
  for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:width===390?844:1000}})
   try{
    const page=await context.newPage()
    await page.goto(origin+'/')
    await expect(page.locator('h1 [data-rer-name]')).toHaveText(name)
    await expect.poll(async()=> (await page.title()).replace(/ Dev$/,'')).toBe(name)
    await expect(page.getByRole('link',{name:'Nook',exact:true})).toBeVisible()
    await page.goto(origin+'/signin')
    await expect(page.getByRole('heading',{name:'Sign in to '+name,exact:true})).toBeVisible()
    await page.getByRole('link',{name:'Sign in as NativeOwner',exact:true}).click()
    if(new URL(page.url()).pathname==='/setup'){
     await page.getByRole('checkbox').check()
     await Promise.all([
      page.waitForURL(url=>url.pathname==='/app',{waitUntil:'commit',timeout:90_000}),
      page.getByRole('button',{name:'Finish setup'}).click({noWaitAfter:true}),
     ])
    }
    await page.goto(origin+'/app?view=you',{waitUntil:'domcontentloaded',timeout:90_000})
    await expect(page.locator('.workspace-brand')).toHaveAttribute('aria-label',name+' home')
    await expect(page.locator('.workspace-brand [data-rer-name]')).toHaveText(name)
    // This entry is written after hydration. The guided dev server compiles its client on first visit.
    await expect(page.locator('.workspaces-section [aria-current] strong')).toContainText(name,{timeout:90_000})
    await expect(page.getByRole('region',{name:'Push notifications',exact:true})).toContainText('Install '+name)
    await expect.poll(async()=> (await page.title()).replace(/ Dev$/,'')).toBe('You · '+name)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`the workspace fits at ${width}px`)
    const manifest=await context.request.get(origin+'/manifest.webmanifest')
    assert.equal(manifest.status(),200)
    assert.match(manifest.headers()['content-type'],/^application\/manifest\+json/)
    const app=await manifest.json()
    assert.deepEqual([app.name,app.short_name,app.id],[name,name,'/app'])
    await page.goto(origin+'/docs')
    await expect(page.locator('.site-header .site-brand-word')).toHaveText(name)
    await expect.poll(async()=> (await page.title()).replace(/ Dev$/,'')).toBe(name+' docs')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`the docs fit at ${width}px`)
   }finally{await context.close()}
  }
 }finally{await browser.close()}
}

function workspaceSnapshot(path){
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  const names=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'nook_%' OR name IN ('oa_operators','oa_sessions','oa_bootstrap')) AND name NOT LIKE 'nook_search%' ORDER BY name").all().map(row=>row.name);
  return Object.fromEntries(names.map(name=>[name,db.prepare('SELECT * FROM '+name).all().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]));
 }finally{db.close()}
}
function assertReinstallPreserved(before,after){
 const previousSessions=new Set(before.oa_sessions.map(session=>session.id))
 const ownerId=before.oa_bootstrap[0].claim_id
 // Rer verifies the owner entry in a disposable browser. Its local session
 // also writes an audit event and advances the same owner's last sign-in.
 const probeSessions=after.oa_sessions.filter(session=>!previousSessions.has(session.id))
 assert.ok(probeSessions.every(session=>session.kind==='dev'&&session.operator_id===ownerId),'the reinstall may only add local readiness sessions for the owner')
 const probeAuditIds=new Set(probeSessions.map(session=>`session:${session.id}:start`))
 for(const session of probeSessions){
  const audit=after.nook_audit.find(row=>row.id===`session:${session.id}:start`)
  assert.ok(audit?.kind==='session.started'&&audit.actor===ownerId&&audit.at===session.created_at,'the readiness session has its owner audit event')
 }
 const previousOwner=before.oa_operators.find(operator=>operator.id===ownerId)
 const owner=after.oa_operators.find(operator=>operator.id===ownerId)
 const lastSignIn=probeSessions.reduce((value,session)=>Math.max(value??0,session.created_at),previousOwner.last_signin_at)
 assert.equal(owner.last_signin_at,lastSignIn,'only these sessions advance the owner’s last sign-in')
 owner.last_signin_at=previousOwner.last_signin_at
 after.nook_audit=after.nook_audit.filter(row=>!probeAuditIds.has(row.id))
 after.oa_sessions=after.oa_sessions.filter(session=>previousSessions.has(session.id))
 assert.ok(JSON.stringify(after)===JSON.stringify(before),'guided reinstall preserves workspace rows, people, owner and every existing session')
}
export async function runInstallerWorkflow(h){
 const {root,states,port,check,evidence,databasePath,stop}=h
 // The guided installer runs in a fresh clone, never over this checkout's own state;
 // install its locked package tools before opening the guided installer.
 const {RER_LOCAL_OPERATION:_,...baseEnv}=h.env,env={...baseEnv,RER_SERVER_JOURNEY:'1'}
 let app
 let state=h.getState(),origin=h.getOrigin(),guidedPort
 // The restarted clone uses the test provider edge and its own ordinary local identity key.
 async function start(port){h.setState(state);const vars=resolve(app,'.dev.vars');if(!(await readFile(vars,'utf8')).includes('RER_DEV_KEY='))await appendFile(vars,`RER_DEV_KEY=${devKey}\n`);await h.start(guidedPort??port,{envFile:resolve(app,'.dev.vars')});origin=h.getOrigin()}
 await check('guided Base installer → two-user full HTTP workflow → populated guided rerun/restart/archive/restore',async()=>{
  const {runWorkflow,verifyWorkflow,workflowReport}=await import(pathToFileURL(resolve(root,'scripts/workflow-proof.mjs')))
  app=await mkdtemp(resolve(tmpdir(),'nook-guided-'));execFileSync('git',['clone','--quiet','--no-hardlinks',root,app]);await copyWorkingTree(root,app)
  // `rer setup` writes the checkout's dev key before anything starts; the guided installer only reads it, so the clone gets the harness's key the same way.
  await mkdir(resolve(app,'.rer/local'),{recursive:true,mode:0o700});await writeFile(resolve(app,'.rer/local/dev-key.env'),`RER_DEV_KEY=${devKey}\n`,{mode:0o600})
  const localState=resolve(app,'.wrangler/state'),branding=await readFile(resolve(app,'src/branding.json'));
  await stop();state=localState;states.push(state)
  let installer
  try {
   await installDependencies(app,env)
   installer=await launchInstaller(app,['--port',String(port),'--no-prefill'],env)
   const original=JSON.parse(branding);const input={WORKSPACE_NAME:'Juniper Finch Workshop',PRIMARY_COLOR:original.primaryColor,OWNER_EMAIL:'nativeowner@example.test',displayName:'NativeOwner',MAIL_PROVIDER:'development',MAIL_FROM:'auth@localhost.test',IDENTITY_PROVIDER:''}
   const held=await mkdtemp(resolve(tmpdir(),'nook-build-repair-'));states.push(held);const entry=resolve(app,'src/server.ts'),preserved=resolve(held,'server.ts');
   await rename(entry,preserved);let failed;try{failed=await approveInstaller(installer,input,{phase:'failed'})}finally{await rename(preserved,entry)}
   assert.equal(failed.appUrl,undefined,'failed build starts no application');await installer.close();installer=undefined;
   installer=await launchInstaller(app,['--port',String(port),'--resume'],env);assert.deepEqual((await installer.state()).draft,input,'failed attempt keeps approved answers');
   origin=await approveInstaller(installer,input);guidedPort=Number(new URL(origin).port)
   await checkWorkspaceBranding(origin,input.WORKSPACE_NAME)
   // Setup satisfies every local input; owner-account deploy inputs come only from the shell.
   const deployInputs={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'test-only-token',SESSION_SECRET:'test-only-production-session-secret',SETUP_TOKEN:'test-only-production-setup-token',OWNER_EMAIL:'nativeowner@example.test',MAIL_FROM:'auth@example.test',SENDGRID_API_KEY:'test-only-sendgrid-key'}
   const diagnostic=await new Promise((ok,bad)=>{const child=spawn(process.execPath,['node_modules/@runeditrun/rer/bin/rer.mjs','doctor','--json'],{cwd:app,env:{...env,...deployInputs},stdio:['ignore','pipe','pipe']});let text='';child.stdout.on('data',value=>text+=value);child.stderr.on('data',()=>{});child.once('error',bad);child.once('close',code=>code===0?ok(text):bad(Error('Installed public diagnostics failed: '+text))) });const diagnosticResult=diagnostic.trim().split('\n').map(line=>JSON.parse(line)).find(event=>event.event==='result');assert.equal(diagnosticResult.diagnostics.ok,true);assert.deepEqual(diagnosticResult.diagnostics.missingInputs,[]);
   const phase=(await installer.state()).phase;await installer.close();installer=undefined;await released(guidedPort);await start(port)
   const proof=await runWorkflow(origin);const initial=await verifyWorkflow(origin,proof)
   const guide={failureThenResume:true,oneApprovalPerAttempt:true,providers:false,phase,branding:input,appPort:Number(new URL(origin).port)}
   await stop()
   const persisted=await databasePath(state),beforeBuild=await readFile(persisted)
   await new Promise((ok,bad)=>{const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','build'],{cwd:app,env,stdio:'inherit'});child.once('error',bad);child.once('exit',code=>code===0?ok():bad(Error('Populated rebuild failed')))})
   assert.deepEqual(await readFile(persisted),beforeBuild,'rebuilding preserves existing D1 bytes')
   const beforeRerun=workspaceSnapshot(persisted)
   installer=await launchInstaller(app,['--port',String(port),'--resume'],env)
   assert.deepEqual((await installer.state()).draft,input,'the second wizard retains the approved setup')
   origin=await approveInstaller(installer,input)
   await installer.close();installer=undefined;await released(guidedPort);await start(port)
   const reinstalled=await verifyWorkflow(origin,proof,{preservedSessions:true});await stop()
   assert.equal(await databasePath(state),persisted,'the second installation uses the populated D1 store')
   assertReinstallPreserved(beforeRerun,workspaceSnapshot(persisted))
   await start(port);const restarted=await verifyWorkflow(origin,proof);await stop()
   const portable=await (await import('./runtime-portability.mjs')).runPortabilityWorkflow({root:app,state,states,proof,ownerEmail:input.OWNER_EMAIL,databasePath,command:h.command,start,stop,verify:()=>verifyWorkflow(origin,proof,{sessionsExcluded:true})})
   evidence.guidedWorkflow={...workflowReport(proof),guide,initial,portable,reinstalled:{...reinstalled,secondApproval:true,sameD1:true,completeWorkspacePreserved:true,originalSessionsValid:true},restarted,restored:portable,normalizedStorage:true}
  } finally {await installer?.close();await stop();await rm(app,{recursive:true,force:true})}
 })

 h.setState(state)
}
