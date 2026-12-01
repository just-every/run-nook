import {messageAuthor} from './message-attribution'
import {directoryPage} from './directories'
import {forwardProjection} from '../../forwards/projection'
import {syncQuiet} from '../../notify/quiet'
import {attentionLevel} from '../../notify/explain'
import {countedMessage,threadBadgeChoice} from './thread-badge'
import {threadSeen} from './threads'
import {latestEditable} from './latest-edit'
import {personalReminderAttention} from '../../reminders/service'
import {broadcastSuppressed} from '../../broadcast/policy'
import {broadcastSummary} from '../../broadcast/recipients'
import {reminderAttention} from '../../team/saved-reminders.server'
import {canPost} from '../../team/posting-policy'
import {readConversationNotify,conversationNotifyExceptions} from '../../team/conversation-notify.server'
import {channelColumns} from '../../team/channel-policy'
import {allowedGrant,productAccess,visibleIdentity} from '../../team/access'
import {fail,text} from '../../family/team-chat/domain'
import {Context,conversationAccess} from './context'
import {datedRequest,proposalNotice,requestDay,requestFollowupChoices,requestFollowupPrefix,requestFollowupWake} from './request-followups'
import {messageReactions} from '../../team/reactions.server'
import {historyPage} from './history'
import {mixedWindow} from '../../imports/window'
import {mixedHistory,mixedSearch} from '../../imports/history'
import {threadPreferences,threads,threadWindowRead,threadReadCount} from './threads'
import {historicalMessage,importedSelect,publishedImport} from '../../imports/projection'
export const attachmentColumns='id,conversation,author,message,name,mime,size,sha256,expires,state,created,scan_status'
// Counts cover the whole authorized thread, independently of the current page.
// Native routing intent is projected separately so bodies and retry payloads
// never need to be sent to the client a second time.
async function messageMetadata(c:Context,conversation:string,items:any[]){
 if(!items.length)return items
 const ids=JSON.stringify([...new Set(items.map(m=>m.id))])
 const [rows,reactions]=await Promise.all([c.rows(`WITH requested AS (SELECT value AS id FROM json_each(?)),
 native AS (SELECT m.id,CASE WHEN m.deleted=0 AND json_valid(m.payload) THEN m.payload ELSE '{}' END AS routing FROM nook_message_history m JOIN requested p ON p.id=m.id WHERE m.conversation=?)
 SELECT p.id,CASE WHEN n.routing<>'{}' THEN ${broadcastSummary('p.id')} END AS broadcast_json,
 (SELECT COUNT(*) FROM nook_message_history reply WHERE reply.conversation=? AND reply.parent=p.id AND reply.deleted=0)+
 (SELECT COUNT(*) FROM nook_import_history reply JOIN nook_imports j ON j.id=reply.job WHERE reply.conversation=? AND reply.parent=p.id AND (reply.erased=0 OR reply.retained_body=1) AND j.state='complete' AND ${publishedImport}) AS replyCount,
 COALESCE(json_extract(n.routing,'$.adminOverride'),0) AS adminOverride,COALESCE(json_extract(n.routing,'$.urgent'),0) AS urgent,json_extract(n.routing,'$.urgentReason') AS urgentReason,
 (SELECT json_group_array(json_object('id',a.id,'name',a.name)) FROM (
  SELECT value AS user FROM json_each(n.routing,'$.mentions')
  UNION ALL
  SELECT routed.user FROM nook_attention routed
  WHERE json_type(n.routing,'$.groupMentions')='array' AND routed.id>p.id||'.' AND routed.id<p.id||'/'
   AND routed.message=p.id AND routed.reason='mention'
   AND routed.user NOT IN (SELECT value FROM json_each(n.routing,'$.mentions'))
 ) recipient JOIN nook_actor_history a ON a.id=recipient.user) AS notified
 FROM requested p LEFT JOIN native n ON n.id=p.id`,[ids,conversation,conversation,conversation],conversation),
  messageReactions(c,conversation,items.filter(m=>!m.immutable&&!m.deleted).map(m=>m.id)),
 ])
 const metadata=new Map(rows.map(row=>[row.id,{broadcast:row.broadcast_json?JSON.parse(row.broadcast_json):null,replyCount:row.replyCount,adminOverride:!!row.adminOverride,urgent:!!row.urgent,urgentReason:row.urgentReason,notified:JSON.parse(row.notified)}]))
 return forwardProjection(c,items.map(m=>({...m,...metadata.get(m.id),reactions:reactions[m.id]??[]})),conversation)
}
export async function message(c:Context,id:string){const m=await c.one(`SELECT m.*,EXISTS(SELECT 1 FROM nook_notification_apps app WHERE app.id=m.author) AS app,CASE WHEN m.retained_body=1 THEN 'Former member' WHEN m.deleted=0 THEN ${messageAuthor('m.id','a.name')} ELSE a.name END AS authorName FROM nook_message_history m JOIN nook_actor_history a ON a.id=m.author WHERE m.id=? AND (EXISTS(SELECT 1 FROM nook_members WHERE conversation=m.conversation AND user=?) OR EXISTS(SELECT 1 FROM nook_notification_apps app WHERE app.id=? AND app.conversation=m.conversation))`,[id,c.uid,c.uid]);if(!m){const source=await c.one(`${importedSelect} WHERE r.id=? AND EXISTS(SELECT 1 FROM nook_members WHERE conversation=r.conversation AND user=?)`,[id,c.uid]);if(!source)fail(404,'Message unavailable');await c.check(source.conversation);return historicalMessage(c,source)}await c.check(m.conversation);const {payload,body_lower,ordinal,author_ordinal,...publicMessage}=m;return (await forwardProjection(c,[{...publicMessage,...(m.retained_body?{immutable:true,retainedSource:'native'}:{}),attachments:await c.rows(`SELECT ${attachmentColumns} FROM nook_attachment_history WHERE message=? ORDER BY position LIMIT 5`,[id],m.conversation)}],m.conversation))[0]}
export const outcomeSelect=`SELECT o.*,COALESCE((SELECT agent_name||' for '||sponsor_name FROM nook_agent_activity e WHERE e.resource=o.id AND e.version=o.version ORDER BY at DESC LIMIT 1),a.name) AS authorName,CASE WHEN EXISTS(SELECT 1 FROM nook_erased_assignees e WHERE e.outcome=o.id) THEN 'Erased member' ELSE b.name END AS assigneeName,CASE WHEN o.source IS NULL THEN CASE WHEN o.source_version IS NULL THEN 'none' ELSE 'deleted' END WHEN m.version=o.source_version THEN 'current' ELSE 'changed' END AS sourceState,
 n.id AS evidenceNote,n.title AS evidenceTitle
 FROM nook_outcome_history o LEFT JOIN nook_actor_history a ON a.id=o.author LEFT JOIN nook_actor_history b ON b.id=o.assignee LEFT JOIN nook_messages m ON m.id=o.source
 LEFT JOIN nook_decision_evidence e ON e.outcome=o.id LEFT JOIN nook_notes n ON n.id=e.note AND n.conversation=o.conversation AND n.deleted=0`
