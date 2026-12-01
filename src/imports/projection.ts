import {gchatPresentation} from './gchat-presentation';
import {publicMattermostRecord} from './mattermost-public';
import {mattermostPresentation} from './mattermost-presentation';
import { messageAuthorLabel } from './slack-records.mjs';
import { slackPresentation } from './presentation';
import type { Context } from '../platform/storage/context';
export const sourceCreated = (timestamp: string) => new Date(Number(timestamp.split('.')[0]) * 1000 + Number(timestamp.split('.')[1].slice(0, 3))).toISOString();
export async function historicalMessage(c: Context, row: any) {
    if(row.erased)return {id:row.id,conversation:row.conversation,author:null,authorName:row.retained_body?'Former member':'Erased author',body:row.body,parent:row.parent,version:1,deleted:row.retained_body?0:1,retainedSource:row.retained_body?'imported':undefined,created:sourceCreated(row.source_timestamp),sequence:row.display_sequence,immutable:true,attachments:[]};
    const actor = JSON.parse(row.actor_record), attachments = JSON.parse(row.files ?? '[]'), sourceRecord = JSON.parse(row.source_record);
    const slack = row.job.startsWith('slack-') ? await slackPresentation(c, row, sourceRecord, attachments) : row.job.startsWith('mattermost-') ? await mattermostPresentation(c,row,sourceRecord) : row.job.startsWith('gchat-') ? await gchatPresentation(c,row,sourceRecord) : row.job.startsWith('teams-') ? {source:'Microsoft Teams' as const,text:row.body,edited:!!sourceRecord.edited,missingFiles:[],reactions:[]} : undefined;
    const deleted = sourceRecord.nookSource === 'gchat' && sourceRecord.googleChat?.deleted_date
        || sourceRecord.nookSource === 'teams' && sourceRecord.microsoftTeams?.deletedDateTime;
    const authorName = (sourceRecord.nookSource === 'teams' ? sourceRecord.microsoftTeams?.authorName : undefined)
        ?? messageAuthorLabel(actor, sourceRecord) ?? row.source_actor;
    return { id: row.id, conversation: row.conversation, author: null, authorName, body: row.body, parent: row.parent, version: 1, deleted: deleted ? 1 : 0, created: sourceCreated(row.source_timestamp), sequence: row.display_sequence, replyCount: row.reply_count ?? 0, immutable: true, attachments, slack, provenance: { namespace: row.namespace, key: row.key, actor: row.source_actor, label: authorName, association: row.association, timestamp: row.source_timestamp, sourceRecord:publicMattermostRecord(sourceRecord) } };
}
export const legacyUnreviewedImport = `substr(j.id,1,6)<>'slack-' AND substr(j.id,1,9)<>'campfire-' AND substr(j.id,1,11)<>'mattermost-' AND substr(j.id,1,6)<>'gchat-' AND substr(j.id,1,6)<>'teams-'`;
// Base records strict Undo intent before checking native conflicts. An already
// published import keeps its remaining history and native conversation readable
// while Undo is blocked or progressing; staging and rollback stay private.
export const publishedImport = `(EXISTS(SELECT 1 FROM nook_door_imports d JOIN ik_door_plans p ON p.id=d.plan_id JOIN ik_jobs k ON k.id=p.job_id WHERE d.domain_job=j.id AND d.owner=j.owner AND k.state IN ('completed','undoing')) OR ${legacyUnreviewedImport} OR EXISTS(SELECT 1 FROM nook_import_reviews v JOIN ik_jobs k ON k.id=v.kit_job WHERE v.id=j.intent AND v.domain_job=j.id AND v.owner=j.owner AND v.state='completed' AND k.state='completed'))`;
export const importedSelect = `SELECT r.*,r.sequence-(SELECT MAX(last.sequence)+1 FROM nook_import_history last WHERE last.conversation=r.conversation) AS display_sequence,(SELECT COUNT(*) FROM nook_import_history reply WHERE reply.conversation=r.conversation AND reply.parent=r.id) AS reply_count,a.source_record AS actor_record,a.association,j.namespace,(SELECT json_group_array(json_object('sourceId',f.source_id,'id',f.id,'conversation',f.conversation,'author',f.author,'message',f.message,'name',f.name,'mime',f.mime,'size',f.size,'sha256',f.sha256,'expires',f.expires,'state',f.state,'created',f.created)) FROM (SELECT a.*,f.source_id FROM nook_import_files f JOIN nook_attachments a ON a.id=f.attachment WHERE f.message=r.id AND a.state='attached' ORDER BY f.position LIMIT 5) f) AS files FROM nook_import_history r JOIN nook_imports j ON j.id=r.job AND j.state='complete' AND ${publishedImport} LEFT JOIN nook_import_actors a ON a.job=r.job AND a.source_id=r.source_actor`;
