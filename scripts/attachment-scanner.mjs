import {createHash, timingSafeEqual} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {createConnection} from 'node:net'
import {pathToFileURL} from 'node:url'

const maxBytes = 1024 ** 3
const maxReplyBytes = 1024
const maxDatabaseAge = 48 * 60 * 60 * 1000
const timeoutMs = 85_000

function command(socketPath, command, send = async () => {}) {
 const socket = createConnection(socketPath)
 const timer = setTimeout(() => socket.destroy(new Error('Scanner timeout')),timeoutMs)
 return (async () => {
  try {
   const reply = (async () => {
    let result = ''
    for await (const chunk of socket) {
     result += chunk.toString('ascii')
     if (result.length > maxReplyBytes) throw Error('Invalid scanner reply')
     if (result.endsWith('\0')) return result.slice(0,-1)
    }
    throw Error('Incomplete scanner reply')
   })()
   // Observe both promises immediately so a socket error can abort the request
   // even if the upload is still waiting for its next chunk.
   const [,result] = await Promise.all([(async () => {
    await write(socket,'z'+command+'\0')
    await send(socket)
   })(),reply])
   return result
  } finally {
   clearTimeout(timer)
   socket.destroy()
  }
 })()
}

async function write(socket,chunk) {
 if (!socket.write(chunk)) await once(socket,'drain')
}

async function scan(socketPath,request,size,sha256) {
 const version = await command(socketPath,'VERSION')
 const signatureDate = Date.parse((version.match(/^ClamAV [^/]+\/\d+\/(.+)$/)?.[1] ?? '')+' UTC')
 const age = Date.now() - signatureDate
 if (!Number.isFinite(age) || age < -300_000 || age > maxDatabaseAge) return 503

 let valid = false
 const reply = await command(socketPath,'INSTREAM',async socket => {
  let bytes = 0
  const hash = createHash('sha256')
  for await (const chunk of request) {
   bytes += chunk.length
   if (bytes > size) throw Error('Upload size changed')
   hash.update(chunk)
   const length = Buffer.alloc(4)
   length.writeUInt32BE(chunk.length)
   await write(socket,length)
   await write(socket,chunk)
  }
  valid = bytes === size && hash.digest('hex') === sha256
  if (!valid) throw Error('Upload integrity mismatch')
  await write(socket,Buffer.alloc(4))
 })

 if (!valid) return 503
 if (reply === 'stream: OK') return 204
 if (/^(?:stream: )?INSTREAM size limit exceeded[.!]? ERROR$/i.test(reply)) return 413
 if (/^stream: Heuristics\.Limits\.Exceeded(?:\.[^ ]+)? FOUND$/.test(reply)) return 415
 if (/^stream: \S+ FOUND$/.test(reply)) return 422
 return 503
}

export function attachmentScanner({socketPath,token}) {
 if (!socketPath?.startsWith('/') || typeof token !== 'string' || token.length < 32) {
  throw Error('Set CLAMD_SOCKET and NOOK_SCANNER_TOKEN in the service environment')
 }
 const expected = Buffer.from('Bearer '+token)
 let active = 0
 const server = createServer({requestTimeout:timeoutMs},async (request,response) => {
  const authorization = Buffer.from(request.headers.authorization ?? '')
  const size = Number(request.headers['x-nook-size'])
  const sha256 = request.headers['x-nook-sha256']
  let status = 503
  if (request.method !== 'POST' || request.url !== '/scan') status = 404
  else if (authorization.length !== expected.length || !timingSafeEqual(authorization,expected)) status = 401
  else if (!Number.isSafeInteger(size) || size < 1 || size > maxBytes || !/^[a-f0-9]{64}$/.test(sha256 ?? '')) status = 400
  else if (active < 4) {
   active++
   try { status = await scan(socketPath,request,size,sha256) }
   catch { status = 503 }
   finally { active-- }
  }
  const headers = {'Cache-Control':'no-store'}
  if (status === 204) headers['X-Nook-Scan-Result'] = 'clean'
  if (status === 422) headers['X-Nook-Scan-Result'] = 'quarantined'
  if (status === 413 || status === 415) headers['X-Nook-Scan-Result'] = 'failed'
  response.writeHead(status,headers)
  response.end()
 })
 return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const port = Number(process.env.NOOK_SCANNER_PORT ?? 3311)
 attachmentScanner({socketPath:process.env.CLAMD_SOCKET,token:process.env.NOOK_SCANNER_TOKEN})
  .listen(port,'127.0.0.1',()=>console.log('Nook attachment scanner listening on port '+port))
}
