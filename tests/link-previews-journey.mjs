import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {dirname,relative,resolve} from 'node:path'
import {expect} from '@playwright/test'
import {browserWidths,checkScreen,evidenceDirectory} from './browser-support.mjs'
import {installation} from './push/fixture.mjs'

const articleHost = 'article.link-fixture.example'
const privateHost = 'private.link-fixture.example'
const redirectHost = 'redirect.link-fixture.example'
const recheckHost = 'recheck.link-fixture.example'
const ipv6Host = 'ipv6.link-fixture.example'
const publicIP = '93.184.216.34'
const publicIPv6 = '2001:4860:4860::8888'
const title = 'Launch & field notes'
const description = 'The <b>first</b> article in the series.'
const siteName = 'Fixture Journal'
const html = `<!doctype html><html><head>
<title>Fallback title</title><meta name="description" content="Fallback description">
<meta property="og:title" content="Launch &amp; field notes">
<meta property="og:description" content="The &lt;b&gt;first&lt;/b&gt; article in the series.">
<meta property="og:site_name" content="${siteName}">
<meta property="og:image" content="https://image.link-fixture.example/pixel">
</head><body>Article</body></html>`

async function workerModules() {
 const output = resolve('dist/server')
 const paths = [resolve(output,'index.js'),...(await readdir(resolve(output,'assets')))
  .filter(name => name.endsWith('.js')).map(name => resolve(output,'assets',name))]
 const fixture = resolve(output,'link-preview-socket-fixture.js')
 let replaced = 0
 const modules = await Promise.all(paths.map(async path => {
  const source = await readFile(path,'utf8')
  const replacement = relative(dirname(path),fixture)
  const contents = source.replace(/(from\s*)['"]cloudflare:sockets['"]/g, (_,from) => {
   replaced++
   return from + JSON.stringify(replacement.startsWith('.') ? replacement : './'+replacement)
  })
  return contents === source ? {type:'ESModule',path} : {type:'ESModule',path,contents}
 }))
 assert.equal(replaced,1,'the built preview transport imports the socket module once')
 modules.push({type:'ESModule',path:fixture,contents:await readFile('tests/link-previews/socket-fixture.mjs','utf8')})
 return modules
}

function fixtureNetwork() {
 const lookups = [], dials = [], requests = [], errors = []
 const edge = async request => {
  try {
   const url = new URL(request.url)
   if (url.hostname === 'cloudflare-dns.com') {
    assert.equal(url.pathname,'/dns-query')
    assert.equal(request.headers.get('cookie'),null)
    assert.equal(request.headers.get('authorization'),null)
    const host = url.searchParams.get('name')
    const type = Number(url.searchParams.get('type'))
    lookups.push({host,type})
    assert.ok([articleHost,privateHost,redirectHost,recheckHost,ipv6Host].includes(host),host)
    if (host === ipv6Host) return Response.json({Status:0,Answer:type === 28 ? [{type,data:publicIPv6}] : []})
    let data = publicIP
    if (host === privateHost || (host === recheckHost && lookups.filter(x => x.host === host && x.type === type).length > 1)) data = '10.0.0.5'
    return Response.json({Status:0,Answer:type === 1 ? [{type,data}] : []})
   }
   assert.equal(url.hostname,'sockets.link-fixture.example')
   const body = await request.json()
   if (url.pathname === '/dial') {
    dials.push(body)
    assert.ok([publicIP,'['+publicIPv6+']'].includes(body.hostname),'only a checked numeric public IP can be dialed')
    assert.equal(body.port,443)
    assert.equal(body.secureTransport,'starttls')
    return new Response(null,{status:204})
   }
   assert.equal(url.pathname,'/request')
   requests.push(body)
   const {hostname,expectedServerHostname,request:wire} = body
   assert.equal(hostname,expectedServerHostname === ipv6Host ? '['+publicIPv6+']' : publicIP)
   assert.ok([articleHost,redirectHost,recheckHost,ipv6Host].includes(expectedServerHostname))
   assert.match(wire,new RegExp('\\r\\nHost: '+expectedServerHostname.replaceAll('.','\\.')+'\\r\\n'))
   assert.doesNotMatch(wire,/cookie|authorization|referer|nook/i)
   if (expectedServerHostname === redirectHost) {
    return new Response('HTTP/1.1 302 Found\r\nLocation: https://'+privateHost+'/secret\r\n\r\n')
   }
   if (expectedServerHostname === recheckHost) {
    return new Response('HTTP/1.1 307 Temporary Redirect\r\nLocation: /other\r\n\r\n')
   }
   if (expectedServerHostname === ipv6Host) {
    assert.match(wire,/^GET \/article HTTP\/1\.1\r\n/)
    const page = '<title>IPv6 fixture</title><meta name="description" content="An IPv6 article">'
    return new Response('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: '+page.length+'\r\n\r\n'+page)
   }
   if (wire.startsWith('GET /redirect HTTP/1.1')) {
    return new Response('HTTP/1.1 301 Moved Permanently\r\nLocation: https://'+ipv6Host+'/article\r\n\r\n')
   }
   assert.match(wire,/^GET \/article\?edition=(1440|390) HTTP\/1\.1\r\n/)
   return new Response('HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nTransfer-Encoding: chunked\r\n\r\n'
    + Buffer.byteLength(html).toString(16)+'\r\n'+html+'\r\n0\r\n\r\n')
  } catch (error) {
   errors.push(error)
   throw error
  }
 }
 return {edge,lookups,dials,requests,errors}
}

