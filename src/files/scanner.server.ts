import type {Context, StorageBindings} from '../platform/storage/context'
import type {ScanStatus} from './scan-status'

export type ScannerBindings = {NOOK_SCANNER_URL?: string; NOOK_SCANNER_TOKEN?: string}
type Scanner = {url: URL; token: string}
type ScanRow = {id: string; object_key: string; size: number; sha256: string; scan_after: number}

const scanTimeout = 90_000
const uploadScanTimeout = 2_500
const uploadScanLease = 5_000
const retryDelay = 120_000
const pending = "scan_status='scanning' AND state IN ('staged','attached') AND (state='attached' OR expires>?)"
const scanResults = new Map<number, ScanStatus>([[204, 'clean'], [422, 'quarantined'], [413, 'failed'], [415, 'failed']])

function scanner(env: ScannerBindings & {AUTH_LOCAL?: string}): Scanner | null {
 if (!env.NOOK_SCANNER_URL || !env.NOOK_SCANNER_TOKEN) return null
 try {
  const url = new URL(env.NOOK_SCANNER_URL)
  const local = env.AUTH_LOCAL === 'true' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.hash || url.search) return null
  return {url, token: env.NOOK_SCANNER_TOKEN}
 } catch {
  return null
 }
}

async function verdict(env: StorageBindings, config: Scanner, row: ScanRow, timeout: number): Promise<ScanStatus> {
 try {
  const object = await env.FILES.get(row.object_key)
  if (!object) return 'scanning'
  if (object.size !== row.size || object.customMetadata?.sha256 !== row.sha256) {
   await object.body.cancel()
   return 'failed'
  }
  // Send only the verified private object, without names or workspace metadata.
  // A redirect, timeout, authentication failure or unknown response cannot release it.
  const response = await fetch(config.url, {
   method: 'POST',
   redirect: 'manual',
   signal: AbortSignal.timeout(timeout),
   headers: {
    Authorization: 'Bearer ' + config.token,
    'Content-Type': 'application/octet-stream',
    'X-Nook-Size': String(row.size),
    'X-Nook-SHA256': row.sha256,
   },
   body: object.body,
  })
  await response.body?.cancel()
  const result = scanResults.get(response.status)
  if (result && response.headers.get('X-Nook-Scan-Result') === result) return result
 } catch {
  // The private file remains pending for an outage or uncertain outcome.
 }
 return 'scanning'
}

async function wakeScans(env: StorageBindings) {
 const hub = env.CHAT_HUB.get(env.CHAT_HUB.idFromName('workspace'))
 await hub.fetch('https://hub/reminders',{method:'POST'}).catch(()=>undefined)
}

async function scan(env: StorageBindings, config: Scanner, id: string, duringUpload = false) {
 const now = Date.now()
 // Lease the immutable object before outbound work. A crashed request can be
 // retried once the lease expires, and its late verdict cannot overwrite a retry.
 const lease = duringUpload ? uploadScanLease : retryDelay
 const row = await env.DB.prepare(`UPDATE nook_attachments SET scan_after=? WHERE id=? AND ${pending}
  AND scan_after<=? RETURNING id,object_key,size,sha256,scan_after`).bind(now + lease,id,now,now).first<ScanRow>()
 if (duringUpload) await wakeScans(env)
 if (!row) return
 const status = await verdict(env,config,row,duringUpload ? uploadScanTimeout : scanTimeout)
 if (status === 'scanning') return
 const result = await env.DB.prepare(`UPDATE nook_attachments SET scan_status=?,scan_after=0
  WHERE id=? AND object_key=? AND sha256=? AND scan_after=? AND ${pending}`)
  .bind(status,id,row.object_key,row.sha256,row.scan_after,Date.now()).run()
 return result.meta.changes > 0
}

export async function scanUpload(c: Context, id: string) {
 const config = scanner(c.env)
 if (!config) return wakeScans(c.env)
 // Give a fast verdict time to arrive. Longer scans run from the durable queue
 // so the completed upload can be posted with pending metadata.
 try { await scan(c.env,config,id,true) } catch { console.error('Attachment scan could not be recorded') }
 await c.hint()
}

export async function drainAttachmentScans(env: StorageBindings, wake: (delay: number) => Promise<void>) {
 const config = scanner(env)
 const now = Date.now()
 let changed = false
 if (config) {
  const due = await env.DB.prepare(`SELECT id FROM nook_attachments WHERE ${pending} AND scan_after<=?
   ORDER BY scan_after,id LIMIT 2`).bind(now,now).all<{id:string}>()
  if (due.results.length) {
   // Persist a wakeup before outbound work so worker interruption cannot
   // strand leased rows, even when everyone has closed the workspace.
   await wake(retryDelay)
   changed = (await Promise.all(due.results.map(({id})=>scan(env,config,id)))).some(Boolean)
  }
 }
 const next = await env.DB.prepare(`SELECT MIN(scan_after) AS at FROM nook_attachments WHERE ${pending}`)
  .bind(Date.now()).first<{at:number|null}>()
 if (next?.at != null) await wake(config ? Math.max(next.at-Date.now(),1000) : retryDelay)
 return changed
}