export async function outcome(c:Context,id:string){const o=await c.one(`${outcomeSelect} WHERE o.id=? AND EXISTS(SELECT 1 FROM nook_members WHERE conversation=o.conversation AND user=?)`,[id,c.uid]);if(!o)fail(404,'Outcome unavailable');await c.check(o.conversation);return o}
export async function read(c:Context,action:string,id='',input:Record<string,any>={}){
 if(action==='latestEditable')return latestEditable(c,id,input.thread,async mid=>{const m=await message(c,mid);return (await messageMetadata(c,m.conversation,[m]))[0]})
 if(action==='message'){const m=await message(c,id);return (await messageMetadata(c,m.conversation,[m]))[0]}
 if(action==='me'){const profile=await c.one("SELECT zone,zone_chosen,status_emoji,status_text,status_expires,presence_enabled,typing_enabled FROM nook_profiles WHERE user=?",[c.uid]);const status=profile&&(!profile.status_expires||profile.status_expires>Date.now())&&(profile.status_text||profile.status_emoji)?{emoji:profile.status_emoji,text:profile.status_text,expiresAt:profile.status_expires}:null;const access=await c.one('SELECT mode FROM nook_access WHERE user=? AND active=1',[c.uid]);return {id:c.uid,name:c.session.operator.displayName,role:c.session.operator.role,mode:access?.mode,zone:profile?.zone??'UTC',zoneChosen:profile?.zone_chosen===1,presenceEnabled:profile?.presence_enabled!==0,typingEnabled:profile?.typing_enabled!==0,status}}
 if(action==='users')return (await directoryPage(c,'users',id,input)).items
 if(action==='settings')return {dndUntil:(await c.one('SELECT dnd_until FROM nook_settings WHERE user=?',[c.uid]))?.dnd_until??null}
 if(action==='conversations')return c.rows(`SELECT c.id,c.name,c.kind,c.owner,c.seq,(SELECT section FROM nook_personal_conversations p WHERE p.user=m.user AND p.conversation=c.id) AS section,(SELECT position FROM nook_personal_conversations p WHERE p.user=m.user AND p.conversation=c.id) AS position,${channelColumns()},${canPost('c.id','m.user','NULL')} AS canPost,${canPost('c.id','m.user',"'thread'")} AS canReply,COALESCE(r.seq,0) AS readSeq,CASE WHEN ${threadBadgeChoice('m.user')}='mentions' THEN (SELECT COUNT(*) FROM nook_message_history counted WHERE counted.conversation=c.id AND counted.sequence>COALESCE(r.seq,0) AND counted.author<>m.user AND counted.deleted=0 AND ${countedMessage('m.user','counted')} AND NOT (${threadSeen('m.user','counted')})) ELSE c.message_count-COALESCE(r.total,0)-COALESCE(a.total,0)+COALESCE(r.own,0)-(${threadReadCount('m.user','c.id','COALESCE(r.seq,0)')}) END AS unread FROM nook_members m JOIN nook_conversations c ON c.id=m.conversation LEFT JOIN nook_reads r ON r.conversation=c.id AND r.user=m.user LEFT JOIN nook_author_counts a ON a.conversation=c.id AND a.user=m.user WHERE m.user=? AND ${allowedGrant('m.user','m.conversation')} AND NOT EXISTS(SELECT 1 FROM nook_import_channels ch JOIN nook_imports j ON j.id=ch.job WHERE ch.conversation=c.id AND (j.state<>'complete' OR NOT (${publishedImport}))) ORDER BY c.id`,[c.uid]).then(rows=>rows.map(row=>({...row,archived:!!row.archived})))
 if(action==='historyWindow'){
  const window=await mixedWindow(c,id,input),messages=await messageMetadata(c,id,[...window.items,...(window.root?[window.root]:[])])
  return {...window,...await threadWindowRead(c,id,window),items:messages.slice(0,window.items.length),root:window.root?messages.at(-1):null}
 }
 if(action==='conversationNotify')return readConversationNotify(c,id)
 if(action==='conversationNotifyExceptions')return conversationNotifyExceptions(c)
 if(action==='threads')return threads(c,input,async id=>{const m=await message(c,id);return (await messageMetadata(c,m.conversation,[m]))[0]})
 if(action==='search')return mixedSearch(c,input)
 if(action==='attention')return attention(c,input)
 if(action==='members')return (await directoryPage(c,'members',id,input)).items
 if(action==='roster')return c.rows(`SELECT a.id,a.name,EXISTS(SELECT 1 FROM nook_members m WHERE m.conversation=? AND m.user=r.user AND ${allowedGrant('m.user','m.conversation')}) AS active FROM nook_dm_roster r JOIN nook_actor_history a ON a.id=r.user WHERE r.conversation=COALESCE((SELECT source FROM nook_group_conversions WHERE destination=?),?) ORDER BY a.id LIMIT 50`,[id,id,id],id)
 if(action==='preferences'){const [p,threadFollows]=await Promise.all([c.one('SELECT muted,followed FROM nook_preferences WHERE user=? AND conversation=?',[c.uid,id],id),threadPreferences(c,id)]);return {muted:!!p?.muted,followed:!!p?.followed,threads:threadFollows.map(f=>f.message),threadFollows}}
 if(action==='replay'){const frontier=(await c.one('SELECT seq FROM nook_conversations WHERE id=?',[id],id)).seq;const after=input.after??0;if(!Number.isSafeInteger(after)||after<0)fail(400,'Invalid cursor');if(after>frontier)fail(400,'Invalid cursor');const events=await c.rows('SELECT conversation,seq,kind,object FROM nook_events WHERE conversation=? AND seq>? ORDER BY seq LIMIT 100',[id,after],id);return {events,cursor:events.at(-1)?.seq??after,frontier,hasMore:(events.at(-1)?.seq??after)<frontier}}
 if(action==='messages'){await c.check(id);return messageMetadata(c,id,await mixedHistory(c,id,input,async input=>{const limit=input.limit??100,after=input.after??'';if(typeof after!=='string'||!Number.isSafeInteger(limit)||limit<1||limit>1000)fail(400,'Invalid history page');let seq=0;if(after){const row=await c.one('SELECT sequence FROM nook_message_history WHERE conversation=? AND (created||id)=?',[id,after],id);if(!row)fail(400,'History cursor unavailable');seq=row.sequence}return historyPage(c,id,'m.sequence>?',[seq],limit)}))}
 if(action==='outcomes')return c.rows(`${outcomeSelect} WHERE o.conversation=? AND o.id>? ORDER BY o.id LIMIT 1000`,[id,input.after??''],id)
 await c.check(id);return fail(404,'Not found')
}
export async function search(c:Context,input:Record<string,any>,source:'native'|'imported'='native'){return mixedSearch(c,input,source)}
function attentionCandidates(state:'open'|'snoozed',ordinary:string){
 const scope=`a.user=m.user AND a.conversation=m.conversation AND a.state='${state}' AND a.id>m.after`
 return `SELECT j.value AS id FROM eligible m JOIN json_each((
  SELECT json_group_array(id) FROM (
   SELECT id FROM (SELECT a.id FROM nook_attention a WHERE ${scope} AND ${ordinary} AND (a.reason<>'broadcast' OR NOT ${broadcastSuppressed('a.user','a.conversation')}) ORDER BY a.id LIMIT 100)
   UNION ALL
   SELECT id FROM (SELECT a.id FROM nook_decision_reviews a WHERE ${scope} ORDER BY a.id LIMIT 100)
  )
 )) j`
}
async function attention(c:Context,input:Record<string,any>){
 const now=Date.now(),after=input.after??''
 const [{today,zone}]=await Promise.all([requestDay(c,now),syncQuiet(c.db,now,c.uid)])
 // While the follow-up represents this request, keep the original proposal
 // notice from duplicating it or resurfacing after follow-up triage.
 const ordinary=`(a.reason<>'commitment-proposal' OR a.outcome NOT IN (SELECT outcome FROM due_requests))`
 const proposalSnooze=`(SELECT max(snooze_until) FROM nook_attention WHERE ${proposalNotice('o.id','o.assignee','o.conversation')} AND state='snoozed')`
 const [settings,rows,wake,reminders,personal,requestWakes]=await Promise.all([
 c.one('SELECT (SELECT dnd_until FROM nook_settings WHERE user=?) AS dnd_until,(SELECT quiet_until FROM nook_quiet_schedules WHERE user=?) AS schedule_until,(SELECT next_change FROM nook_quiet_schedules WHERE user=?) AS next_change,(SELECT ends FROM nook_vacations WHERE user=? AND starts<=? AND ends>?) AS vacation_until',[c.uid,c.uid,c.uid,c.uid,now,now]),
 // Each authorized conversation contributes at most 100 candidates per state.
 // Old/done/private history cannot make a page scan an unbounded inbox.
 c.rows(`WITH due_requests AS (
 SELECT '${requestFollowupPrefix}'||o.id||':'||o.version AS id,o.assignee AS user,o.conversation,NULL AS event_seq,NULL AS message,o.id AS outcome,
 CASE o.status WHEN 'proposed' THEN 'request-awaiting-agreement-overdue' ELSE 'commitment-overdue' END AS reason,
 CASE WHEN f.outcome IS NULL AND ${proposalSnooze} IS NULL THEN 'open'
      WHEN f.outcome IS NOT NULL AND f.snooze_until IS NULL THEN 'done' ELSE 'snoozed' END AS state,
 COALESCE(f.snooze_until,${proposalSnooze}) AS snooze_until,NULL AS created,o.version AS followupVersion
 FROM nook_outcomes o ${requestFollowupChoices} WHERE o.assignee=? AND ${datedRequest} AND o.deadline<? AND ${conversationAccess('o.conversation','o.assignee')}
 ), eligible AS MATERIALIZED (
  SELECT m.user,m.conversation,? AS after FROM nook_members m WHERE m.user=? AND ${allowedGrant('m.user','m.conversation')}
 ), candidates AS MATERIALIZED (
  ${attentionCandidates('open',ordinary)} UNION ALL ${attentionCandidates('snoozed',ordinary)}
 ) SELECT a.*,NULL AS followupVersion,${attentionLevel('a.user','a.conversation')} AS notificationLevel FROM nook_attention_items a
 WHERE a.id IN (SELECT id FROM candidates)
 UNION ALL SELECT r.*,NULL AS notificationLevel FROM due_requests r WHERE r.state<>'done' AND r.id>? ORDER BY id LIMIT 100`,[c.uid,today,after,c.uid,after]),
 c.one(`SELECT MIN(deadline) AS deadline FROM (SELECT (SELECT a.snooze_until FROM nook_attention_items a WHERE a.user=m.user AND a.conversation=m.conversation AND a.state='snoozed' AND a.snooze_until>? ORDER BY a.snooze_until LIMIT 1) AS deadline FROM nook_members m WHERE m.user=? AND ${allowedGrant('m.user','m.conversation')})`,[now,c.uid]),
 input.after?Promise.resolve({items:[],hasMore:false,deferredCount:0,nextWakeAt:null}):reminderAttention(c),
 input.after?Promise.resolve([]):personalReminderAttention(c),
 requestFollowupWake(c,now,today,zone),
 ])
 const vacationUntil=settings?.vacation_until??0,scheduleUntil=settings?.schedule_until??0,manualUntil=settings?.dnd_until??0,dndUntil=Math.max(scheduleUntil,manualUntil)||null;let deferredCount=0;const items=[];
 const visible=rows.filter(a=>!(a.state==='snoozed'&&a.snooze_until>now||(dndUntil??0)>now&&a.reason!=='urgent-request'))
 deferredCount=rows.length-visible.length
 const messages=new Map<string,any>(),outcomes=new Map<string,any>(),reviews=new Map<string,any>()
 await Promise.all([...new Set<string>(visible.map(a=>a.conversation))].map(async conversation=>{
  const scoped=visible.filter(a=>a.conversation===conversation)
  const reviewIds=scoped.filter(a=>a.reason==='decision-review').map(a=>a.id)
  const [messageRows,outcomeRows,reviewRows]=await Promise.all([
   c.rows(`SELECT m.id,m.body,m.deleted,m.parent,m.author,CASE WHEN m.retained_body=1 THEN 'Former member' WHEN m.deleted=0 THEN ${messageAuthor('m.id','o.name')} ELSE o.name END AS authorName,m.payload FROM nook_message_history m JOIN nook_actor_history o ON o.id=m.author WHERE m.id IN (SELECT value FROM json_each(?))`,[JSON.stringify(scoped.flatMap(a=>a.message?[a.message]:[]))],conversation),
   c.rows(`${outcomeSelect} WHERE o.id IN (SELECT value FROM json_each(?))`,[JSON.stringify(scoped.flatMap(a=>a.outcome?[a.outcome]:[]))],conversation),
   reviewIds.length?c.rows(`SELECT r.id,n.id AS note,n.thread,prev.version AS oldVersion,prev.title AS oldTitle,prev.created AS oldCreated,
    next.version AS newVersion,next.title AS newTitle,next.created AS newCreated
    FROM nook_decision_reviews r JOIN nook_notes n ON n.id=r.note AND n.conversation=r.conversation AND n.deleted=0
    JOIN nook_note_versions prev ON prev.note=n.id AND prev.version=r.note_version-1 AND prev.deleted=0
    JOIN nook_note_versions next ON next.note=n.id AND next.version=r.note_version AND next.deleted=0
    WHERE r.id IN (SELECT value FROM json_each(?)) AND r.conversation=? AND r.user=? AND r.state<>'done'`,[JSON.stringify(reviewIds),conversation,c.uid],conversation):[],
  ])
  for(const {payload,...m} of messageRows)messages.set(m.id,{...m,urgentReason:m.deleted?null:JSON.parse(payload).urgentReason??null})
  for(const o of outcomeRows)outcomes.set(o.id,o)
  for(const {id,...review} of reviewRows)reviews.set(id,review)
 }))
 for(const {followupVersion,...a} of visible){
  const review=reviews.get(a.id),outcome=outcomes.get(a.outcome)??null
  if(followupVersion!==null&&(outcome?.version!==followupVersion||outcome.assignee!==c.uid))continue
  if(a.reason==='decision-review'&&(!review||outcome?.evidenceNote!==review.note||outcome.status!=='recorded'))continue
  if(a.outcome&&!outcome)fail(404,'Outcome unavailable')
  items.push({...a,...(review?{decisionReview:review}:{}),explanation:a.reason!=='decision-review'&&a.notificationLevel==='nothing'?'Device and email alerts suppressed by your level':'',message:messages.get(a.message)??null,outcome})
 }

 const heldItems=rows.filter(a=>!visible.includes(a)).map(a=>({id:a.id,conversation:a.conversation,explanation:vacationUntil>now&&a.reason!=='urgent-request'?'Held until '+new Date(vacationUntil).toISOString()+' by your vacation':scheduleUntil>now&&a.reason!=='urgent-request'?'Held until '+new Date(scheduleUntil).toISOString()+' by your quiet schedule':a.state==='snoozed'&&a.snooze_until>now?'Held until '+new Date(a.snooze_until).toISOString()+' by your item snooze':'Held until '+new Date(manualUntil).toISOString()+' by your quiet snooze'}))
 const deadlines=[settings?.next_change,wake?.deadline,dndUntil,reminders.nextWakeAt,...requestWakes].filter((value):value is number=>typeof value==='number'&&value>now);
 return {items,heldItems,vacationUntil,scheduleUntil,manualUntil,personalReminders:(dndUntil??0)>now?[]:personal,reminders:{items:reminders.items,hasMore:reminders.hasMore},deferredCount:deferredCount+reminders.deferredCount+((dndUntil??0)>now?personal.length:0),dndUntil,observedAt:now,nextWakeAt:deadlines.length?Math.min(...deadlines):null,cursor:rows.at(-1)?.id??input.after??'',hasMore:rows.length===100,deferredCountScope:'this page'}
}