test('NOOK-068 previews a pasted public article, blocks private destinations on each hop and persists author dismissal across sessions',{timeout:180000},async () => {
 const network = fixtureNetwork()
 const app = await installation(network.edge,{workerOptions:{
  modules:await workerModules(),
  assets:{directory:resolve('dist/client'),binding:'ASSETS',run_worker_first:true},
 }})
 const {call,db,ownerCookie,origin} = app
 try {
  const room = await call('/api/conversations','POST',{name:'Link previews',kind:'private'},ownerCookie)
  const separate = await call('/api/conversations','POST',{name:'Separate room',kind:'private'},ownerCookie)
  const author = await app.invite('Preview-Author',room.id)
  const reader = await app.invite('Preview-Reader',room.id)
  const outsider = await app.invite('Preview-Outsider',separate.id)
  const secondSession = await app.signIn('Preview-Author@example.test')
  assert.equal(secondSession.user.id,author.user.id)
  assert.notEqual(secondSession.cookie,author.cookie)

  const messages = '/api/conversations/'+room.id+'/messages'
  const path = id => messages+'/'+id+'/link-preview'
  const post = body => call(messages,'POST',{body,intent:crypto.randomUUID()},author.cookie)
  const read = (id,cookie=reader.cookie,status=200) => call(path(id),'GET',undefined,cookie,status)
  const dismiss = (id,version,cookie,status=200) => call(path(id),'DELETE',{version},cookie,status)
  // The MCP journey proves that an agent send writes this attribution atomically.
  const agentMessage = await post('https://'+articleHost+'/article?edition=1440')
  await db.prepare('INSERT INTO nook_agent_activity(operation,agent,agent_name,sponsor,sponsor_name,approvers,resource,version,at) VALUES(?,?,?,?,?,?,?,?,?)')
   .bind(crypto.randomUUID(),crypto.randomUUID(),'Fixture clerk',author.user.id,'Fixture sponsor','[]',agentMessage.id,1,agentMessage.created).run()
  assert.equal((await read(agentMessage.id)).preview,null)
  assert.equal(network.lookups.length,0,'agent-authored links cannot start a preview lookup')
  for (const link of ['https://127.0.0.1','https://10.0.0.5','http://169.254.169.254',
   '<https://[::ffff:127.0.0.1]>','<https://[fd00::1]>','<https://[fe80::1]>','https://'+privateHost,'https://user:pass@'+articleHost,
   'https://'+articleHost+':8443','`https://'+articleHost+'`','![Image](https://'+articleHost+')']) {
   const before = network.dials.length
   const message = await post(link)
   assert.equal((await read(message.id)).preview,null,link)
   assert.equal(network.dials.length,before,'no connection for '+link)
  }
  for (const host of [redirectHost,recheckHost]) {
   const before = network.dials.length
   const message = await post('https://'+host+'/start')
   await read(message.id,outsider.cookie,403)
   await read(message.id,'',401)
   await call(`/api/conversations/${separate.id}/messages/${message.id}/link-preview`,'GET',undefined,outsider.cookie,404)
   assert.equal(network.dials.length,before,'unauthorized requests make no connection')
   assert.equal((await read(message.id)).preview,null)
   assert.deepEqual(network.errors,[])
   assert.equal(network.dials.length,before+1,'only the redirect origin is dialed: '+JSON.stringify(network.lookups))
   assert.equal((await read(message.id)).preview,null)
   assert.equal(network.dials.length,before+1,'a rejected preview is cached briefly')
  }
  assert.equal(network.lookups.filter(x => x.host === privateHost && x.type === 1).length,2)
  assert.equal(network.lookups.filter(x => x.host === recheckHost && x.type === 1).length,2,'same-host redirects revalidate DNS')

  const ipv6Article = await post('[IPv6 article](https://'+articleHost+'/redirect)')
  assert.deepEqual((await read(ipv6Article.id)).preview,{
   title:'IPv6 fixture',description:'An IPv6 article',siteName:ipv6Host,
  })
  assert.deepEqual(network.dials.slice(-2).map(dial => dial.hostname),[publicIP,'['+publicIPv6+']'])

  const publicLink = 'https://'+articleHost+'/article?edition=1440'
  const edited = await post(publicLink)
  const editPath = '/api/messages/'+edited.id
  const lookupCache = () => db.prepare('SELECT version FROM nook_link_preview_cache WHERE message=?').bind(edited.id).first()
  assert.equal((await read(edited.id)).preview.title,title)
  assert.equal((await lookupCache()).version,edited.version)
  const changed = await call(editPath,'PATCH',{version:edited.version,body:'Link removed'},author.cookie)
  assert.equal(await lookupCache(),null,'editing removes stale metadata in the same write')
  assert.deepEqual(await read(edited.id),{version:changed.version,preview:null})
  const replaced = await call(editPath,'PATCH',{version:changed.version,body:publicLink},author.cookie)
  assert.equal((await read(edited.id)).preview.title,title)
  assert.equal((await lookupCache()).version,replaced.version)
  await call(editPath,'PATCH',{version:replaced.version,delete:true},author.cookie)
  assert.equal(await lookupCache(),null,'erasure removes the cached metadata')
  await read(edited.id,reader.cookie,404)

  const setup = await fetch(origin+'/setup',{method:'POST',redirect:'manual',
   headers:{cookie:ownerCookie,origin,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  assert.equal(setup.status,303)
  const destination = evidenceDirectory('link-previews')
  await browserWidths(async (width,open) => {
   const errors = []
   const {page,close} = await open({cookie:author.cookie,origin},{errors})
   const fresh = await open({cookie:secondSession.cookie,origin})
   const view = origin+'/app?conversation='+room.id
   const link = 'https://'+articleHost+'/article?edition='+width+'#section'
   try {
    await page.goto(view)
    const composer = page.getByRole('textbox',{name:'Message '+room.name,exact:true})
    await composer.fill(link)
    const sent = page.waitForResponse(response => response.request().method() === 'POST' &&
     new URL(response.url()).pathname === messages)
    await page.getByRole('button',{name:'Send',exact:true}).click()
    const {message} = await (await sent).json()
    const row = current => current.locator('[data-message="'+message.id+'"]')
    const card = row(page).getByRole('group',{name:'Link preview',exact:true})
    await expect(card.getByText(title,{exact:true})).toBeVisible()
    await expect(card.getByText(description,{exact:true})).toBeVisible()
    await expect(card.getByText(siteName,{exact:true})).toBeVisible()
    await expect(card.locator('img, iframe, b, script')).toHaveCount(0)
    assert.deepEqual((await read(message.id)).preview,{title,description,siteName})
    await dismiss(message.id,message.version,reader.cookie,403)
    await dismiss(message.id,message.version+1,author.cookie,409)
    await checkScreen(page,destination,'article-'+width,errors)

    await composer.fill('/collapse')
    await composer.press('Enter')
    await expect(card).toHaveCount(0)
    const previewRequests = []
    const trackPreview = request => {
     if (new URL(request.url()).pathname === path(message.id)) previewRequests.push(request.method())
    }
    page.on('request',trackPreview)
    await page.reload()
    await expect(row(page).getByRole('link',{name:link,exact:true})).toBeVisible()
    await expect(card).toHaveCount(0)
    await composer.fill('/expand')
    await composer.press('Enter')
    await expect(card.getByText(title,{exact:true})).toBeVisible()
    assert.deepEqual(previewRequests,['GET'],'the stored collapse preference prevents a preview request on reload')
    page.off('request',trackPreview)

    await fresh.page.goto(view)
    const secondCard = row(fresh.page).getByRole('group',{name:'Link preview',exact:true})
    await expect(secondCard.getByText(title,{exact:true})).toBeVisible()

    const count = network.dials.length
    await card.getByRole('button',{name:'Dismiss link preview',exact:true}).click()
    await expect(card).toHaveCount(0)
    await expect(secondCard).toHaveCount(0)
    await page.reload()
    await expect(row(page).getByRole('link',{name:link,exact:true})).toBeVisible()
    await expect(card).toHaveCount(0)
    await fresh.page.reload()
    await expect(row(fresh.page).getByRole('link',{name:link,exact:true})).toBeVisible()
    await expect(secondCard).toHaveCount(0)
    assert.equal((await read(message.id,secondSession.cookie)).preview,null)
    assert.equal((await read(message.id)).preview,null,'dismissal applies to every viewer')
    assert.equal(network.dials.length,count,'a dismissed card makes no new connection')
   } finally {
    await fresh.close()
    await close()
   }
  },destination)
  assert.deepEqual(network.errors,[])
 } finally {
  await app.close()
 }
})
