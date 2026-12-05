import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {existsSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {mkdtemp,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const root=resolve(import.meta.dirname,'..')
const rer=realpathSync(join(root,'node_modules/@runeditrun/rer'))
const owner={OWNER_EMAIL:'owner@example.test',MAIL_FROM:'auth@mail.runeditrun.com',SENDGRID_API_KEY:'test-only-sendgrid-key',MAIL_PROVIDER:'sendgrid'}

test('isolated rer deploy builds committed Nook and claims the owner through the hosted boundary',{timeout:20*60_000},async t=>{
 const clone=await mkdtemp(join(tmpdir(),'nook-owner-deploy-'));t.after(()=>rm(clone,{recursive:true,force:true}))
 const control=await mkdtemp(join(tmpdir(),'nook-deploy-control-'));t.after(()=>rm(control,{recursive:true,force:true}))
 const env={PATH:process.env.PATH,HOME:control,CI:'true',WRANGLER_SEND_METRICS:'false'}
 execFileSync('git',['clone','--quiet','--no-hardlinks',root,clone],{env})
 await symlink(join(root,'node_modules'),join(clone,'node_modules'),'dir')
 const declaration=JSON.parse(readFileSync(join(clone,'owner-deployment.json'),'utf8'))
 const environment='production',worker=declaration.project.split('/')[1]+'-'+environment
 const target={project:declaration.project,environment,worker,ownerPath:'/auth/bootstrap',returnTo:'/'}
 const setup=JSON.parse(readFileSync(join(clone,'rer-setup.json'),'utf8'))
 for(const [name,value] of Object.entries({'deploy.json':declaration,'target.json':target,'rer-setup.json':setup})){
  await writeFile(join(control,name),JSON.stringify(value),{mode:0o600})
 }

 // Prepare the real committed Worker without account inputs. Substitute this
 // product at the launcher's isolated build boundary; the controller still
 // validates it and drives the existing fake account through its own protocol.
 const builder=await mkdtemp(join(tmpdir(),'nook-deploy-build-'));t.after(()=>rm(builder,{recursive:true,force:true}))
 const buildEnv={...env,HOME:builder}
 execFileSync('pnpm',['run','build:app'],{cwd:clone,env:buildEnv,stdio:'pipe',maxBuffer:4*1024*1024})
 const helper=join(builder,'prepare.mjs')
 await writeFile(helper,`
  import {packageBuild} from ${JSON.stringify(pathToFileURL(join(rer,'modules/deploy-kit/prepare.mjs')).href)}
  export async function isolatedBuild({root,sourceSha,inputs}){
   const source={sha:sourceSha,tree:${JSON.stringify(execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:clone,env,encoding:'utf8'}).trim())}}
   const artifact=await packageBuild({root,source,runIdentity:{id:'0',attempt:'1'},productDirectory:''})
   return {artifact,declaration:${JSON.stringify(declaration)},mailProvider:inputs.mailProvider,owner:{path:'/auth/bootstrap',returnTo:'/'}}
  }
 `)
 const launcher=join(builder,'launch.mjs')
 await writeFile(launcher,`
  import {registerHooks} from 'node:module'
  registerHooks({resolve(specifier,context,next){
   return specifier==='./isolated-build.mjs'&&context.parentURL===${JSON.stringify(pathToFileURL(join(rer,'cli/isolated-deploy.mjs')).href)}
    ?{url:${JSON.stringify(pathToFileURL(helper).href)},shortCircuit:true}:next(specifier,context)
  }})
  await import(${JSON.stringify(pathToFileURL(join(rer,'bin/rer.mjs')).href)})
 `)
 const report=join(control,'provider.json'),settings=join(control,'settings.env')
 const deploy=values=>{
  rmSync(report,{force:true})
  writeFileSync(settings,Object.entries(values).map(([key,value])=>key+'='+value).join('\n')+'\n',{mode:0o600})
  const result=spawnSync(process.execPath,['--import',pathToFileURL(join(root,'tests/fake-cloudflare.mjs')).href,launcher,'deploy','--env-file',settings,'--json','--non-interactive'],{cwd:clone,encoding:'utf8',timeout:15*60_000,env:{...env,RER_DEPLOY_CONTROL:control,NOOK_FAKE_CLOUDFLARE_REPORT:report}})
  const events=result.stdout.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line))
  const output=result.stdout+result.stderr
  for(const value of Object.values(values).filter(value=>value!=='sendgrid'))assert.ok(!output.includes(value),'deploy output never prints private input')
  return {status:result.status,result:events.find(event=>event.event==='result'),error:events.find(event=>event.event==='error'),output,provider:existsSync(report)?JSON.parse(readFileSync(report,'utf8')):{writes:0}}
 }

 const mail={...owner};delete mail.OWNER_EMAIL
 const absent=deploy(mail)
 assert.notEqual(absent.status,0,absent.output)
 assert.match(absent.error?.message??'',/OWNER_EMAIL|owner (?:email|mailbox)/i)
 assert.equal(absent.provider.writes,0,'missing owner refuses before any provider write')

 const first=deploy(owner)
 assert.equal(first.status,0,first.output)
 assert.equal(first.result.ok,true)
 assert.equal(first.provider.deployed,true,JSON.stringify(first.result))
 assert.deepEqual(first.provider.databases,[worker+'-db'])
 for(const table of ['oa_operators','workspace','rer_first_run','rer_first_run_rows','agent_door_installer_grants'])assert.ok(first.provider.tables[0].includes(table),table)
 assert.equal(first.provider.claims,1,'rer deploy claims the hosted owner once')
 assert.equal(first.provider.secrets.includes('SETUP_TOKEN'),false,'the spent setup token is retired from the Worker')
})
