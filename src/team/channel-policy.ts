import {fullMember} from './access'

export const channelManager=(conversationSql:string)=>`(SELECT CASE WHEN ls.conversation IS NULL THEN lc.owner ELSE ls.manager END FROM nook_conversations lc LEFT JOIN nook_channel_settings ls ON ls.conversation=lc.id WHERE lc.id=${conversationSql} AND lc.kind<>'dm' AND EXISTS(SELECT 1 FROM nook_members lm JOIN oa_operators lo ON lo.id=lm.user WHERE lm.conversation=lc.id AND lm.user=CASE WHEN ls.conversation IS NULL THEN lc.owner ELSE ls.manager END AND lo.status='active' AND ${fullMember('lo.id')}))`
// Imported baseline state applies until a native restore. Expose just the
// conversation column so an outer unqualified id still names the caller's room.
const archivedChannels=`SELECT conversation FROM nook_channel_settings WHERE archived=1
 UNION ALL SELECT imported.conversation FROM nook_import_channels imported
 WHERE imported.job LIKE 'slack-%' AND json_type(imported.source_record,'$.nookMoveInArchived')='true'
 AND json_type(imported.source_record,'$.is_archived')='true'
 AND NOT EXISTS(SELECT 1 FROM nook_channel_actions action WHERE action.conversation=imported.conversation AND action.action='restore')`
export const channelArchived=(conversationSql:string)=>`EXISTS(SELECT 1 FROM (${archivedChannels}) archived_scope WHERE conversation=${conversationSql})`
export const channelWritable=(conversationSql:string)=>`NOT EXISTS(SELECT 1 FROM (${archivedChannels} UNION ALL SELECT source FROM nook_group_conversions) readonly_scope WHERE conversation=${conversationSql})`
// Callers must also hold current membership via Context's transaction fence.
export const channelManagement=(userSql:string,conversationSql:string)=>`EXISTS(SELECT 1 FROM oa_operators operator WHERE operator.id=${userSql} AND ${fullMember('operator.id')} AND operator.status='active' AND (operator.role IN ('owner','admin') OR operator.id=${channelManager(conversationSql)}))`
export const channelColumns=(alias='c')=>`${alias}.version,(SELECT destination FROM nook_group_conversions conversion WHERE conversion.source=${alias}.id) AS convertedTo,(SELECT source FROM nook_group_conversions conversion WHERE conversion.destination=${alias}.id) AS convertedFrom,${channelManager(alias+'.id')} AS manager,COALESCE((SELECT topic FROM nook_channel_settings WHERE conversation=${alias}.id),'') AS topic,COALESCE((SELECT description FROM nook_channel_descriptions WHERE conversation=${alias}.id),'') AS description,${channelArchived(alias+'.id')} AS archived`
