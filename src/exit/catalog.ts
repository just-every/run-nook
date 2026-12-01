import {messageAuthor} from '../platform/storage/message-attribution'
import {channelCategoryColumn} from '../team/channel-category'
import {clipExportDatasets} from '../clips/export'
import {forwardExport} from '../forwards/export'
import {importAttestationExport} from '../imports/attestation-export'
import {cutoverInvitationExport} from '../imports/cutover-export'
import {noteExportDatasets} from '../notes/export'
import {pollExportDatasets,pollVoteExportDataset} from '../team/polls-export'
import {bookmarkExportDatasets} from '../team/bookmarks-export'
import {publicMattermostRecord} from '../imports/mattermost-public'
import {publishedImport} from '../imports/projection'
import {messageAuthorLabel,actorLabel} from '../imports/slack-records.mjs'
import type {ExportRecord} from './types'

type Dataset={name:string;sql:string;project?:(row:Record<string,any>)=>Record<string,any>}
const scoped=(alias:string)=>`${alias}.conversation IN (SELECT conversation FROM scope)`
const source=`JOIN nook_imports j ON j.id=r.job AND j.state='complete' AND ${publishedImport}`
// Keys are injective JSON tuples. Their lexical order is a paging order only;
// readers sort timestamps/version numbers for display, never infer chronology.
export const datasets:Dataset[]=[
 {name:'file_policy',sql:`SELECT json_array(id) AS _key,'' AS conversation,version,max_bytes,blocked_json FROM nook_file_policy`,project:row=>{const {blocked_json,...rest}=row;return {...rest,blocked_extensions:JSON.parse(blocked_json)}}},
 ...noteExportDatasets,
 ...clipExportDatasets,
 ...pollExportDatasets,
 ...bookmarkExportDatasets,
 forwardExport,
 importAttestationExport,
 cutoverInvitationExport,
 {name:'personal_keywords',sql:`SELECT json_array(p.user) AS _key,'' AS conversation,COALESCE((SELECT json_group_array(keyword) FROM (SELECT keyword FROM nook_keywords WHERE user=p.user ORDER BY created)),'[]') AS keywords,p.push_keywords AS push,p.keywords AS email,p.keywords_in_muted AS in_muted FROM nook_notify_preferences p WHERE p.user=(SELECT owner FROM job)`,project:row=>({...row,keywords:JSON.parse(row.keywords)})},
 {name:'workspace_channel_policy',sql:`SELECT json_array(id) AS _key,'' AS conversation,version,create_public,create_private,archive FROM nook_workspace_channel_policy WHERE EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`},
 {name:'digest_schedules',sql:`SELECT json_array(user) AS _key,'' AS conversation,user,enabled,cadence,local_at,zone,delivery,next_due,version,updated FROM nook_digest_schedules WHERE user=(SELECT owner FROM job)`},
 {name:'digest_deliveries',sql:`SELECT json_array(id) AS _key,'' AS conversation,id,user,version,local_at,due,state,reason,receipt,created,updated FROM nook_digest_deliveries WHERE user=(SELECT owner FROM job)`,project:row=>({...row,receipt:row.receipt?JSON.parse(row.receipt):null})},
 {name:'scheduled_forwards',sql:`SELECT json_array(s.id) AS _key,'' AS conversation,s.id,s.user,s.local_at,s.zone,s.next_due,s.state,s.reason,s.version,json_remove(s.payload,'$.forward.session','$.forward.proofs','$.forward.confirmation') AS payload FROM nook_schedules s WHERE s.user=(SELECT owner FROM job) AND json_type(s.payload,'$.forward')='object'`,project:row=>({...row,payload:JSON.parse(row.payload)})},
 {name:'imported_revisions',sql:`SELECT json_array(r.conversation,r.id,p.id) AS _key,r.conversation,r.id AS message,p.job_id AS pass,json_extract(p.record_json,'$.before.value.body') AS body,json_extract(p.record_json,'$.before.value.sourceTimestamp') AS source_timestamp,json_extract(p.record_json,'$.before.value.sourceRecord.edited.ts') AS edited_at,j.namespace FROM (SELECT id,job_id,target_id,destination,record_json FROM ik_provenance WHERE target_kind='message' AND reversed=0 UNION ALL SELECT id,job_id,target_id,destination,record_json FROM ik_d1_history WHERE target_kind='message' AND reversed=0) p JOIN nook_import_history r ON r.id=p.target_id ${source} WHERE ${scoped('r')} AND r.erased=0 AND p.destination=j.owner AND json_extract(p.record_json,'$.before.value.id')=r.id AND json_extract(p.record_json,'$.before.value.conversation')=r.conversation AND json_type(p.record_json,'$.before.value.body')='text'`},
 {name:'forward_files',sql:`SELECT json_array(f.conversation,f.attachment) AS _key,f.* FROM nook_forward_files f WHERE ${scoped('f')}`},
 {name:'recap_feedback',sql:`SELECT json_array(f.conversation,f.id) AS _key,f.* FROM nook_recap_feedback f WHERE ${scoped('f')} AND f.user=(SELECT owner FROM job)`},
 {name:'ai_search_feedback',sql:`SELECT json_array(f.conversation,f.id) AS _key,f.* FROM nook_ai_feedback f WHERE ${scoped('f')} AND f.user=(SELECT owner FROM job)`},
 {name:'notification_apps',sql:`SELECT json_array(app.conversation,app.id) AS _key,app.conversation,app.id,app.name,app.creator,app.created,app.state,app.ended FROM nook_notification_apps app WHERE ${scoped('app')}`},
 {name:'administrative_audit',sql:`SELECT json_array(a.id) AS _key,'' AS conversation,a.id,a.actor,a.service,a.at,a.kind,CASE WHEN c.kind='dm' THEN 'a direct conversation' WHEN c.id IS NOT NULL THEN c.name ELSE 'workspace' END AS scope,a.version,a.reason,a.outcome,a.count FROM nook_audit a LEFT JOIN nook_conversations c ON c.id=a.scope WHERE a.rowid<=(SELECT audit_max FROM job) AND EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`},
 // The exporting person's own routing records; owner/admin roles never read another person's.
 {name:'device_deliveries',sql:`SELECT json_array(r.id) AS _key,'' AS conversation,r.id,CASE WHEN r.conversation IN (SELECT conversation FROM scope) THEN r.conversation END AS source_conversation,r.device,r.device_name,r.reason,CASE WHEN r.state='cancelled' THEN 'canceled' WHEN r.released_at IS NOT NULL OR json_array_length(r.holds)>0 AND NOT EXISTS(SELECT 1 FROM json_each(r.holds) WHERE json_extract(value,'$.release') IS NULL) THEN 'released' ELSE 'held' END AS routing,r.state,r.error,r.created,r.updated,r.held_at,r.released_at,r.holds,r.legacy FROM nook_push_delivery_records r WHERE r.user=(SELECT owner FROM job)`,project:row=>({...row,holds:JSON.parse(row.holds)})},
 {name:'workspace_configuration',sql:`SELECT json_array('workspace') AS _key,'' AS conversation,(SELECT json_object('enabled',enabled,'version',version) FROM nook_exit_policy WHERE id=1) AS export_policy,(SELECT json_group_array(json_object('conversation',conversation,'mandatory',mandatory)) FROM nook_default_channels) AS default_channels,(SELECT json_group_array(json_object('scope',scope,'version',version,'level',level,'everyone_channel',everyone_channel)) FROM nook_broadcast_policy) AS broadcast_policy,(SELECT json_group_array(json_object('scope',scope,'user',user)) FROM nook_broadcast_people) AS broadcast_people,(SELECT json_object('mode',mode,'version',version) FROM nook_forward_policy WHERE id=1) AS forwarding_policy WHERE EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`,project:row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,key==='conversation'?value:JSON.parse(value)]))},
 {name:'unpublished_imports',sql:`SELECT json_array(j.id,ch.source_id) AS _key,'' AS conversation,j.id AS job,ch.source_id,j.state FROM nook_import_channels ch JOIN nook_imports j ON j.id=ch.job WHERE (j.state<>'complete' OR NOT (${publishedImport})) AND EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`,project:row=>({...row,omissions:[{code:'unpublished-source',reason:'This import conversation has not completed reviewed publication; its content and files are excluded.'}]})},
 {name:'conversations',sql:`SELECT json_array(c.id) AS _key,c.id AS conversation,c.id,c.name,c.kind,c.owner,c.seq,c.version,s.topic,s.archived,s.manager,COALESCE((SELECT description FROM nook_channel_descriptions WHERE conversation=c.id),'') AS description,${channelCategoryColumn('c.id')} AS category FROM nook_conversations c LEFT JOIN nook_channel_settings s ON s.conversation=c.id WHERE c.id IN (SELECT conversation FROM scope)`},
 {name:'members',sql:`SELECT json_array(m.conversation,m.user) AS _key,m.conversation,m.user,a.name,a.erased FROM nook_members m LEFT JOIN nook_actor_history a ON a.id=m.user WHERE ${scoped('m')}`},
 {name:'dm_roster',sql:`SELECT json_array(m.conversation,m.user) AS _key,m.conversation,m.user,a.name,a.erased FROM nook_dm_roster m LEFT JOIN nook_actor_history a ON a.id=m.user WHERE ${scoped('m')}`},
 {name:'membership_history',sql:`SELECT json_array(m.conversation,m.seq) AS _key,m.conversation,m.seq,m.user,m.action,m.at FROM nook_exit_membership m WHERE ${scoped('m')}`},
 {name:'messages',sql:`SELECT json_array(m.conversation,m.id) AS _key,m.conversation,m.id,m.author,EXISTS(SELECT 1 FROM nook_notification_apps app WHERE app.id=m.author) AS app,CASE WHEN m.retained_body=1 THEN 'Former member' WHEN m.deleted=0 THEN ${messageAuthor('m.id','a.name')} ELSE a.name END AS authorName,m.body,m.parent,m.version,m.deleted,m.erased,m.retained_body,m.created,m.sequence FROM nook_message_history m LEFT JOIN nook_actor_history a ON a.id=m.author WHERE ${scoped('m')}`},
 {name:'message_versions',sql:`SELECT json_array(m.conversation,r.message,r.version) AS _key,m.conversation,r.message,r.version,r.body,r.at FROM nook_revisions r JOIN nook_messages m ON m.id=r.message WHERE ${scoped('m')}`},
 {name:'reactions',sql:`SELECT json_array(m.conversation,r.message,r.user,r.emoji) AS _key,m.conversation,r.message,r.user,a.name AS actorName,r.emoji,r.created FROM nook_reactions r JOIN nook_messages m ON m.id=r.message LEFT JOIN nook_actor_history a ON a.id=r.user WHERE ${scoped('m')}`},
 {name:'outcomes',sql:`SELECT json_array(o.conversation,o.id) AS _key,o.conversation,o.id,o.author,a.name AS authorName,o.assignee,b.name AS assigneeName,o.kind,o.body,o.source,o.source_version,o.version,o.status,o.deadline,o.erased,EXISTS(SELECT 1 FROM nook_erased_assignees e WHERE e.outcome=o.id) AS assigneeErased FROM nook_outcome_history o LEFT JOIN nook_actor_history a ON a.id=o.author LEFT JOIN nook_actor_history b ON b.id=o.assignee WHERE ${scoped('o')}`},
 {name:'outcome_versions',sql:`SELECT json_array(o.conversation,v.outcome,v.version) AS _key,o.conversation,v.outcome,v.version,v.actor,a.name AS actorName,v.body,v.status,v.deadline FROM (SELECT outcome,version,actor,body,status,deadline FROM nook_outcome_versions UNION ALL SELECT outcome,version,NULL,body,status,deadline FROM nook_erased_outcome_actions) v JOIN nook_outcomes o ON o.id=v.outcome LEFT JOIN nook_actor_history a ON a.id=v.actor WHERE ${scoped('o')}`},
 {name:'events',sql:`SELECT json_array(e.conversation,e.seq) AS _key,e.conversation,e.seq,e.kind,e.object,e.actor FROM nook_events e WHERE ${scoped('e')}`,project:row=>row.kind==='membership'?{...row,direction:'unknown',at:null}:row},
 {name:'imported_messages',sql:`SELECT json_array(r.conversation,r.id) AS _key,r.conversation,r.id,r.job,r.key,r.source_actor,r.source_timestamp,r.source_record,r.body,r.parent,r.sequence,r.erased,r.retained_body,j.namespace,a.source_record AS actor_record,(SELECT json_group_array(f.source_id) FROM nook_import_files f JOIN nook_attachments af ON af.id=f.attachment AND af.state='attached' WHERE f.message=r.id) AS supplied_files FROM nook_import_history r ${source} LEFT JOIN nook_import_actors a ON a.job=r.job AND a.source_id=r.source_actor WHERE ${scoped('r')}`,project:row=>{
  const {source_record,actor_record,supplied_files,...data}=row,record=JSON.parse(source_record),actor=JSON.parse(actor_record??'{}'),supplied=JSON.parse(supplied_files??'[]')
  const references=[...(Array.isArray(record.files)?record.files:[]),...(record.file?[record.file]:[])]
  return {...data,authorName:row.erased?(row.retained_body?'Former member':'Erased author'):messageAuthorLabel(actor,record)??row.source_actor,sourceRecord:publicMattermostRecord(record),
   reactions:Array.isArray(record.reactions)?record.reactions:[],
   omissions:references.filter(f=>!supplied.includes(f.id)).map(f=>({code:'source-file-unavailable',sourceId:f.id??null,name:f.name??null,reason:'The source referenced this file but Nook has no attached bytes. External file URLs were not fetched.'}))}
 }},
 {name:'source_conversations',sql:`SELECT json_array(ch.conversation,ch.job,ch.source_id) AS _key,ch.conversation,ch.job,ch.source_id,j.namespace,ch.source_record FROM nook_import_channels ch JOIN nook_imports j ON j.id=ch.job AND j.state='complete' AND ${publishedImport} WHERE ${scoped('ch')}`,project:row=>{const {source_record,...data}=row;return {...data,sourceRecord:publicMattermostRecord(JSON.parse(source_record))}}},
 {name:'source_actors',sql:`SELECT DISTINCT json_array(r.conversation,a.job,a.source_id) AS _key,r.conversation,a.job,a.source_id,a.association,a.source_record FROM nook_import_actors a JOIN nook_import_records r ON r.job=a.job AND (r.source_actor=a.source_id OR instr(r.body,'<@'||a.source_id||'>')>0 OR instr(r.body,'<@'||a.source_id||'|')>0 OR EXISTS(SELECT 1 FROM json_each(r.source_record,'$.reactions') reaction JOIN json_each(reaction.value,'$.users') person WHERE person.value=a.source_id)) ${source} WHERE ${scoped('r')}`,project:row=>{const {source_record,...data}=row;const source=JSON.parse(source_record);return {...data,name:actorLabel(source)??row.source_id,bot:source.is_bot===true,app:source.is_app_user===true}}},
 {name:'source_files',sql:`SELECT json_array(r.conversation,f.id) AS _key,r.conversation,f.id,f.job,f.message,f.source_id,f.attachment,f.position FROM nook_import_files f JOIN nook_import_history r ON r.id=f.message ${source} WHERE ${scoped('r')}`},
 {name:'files',sql:`SELECT json_array(a.conversation,a.id) AS _key,a.conversation,a.id,a.author,a.message,a.name,a.mime,a.size,a.sha256,a.state,a.created,a.position,a.erased,a.scan_status FROM nook_attachment_history a WHERE ${scoped('a')} AND a.message IS NOT NULL AND a.state IN ('attached','deleted')`,project:row=>({...row,link:row.state==='attached'&&['legacy','clean'].includes(row.scan_status)?'sha256:'+row.sha256:null,omission:row.state==='deleted'?'File bytes and identifying metadata were deleted or erased.':['legacy','clean'].includes(row.scan_status)?null:'File bytes are held by malware scanning.'})},
 {name:'pins',sql:`SELECT json_array(p.conversation,p.id) AS _key,p.conversation,p.id,p.message,p.actor,p.created FROM nook_channel_pins p WHERE ${scoped('p')}`},
 {name:'posting_policy',sql:`SELECT json_array(p.conversation) AS _key,p.conversation,p.level,p.replies FROM nook_posting_policy p WHERE ${scoped('p')}`},
 {name:'posting_people',sql:`SELECT json_array(p.conversation,p.user) AS _key,p.conversation,p.user FROM nook_posting_people p WHERE ${scoped('p')}`},
 {name:'channel_history',sql:`SELECT json_array(a.conversation,a.id) AS _key,a.conversation,a.id,a.version,a.sequence,a.action,a.actor,a.subject,a.created,p.level,p.replies,p.people FROM nook_channel_actions a LEFT JOIN nook_posting_changes p ON p.action=a.id WHERE ${scoped('a')}`},
 // Management records have the same whole-workspace export boundary as the
 // administrative audit. Append datasets to preserve existing page cursors.
 {name:'reaction_workflows',sql:`SELECT json_array(w.conversation) AS _key,w.* FROM nook_reaction_workflows w WHERE ${scoped('w')} AND EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`},
 {name:'reaction_workflow_runs',sql:`SELECT json_array(r.conversation,r.source) AS _key,r.* FROM nook_reaction_workflow_runs r WHERE ${scoped('r')} AND EXISTS(SELECT 1 FROM job WHERE workspace_policy_version IS NOT NULL)`},
 // Keep existing dataset indexes stable for stored cursors.
 pollVoteExportDataset,
]
export function exportRecord(dataset:Dataset,row:Record<string,any>):ExportRecord {
 const {_key,...data}=row
 return {type:dataset.name,conversation:data.conversation,data:dataset.project?dataset.project(data):data}
}
