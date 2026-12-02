import type {FirstRunContent} from '@runeditrun/rer/modules/first-run'
import brandingSource from '../branding.json'
import firstRun from '../first-run.json'
import {welcomeMessage} from '../family/team-chat/first-run'
import {messageAttentionInput} from '../family/team-chat/attention'
import {allowedGrant,fullMember} from '../team/access'
import type {Context} from './storage/context'

const branding: {name:string;contact?:{email?:string;website?:string}}=brandingSource
export const companyBrand=branding
export const companyContent=(firstRun as {content?:FirstRunContent}).content
const setupReceipt='workspace:first-content'

export async function applyCompanySetup({DB:db}: {DB:D1Database},content:FirstRunContent) {
 const channel=crypto.randomUUID(),message=crypto.randomUUID(),at=Date.now()
 const created=new Date(at).toISOString(),body=welcomeMessage(branding.name,content),lower=body.toLowerCase()
 const statement=(sql:string,...values:(string|number)[])=>db.prepare(sql).bind(...values)
 // The new channel ID makes the rest of the transaction conditional on this
 // invocation inserting it. The first-run row also records completion for /setup.
 const fromNewChannel='FROM nook_conversations WHERE id=?'
 await db.batch([
  statement(`INSERT INTO nook_conversations(id,name,kind,owner,seq,message_count)
   SELECT ?,'welcome','channel',o.id,1,1 FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
   WHERE b.singleton=1 AND o.role='owner' AND o.status='active' AND ${fullMember('o.id')}
   AND EXISTS(SELECT 1 FROM nook_storage WHERE id=1 AND authority='normalized')
   AND NOT EXISTS(SELECT 1 FROM oa_first_run)
   AND NOT EXISTS(SELECT 1 FROM nook_conversations)
   AND NOT EXISTS(SELECT 1 FROM nook_default_policy)
   AND NOT EXISTS(SELECT 1 FROM nook_audit WHERE id=?)`,channel,setupReceipt),
  statement(`INSERT INTO nook_members SELECT id,owner ${fromNewChannel}`,channel),
  statement(`INSERT INTO nook_author_counts SELECT id,owner,1 ${fromNewChannel}`,channel),
  statement(`INSERT INTO nook_messages
   SELECT ?,id,owner,?,?,NULL,1,0,?,'welcome-setup',?,1,1,1 ${fromNewChannel}`,
   message,body,lower,created,JSON.stringify({body,parent:null,attachments:[],...messageAttentionInput({})}),channel),
  statement(`INSERT INTO nook_revisions SELECT ?,1,?,? ${fromNewChannel}`,message,body,created,channel),
  statement(`INSERT INTO nook_events SELECT id,1,'message',?,owner ${fromNewChannel}`,message,channel),
  statement(`INSERT INTO nook_search(message,conversation,source,scope,body_lower)
   SELECT ?,id,'native','|'||id||'|',? ${fromNewChannel}`,message,lower,channel),
  statement(`INSERT INTO nook_default_policy SELECT 1,1 ${fromNewChannel}`,channel),
  statement(`INSERT INTO nook_default_channels SELECT id,0 ${fromNewChannel}`,channel),
  statement(`INSERT INTO nook_default_actions SELECT ?,1,id,1,0,NULL,? ${fromNewChannel}`,'default:'+channel,created,channel),
  statement(`INSERT INTO nook_audit(id,actor,service,at,kind,scope,version,reason,outcome,count)
   SELECT ?,NULL,'installer',?,'workspace.first-content',id,1,'Created the welcome channel and its first message','confirmed',2 ${fromNewChannel}`,
   setupReceipt,at,channel),
  statement(`INSERT INTO oa_first_run SELECT 1,owner,? ${fromNewChannel}`,at,channel),
 ])
}

export async function welcomeChannel(c:Context) {
 return c.one<{id:string}>(`SELECT ch.id FROM nook_audit a
  JOIN nook_conversations ch ON ch.id=a.scope
  JOIN nook_default_channels d ON d.conversation=ch.id
  JOIN nook_members m ON m.conversation=ch.id
  LEFT JOIN nook_reads r ON r.conversation=ch.id AND r.user=m.user
  WHERE a.id=? AND m.user=? AND ${allowedGrant('m.user','m.conversation')}
  AND NOT EXISTS(SELECT 1 FROM nook_channel_settings s WHERE s.conversation=ch.id AND s.archived=1)
  AND ((COALESCE(r.seq,0)<1 AND ${fullMember('m.user')})
   OR NOT EXISTS(SELECT 1 FROM nook_members others WHERE others.user=m.user AND others.conversation<>ch.id
    AND ${allowedGrant('others.user','others.conversation')}))`,[setupReceipt,c.uid])
}
