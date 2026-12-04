import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {request as httpRequest} from 'node:http'
import {once} from 'node:events'
import {text} from 'node:stream/consumers'
import {localD1Migrations} from './local-d1-migrations.mjs'
import {mailRuntime} from './mail-runtime.mjs'
import {freePort} from './worker-ports.mjs'

export async function companyProduction(t,installation,previous) {
 const {directory,run}=installation
 const answers=join(directory,'production-answers.json')
 const product=join(directory,'.rer/deploy/product'),state=join(directory,'.rer/test-company-state')
 const origin='http://127.0.0.1:'+await freePort()
 const hostedOrigin='https://workspace.example.test'
 const token=randomUUID(),bindings={OWNER_EMAIL:'owner@example.test',SESSION_SECRET:randomUUID()+randomUUID(),SETUP_TOKEN:token}
 const company={name:'Elm & Finch',about:'Private staff orientation for this installation.'}
 const firstEmail='contact@elm-finch.example',website='https://elm-finch.example/'
 const heading=company.name.replace('&','&amp;')
 const config=join(product,'dist/server/wrangler.json')
 const brandPath=join(directory,'src/branding.json'),before=await readFile(brandPath,'utf8')
 const firstRunPath=join(directory,'src/first-run.json'),beforeFirstRun=await readFile(firstRunPath,'utf8')
 const build=async details=>{
  await writeFile(answers,JSON.stringify({company:details}),{mode:0o600})
  await run('deploy','--dry-run','--answers',answers,'--non-interactive')
  assert.equal(await readFile(brandPath,'utf8'),before)
  assert.equal(await readFile(firstRunPath,'utf8'),beforeFirstRun)
 }
 const serve=()=>mailRuntime({root:product,state,origin,hostedOrigin,bindings})
 // Miniflare reads the original HTTPS URL at its loopback listener. Node's
 // HTTP client preserves the matching Host across that transport.
 const request=async(path,{method='GET',headers={},body}={})=>{
  const outgoing=httpRequest(origin+path,{method,headers:{...headers,
   host:new URL(hostedOrigin).host,'MF-Original-URL':hostedOrigin+path}})
  const received=once(outgoing,'response')
  outgoing.end(body)
  const [response]=await received
  return {status:response.statusCode,headers:response.headers,body:await text(response)}
 }
 const lobby=async(expectedHeading,cookie)=>{
  const response=await request('/',{headers:cookie?{cookie}:{}})
  assert.equal(response.status,200)
  const html=response.body
  assert.equal(/<h1 data-rer-name>([^<]+)<\/h1>/.exec(html)?.[1],expectedHeading)
  for(const text of [previous.email,previous.website,company.about])assert.ok(!html.includes(text))
  return html
 }
 const claimState=async()=>{
  const response=await request('/setup/state')
  assert.equal(response.status,200)
  return JSON.parse(response.body).state
 }

 // Production answers replace the local installation's public details for the build.
 assert.deepEqual(JSON.parse(before).contact,previous)
 await build({...company,email:firstEmail,website})
 const migrations=(await readdir(join(product,'migrations/core'))).filter(name=>name.endsWith('.sql')).sort()
 await localD1Migrations(config,state).apply(migrations)
 let worker=await serve(),cookie
 try {
  assert.equal(await claimState(),'unclaimed')
  const fresh=await lobby(heading)
  assert.match(fresh,/href="\/setup">Finish setup</)
  assert.doesNotMatch(fresh,/href="\/signin"/)
  assert.ok(fresh.includes(`href="mailto:${firstEmail}"`))
  assert.ok(fresh.includes(`href="${website}">Visit the company website<`))
  t.diagnostic(`First Worker served ${company.name} with ${firstEmail} and ${website}`)
  const response=await request('/auth/bootstrap',{method:'POST',
   headers:{origin:hostedOrigin,'content-type':'application/json'},body:JSON.stringify({token,displayName:'Fixture Owner'})})
  assert.equal(response.status,303)
  cookie=(response.headers['set-cookie']??[]).map(value=>value.split(';')[0]).join('; ')
  assert.ok(cookie)
  assert.equal(await claimState(),'claimed')
  assert.match(await lobby(heading),/href="\/signin">Sign in</)
  assert.match(await lobby(heading,cookie),/href="\/app">Open workspace</)
 }finally{await worker.close()}

 const email='hello@elm-finch.example'
 await build({email})
 worker=await serve()
 try {
  const updated=await lobby(heading)
  assert.match(updated,/href="\/signin">Sign in</)
  assert.ok(updated.includes(`href="mailto:${email}"`))
  assert.ok(!updated.includes(firstEmail))
  assert.ok(!updated.includes(website))
  assert.doesNotMatch(updated,/Visit the company website/)
  assert.match(await lobby(heading,cookie),/href="\/app">Open workspace</)
  t.diagnostic(`Second Worker served ${company.name} with ${email} and no website`)
 }finally{await worker.close()}

 await build({about:company.about})
 worker=await serve()
 try {
  assert.doesNotMatch(await lobby(heading),/mailto:|Visit the company website/)
 }finally{await worker.close()}
}
