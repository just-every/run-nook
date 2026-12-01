import {fail} from '../family/team-chat/domain'
import {firstPreviewUrl, type LinkPreview} from '../family/team-chat/link-previews'
import type {Context} from '../platform/storage/context'
import {loadMetadata} from './metadata.server'

type Target = {
 author: string
 version: number
 body: string
 dismissed: number
 eligible: number
 expires: number | null
 metadata: string | null
}

const liveMessage = 'EXISTS(SELECT 1 FROM nook_messages WHERE id=? AND conversation=? AND version=? AND deleted=0)'
const dismissed = 'EXISTS(SELECT 1 FROM nook_link_preview_dismissals WHERE message=?)'

function target(c: Context, conversation: string, message: string) {
 // Signed app interactivity can post as the installer. Its server-assigned
 // intent still identifies the app-originated message after backup and restore.
 return c.one<Target>(`SELECT m.author,m.version,m.body,(d.message IS NOT NULL) AS dismissed,
    (m.intent NOT GLOB 'public-app:*'
     AND NOT EXISTS(SELECT 1 FROM nook_notification_apps WHERE id=m.author)
     AND NOT EXISTS(SELECT 1 FROM nook_agent_activity WHERE resource=m.id AND version=1)
     AND NOT EXISTS(SELECT 1 FROM nook_integration_audit WHERE message=m.id AND action='post')) AS eligible,
    p.expires,p.metadata
  FROM nook_messages m
  LEFT JOIN nook_link_preview_dismissals d ON d.message=m.id
  LEFT JOIN nook_link_preview_cache p ON p.message=m.id AND p.version=m.version
  WHERE m.id=? AND m.conversation=? AND m.deleted=0`, [message,conversation],conversation)
}

export async function readLinkPreview(c: Context, conversation: string, message: string) {
 const current = await target(c,conversation,message) ?? fail(404,'Message unavailable')
 const {version} = current
 if (!current.eligible || current.dismissed) return {version,preview:null}
 const cached = (row: Target): LinkPreview | null => row.metadata ? JSON.parse(row.metadata) : null
 if ((current.expires ?? 0) > Date.now()) return {version,preview:cached(current)}
 const url = firstPreviewUrl(current.body)
 if (!url) return {version,preview:null}

 const preview = await loadMetadata(url)
 const now = Date.now()
 const expires = now + (preview ? 24 * 60 : 5) * 60_000
 // A late response cannot populate an edited, erased or dismissed card.
 await c.batch([
  c.sql('DELETE FROM nook_link_preview_cache WHERE message IN (SELECT message FROM nook_link_preview_cache WHERE expires<=? ORDER BY expires LIMIT 32)',now),
  c.sql(`INSERT INTO nook_link_preview_cache(message,version,expires,metadata)
   SELECT ?,?,?,? WHERE ${liveMessage} AND NOT ${dismissed}
   ON CONFLICT(message) DO UPDATE SET version=excluded.version,expires=excluded.expires,metadata=excluded.metadata
   WHERE nook_link_preview_cache.version<>excluded.version OR nook_link_preview_cache.expires<=?`,
   message,version,expires,preview ? JSON.stringify(preview) : null,message,conversation,version,message,now),
 ],conversation)
 const latest = await target(c,conversation,message) ?? fail(404,'Message unavailable')
 return {version:latest.version,preview:latest.version === version && !latest.dismissed ? cached(latest) : null}
}

export async function dismissLinkPreview(c: Context, conversation: string, message: string, input: Record<string,unknown>) {
 if (Object.keys(input).length !== 1 || !Number.isSafeInteger(input.version)) fail(400,'Provide the message version')
 const current = await target(c,conversation,message) ?? fail(404,'Message unavailable')
 if (current.author !== c.uid) fail(403,'Only the message author can dismiss its link preview')
 if (current.version !== input.version) fail(409,'Message changed; reload')
 if (current.dismissed) return {ok:true}
 if (!current.eligible || !firstPreviewUrl(current.body)) fail(404,'Link preview unavailable')
 await c.batch([
  c.sql(`UPDATE nook_conversations SET seq=seq+1 WHERE id=? AND NOT ${dismissed}`,conversation,message),
  c.sql(`INSERT INTO nook_events SELECT id,seq,'edit',?,? FROM nook_conversations WHERE id=? AND NOT ${dismissed}`,message,c.uid,conversation,message),
  c.sql('INSERT OR IGNORE INTO nook_link_preview_dismissals(message) VALUES(?)',message),
  c.sql('DELETE FROM nook_link_preview_cache WHERE message=?',message),
 ],conversation,liveMessage,[message,conversation,current.version])
 await c.hint()
 return {ok:true}
}
