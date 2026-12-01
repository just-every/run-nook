import {connect} from 'cloudflare:sockets'
import {hostname} from './dns.server'

const headerLimit = 16 * 1024
const htmlLimit = 1024 * 1024
const wireLimit = htmlLimit + 128 * 1024
const decoder = new TextDecoder()

class HttpReader {
 private chunk: Uint8Array = new Uint8Array(0)
 private bytes = 0

 constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

 private async ready() {
  while (!this.chunk.length) {
   const next = await this.reader.read()
   if (next.done) return false
   this.bytes += next.value.length
   if (this.bytes > wireLimit) throw Error('Preview response exceeded the wire limit')
   this.chunk = next.value
  }
  return true
 }

 async line(limit: number) {
  // HTTP framing is ASCII. Decode after assembling the line so delimiters may
  // straddle TCP segments, and keep even a hostile unterminated line bounded.
  const line = new Uint8Array(limit)
  let length = 0
  while (await this.ready()) {
   const lf = this.chunk.indexOf(10)
   const size = lf < 0 ? this.chunk.length : lf + 1
   if (length + size > limit) break
   line.set(this.chunk.subarray(0, size), length)
   this.chunk = this.chunk.subarray(size)
   length += size
   if (lf >= 0 && line[length - 2] === 13) return decoder.decode(line.subarray(0, length - 2))
   if (lf >= 0) break
  }
  throw Error('Invalid preview response line')
 }

 async copyTo(output: Uint8Array, offset: number, size: number) {
  let copied = 0
  while (copied < size && await this.ready()) {
   const count = Math.min(this.chunk.length, size - copied)
   output.set(this.chunk.subarray(0, count), offset + copied)
   this.chunk = this.chunk.subarray(count)
   copied += count
  }
  return copied
 }
}

const redirects = new Set([301,302,303,307,308])
type Page = {location: string} | {html: string} | null

async function responsePage(reader: HttpReader): Promise<Page> {
 const status = Number(/^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(await reader.line(1024))?.[1])
 let remaining = headerLimit
 const headers = new Headers()
 while (true) {
  const line = await reader.line(remaining)
  remaining -= line.length + 2
  if (!line) break
  const separator = line.indexOf(':')
  if (separator < 1) return null
  headers.append(line.slice(0, separator), line.slice(separator + 1))
 }
 if (redirects.has(status)) {
  const location = headers.get('location')
  return location ? {location} : null
 }
 if (status !== 200 || !/^text\/html(?:\s*;|$)/i.test(headers.get('content-type') ?? '')) return null
 const encoding = headers.get('content-encoding')?.toLowerCase()
 if (encoding && encoding !== 'identity') return null
 const transfer = headers.get('transfer-encoding')?.toLowerCase()
 const contentLength = headers.get('content-length')
 if (transfer && (transfer !== 'chunked' || contentLength !== null)) return null
 if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > htmlLimit)) return null

 const output = new Uint8Array(htmlLimit + 1)
 if (!transfer) {
  const expected = contentLength === null ? output.length : Number(contentLength)
  const length = await reader.copyTo(output, 0, expected)
  return length > htmlLimit || (contentLength !== null && expected !== length)
   ? null : {html: decoder.decode(output.subarray(0, length))}
 }

 let length = 0
 while (true) {
  const line = await reader.line(1024)
  const size = parseInt(/^([\da-f]+)(?:;.*)?$/i.exec(line)?.[1] ?? '', 16)
  if (!Number.isSafeInteger(size) || size > htmlLimit - length) return null
  if (!size) {
   // Trailers carry no preview data. Still require a terminated chunked message.
   let budget = headerLimit
   while (true) {
    const trailer = await reader.line(budget)
    if (!trailer) return {html: decoder.decode(output.subarray(0, length))}
    budget -= trailer.length + 2
   }
  }
  if (await reader.copyTo(output, length, size) !== size || await reader.line(2) !== '') return null
  length += size
 }
}

export async function pinnedPage(url: URL, address: string, signal: AbortSignal): Promise<Page> {
 const secure = url.protocol === 'https:'
 signal.throwIfAborted()
 // Dial a numeric address only. HTTPS uses the original host for SNI and
 // certificate verification over that same socket, before any HTTP is sent.
 const endpoint = address.includes(':') ? '[' + address + ']' : address
 let socket = connect({hostname: endpoint, port: secure ? 443 : 80}, {
  secureTransport: secure ? 'starttls' : 'off', allowHalfOpen:false,
 })
 const close = () => { void socket.close().catch(() => {}) }
 signal.addEventListener('abort', close, {once:true})
 try {
  void socket.closed.catch(() => {})
  await socket.opened
  signal.throwIfAborted()
  if (secure) {
   socket = socket.startTls({expectedServerHostname: hostname(url)})
   void socket.closed.catch(() => {})
   await socket.opened
   signal.throwIfAborted()
  }
  const request = [
   'GET ' + url.pathname + url.search + ' HTTP/1.1', 'Host: ' + url.host,
   'Accept: text/html', 'Accept-Encoding: identity', 'Connection: close', '', '',
  ].join('\r\n')
  const writer = socket.writable.getWriter()
  try {
   await writer.write(new TextEncoder().encode(request))
  } finally {
   writer.releaseLock()
  }
  const reader = socket.readable.getReader()
  try {
   return await responsePage(new HttpReader(reader))
  } finally {
   reader.releaseLock()
  }
 } finally {
  signal.removeEventListener('abort', close)
  close()
 }
}
