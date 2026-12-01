import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {attachmentScanner} from '../scripts/attachment-scanner.mjs'

// The EICAR test string is inert and is recognized by ClamAV.
export const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')
const endpoint = 'https://nook-scanner.example.test/scan'
const eicarHash = createHash('sha256').update(eicar).digest('hex')

// Isolate the scanner network edge for Node-bundled product tests that already
// run against their own D1 and R2 fixtures. The runtime journey uses the bridge.
export function cleanScanner(mock) {
 const bindings = {NOOK_SCANNER_URL:endpoint,NOOK_SCANNER_TOKEN:randomUUID()}
 const networkFetch = globalThis.fetch
 const scannerFetch = mock.method(globalThis,'fetch',async (url,options)=>{
  if (String(url)!==endpoint) return networkFetch(url,options)
  assert.ok(options.headers.Authorization==='Bearer '+bindings.NOOK_SCANNER_TOKEN)
  await options.body.cancel()
  return new Response(null,{status:204,headers:{'X-Nook-Scan-Result':'clean'}})
 })
 return {bindings,close:()=>scannerFetch.mock.restore()}
}

// With no system clamd, the fixture substitutes only the daemon's Unix socket.
// It exercises the production HTTP bridge, framing, size and SHA-256 checks.
function fixtureDaemon() {
 return createServer(async socket => {
  try {
   let buffer = Buffer.alloc(0), command = '', length
   const hash = createHash('sha256')
   for await (const chunk of socket) {
    buffer = Buffer.concat([buffer,chunk])
    if (!command) {
     const end = buffer.indexOf(0)
     if (end < 0) continue
     command = buffer.subarray(0,end).toString()
     if (command === 'zVERSION') {
      socket.end('ClamAV test/1/'+new Date().toUTCString().replace(/ GMT$/,'')+'\0')
      return
     }
     assert.equal(command,'zINSTREAM')
     buffer = buffer.subarray(end+1)
    }
    while (length === undefined ? buffer.length >= 4 : buffer.length >= length) {
     if (length === undefined) {
      length = buffer.readUInt32BE()
      buffer = buffer.subarray(4)
      if (length === 0) {
       socket.end((hash.digest('hex') === eicarHash ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK')+'\0')
       return
      }
     } else {
      hash.update(buffer.subarray(0,length))
      buffer = buffer.subarray(length)
      length = undefined
     }
    }
   }
  } catch { socket.destroy() }
 })
}

export async function scannerEdge() {
 const token = randomUUID()+randomUUID()
 const directory = await mkdtemp(join(tmpdir(),'nook-scan-'))
 let socketPath = process.env.NOOK_TEST_CLAMD_SOCKET, daemon
 if (!socketPath) {
  socketPath = join(directory,'clamd.sock')
  daemon = fixtureDaemon().listen(socketPath)
  await once(daemon,'listening')
 }
 const server = attachmentScanner({socketPath,token}).listen(0,'127.0.0.1')
 await once(server,'listening')
 const local = 'http://127.0.0.1:'+server.address().port+'/scan'
 let available = true, override
 return {
  endpoint,
  bindings:{NOOK_SCANNER_URL:endpoint,NOOK_SCANNER_TOKEN:token},
  setAvailable(value){available=value},
  setResponse(value){override=value},
  async fetch(request) {
   if (override) {
    await request.body?.cancel()
    return override()
   }
   if (!available) {
    await request.body?.cancel()
    return new Response(null,{status:503})
   }
   const headers = new Headers(request.headers)
   headers.delete('host')
   headers.delete('connection')
   return fetch(local,{method:'POST',headers,body:request.body,duplex:'half'})
  },
  async close() {
   server.closeAllConnections()
   await new Promise(resolve=>server.close(resolve))
   if (daemon) await new Promise(resolve=>daemon.close(resolve))
   await rm(directory,{recursive:true,force:true})
  },
 }
}
