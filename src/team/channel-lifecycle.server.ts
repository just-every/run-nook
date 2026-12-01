import {channelCategoryInput} from './channel-category'
import {archiveAllowed} from './workspace-policy.server'
import {fail,text} from '../family/team-chat/domain'
import {Context} from '../platform/storage/context'
import {allowedGrant,fullMember} from './access'
import {channelDeparture} from './channel-departure'
import {channelColumns,channelManagement,channelManager} from './channel-policy'
import {designatedDefault,mandatoryDefault} from './default-channels.server'

// Keep this predicate flat: D1 limits expression depth to 100, including
// Context's current-session and membership fences around it.
const privateManagerDeparture=`EXISTS(SELECT 1 FROM nook_conversations leaving
 LEFT JOIN nook_channel_settings settings ON settings.conversation=leaving.id
 CROSS JOIN oa_operators actor JOIN nook_access actor_access ON actor_access.user=actor.id
 WHERE leaving.id=? AND actor.id=? AND actor.status='active' AND actor_access.active=1 AND actor_access.mode='member' AND leaving.kind='private'
 AND (CASE WHEN settings.conversation IS NULL THEN leaving.owner ELSE settings.manager END=actor.id
 OR (actor.role IN ('owner','admin') AND NOT EXISTS(SELECT 1 FROM nook_members remaining
 JOIN oa_operators other ON other.id=remaining.user JOIN nook_access access ON access.user=other.id
 WHERE remaining.conversation=leaving.id AND remaining.user<>actor.id AND other.status='active' AND access.active=1 AND access.mode='member'
 AND (other.role IN ('owner','admin') OR other.id=CASE WHEN settings.conversation IS NULL THEN leaving.owner ELSE settings.manager END)))))`


export async function channelDetails(c:Context,id:string){
 text(id,128)
 const channel=await c.one(`SELECT c.id,c.name,c.kind,c.owner,${channelColumns()},${channelManagement('?','c.id')} AS manage FROM nook_conversations c WHERE c.id=?`,[c.uid,id],id)
 if(!channel)fail(404,'Channel unavailable')
 const policy=await c.one(`SELECT ${designatedDefault('?')} AS defaultChannel,${mandatoryDefault('?')} AS mandatory`,[id,id],id)
 const transferRequired=channel.kind==='private'&&await c.one(`SELECT 1 WHERE ${privateManagerDeparture}`,[id,c.uid],id)
 const leaveReason=channel.kind==='dm'?'Direct conversation participants are fixed':policy.mandatory?'This is a mandatory default channel. An owner must remove its mandatory requirement before you can leave.':transferRequired?'Transfer management before leaving this private channel':null
 const canManage=channel.kind!=='dm'&&!!channel.manage
 const transferCandidates=canManage?await c.rows(`SELECT o.id,o.display_name AS name FROM nook_members m JOIN oa_operators o ON o.id=m.user WHERE m.conversation=? AND o.status='active' AND ${fullMember('o.id')} AND o.id IS NOT ? ORDER BY o.id LIMIT 50`,[id,channel.manager],id):[]
 const canArchive=channel.kind!=='dm'&&!!await c.one(`SELECT 1 WHERE ${archiveAllowed('?','?')}`,[c.uid,c.uid,id],id)
 const {manage,...data}=channel
 return {...data,defaultChannel:!!policy.defaultChannel,mandatory:!!policy.mandatory,archiveReason:policy.defaultChannel?'Remove this channel from Team → Default channels before archiving it.':null,archived:!!channel.archived,canManage,canArchive,canLeave:leaveReason===null,leaveReason,transferCandidates,actions:{update:canManage,transfer:canManage,archive:canArchive&&!channel.archived&&!policy.defaultChannel,restore:canManage&&!!channel.archived,leave:leaveReason===null}}
}
function version(input:Record<string,any>,keys:string[]){
 if(Object.keys(input).some(key=>!['version',...keys].includes(key)))fail(400,'Unsupported channel setting')
 if(!Number.isSafeInteger(input.version)||input.version<1)fail(400,'Version required')
}
function action(c:Context,id:string,kind:string,subject:string|null=null){
 const aid=crypto.randomUUID()
 return [...c.event(id,'channel',aid),c.sql('INSERT INTO nook_channel_actions SELECT ?,id,version,seq,?,?,?,? FROM nook_conversations WHERE id=?',aid,kind,c.uid,subject,new Date().toISOString(),id)]
}
async function current(c:Context,id:string,input:Record<string,any>,manage=true){
 const channel=await channelDetails(c,id)
 if(channel.kind==='dm')fail(403,'Direct conversation participants are fixed')
 if(manage&&!channel.canManage)fail(403,'Only the channel manager or a current member owner or admin may manage this channel')
 if(channel.version!==input.version)fail(409,'Channel changed; reload')
 return channel
}
const revision=`EXISTS(SELECT 1 FROM nook_conversations WHERE id=? AND kind<>'dm' AND version=?)`
export async function updateChannel(c:Context,id:string,input:Record<string,any>){
 version(input,['name','topic','description','category']);if(input.name===undefined&&input.topic===undefined&&input.description===undefined&&input.category===undefined)fail(400,'Choose a channel setting')
 const name=input.name===undefined?null:text(input.name,80)
 if(input.topic!==undefined&&(typeof input.topic!=='string'||input.topic.length>500))fail(400,'Topic must be at most 500 characters')
 const topic=input.topic===undefined?null:input.topic.trim()
 const channel=await current(c,id,input)
 if(input.description!==undefined&&(typeof input.description!=='string'||input.description.length>2000))fail(400,'Description must be at most 2000 characters')
 if(input.description!==undefined&&channel.manager!==c.uid)fail(403,'Only the current channel manager may edit the description')
 const description=input.description===undefined?null:input.description.trim()
 const category=channelCategoryInput(input.category,channel.kind)
 const categoryChange=category!==null
  ? [c.sql('INSERT INTO nook_channel_categories VALUES(?,?) ON CONFLICT(conversation) DO UPDATE SET category=excluded.category',id,category)]
  : input.category===null ? [c.sql('DELETE FROM nook_channel_categories WHERE conversation=?',id)] : []
 await c.batch([...categoryChange,...(description!==null?[c.sql('INSERT INTO nook_channel_descriptions VALUES(?,?) ON CONFLICT(conversation) DO UPDATE SET description=excluded.description',id,description)]:[]),c.sql('INSERT INTO nook_channel_settings(conversation,manager,topic) SELECT id,owner,COALESCE(?,\'\') FROM nook_conversations WHERE id=? ON CONFLICT(conversation) DO UPDATE SET topic=COALESCE(?,topic)',topic,id,topic),c.sql('UPDATE nook_conversations SET name=COALESCE(?,name),version=version+1 WHERE id=?',name,id),...action(c,id,'update')],id,`${revision} AND ${channelManagement('?','?')} AND (?=0 OR ${channelManager('?')}=?)`,[id,input.version,c.uid,id,+(description!==null),id,c.uid])
 await c.hint();return channelDetails(c,id)
}
export async function transferChannel(c:Context,id:string,input:Record<string,any>){
 version(input,['user']);const user=text(input.user,128),channel=await current(c,id,input)
 if(channel.manager===user)fail(409,'This person already manages the channel')
 const eligible=`EXISTS(SELECT 1 FROM nook_members m JOIN oa_operators o ON o.id=m.user WHERE m.conversation=? AND m.user=? AND o.status='active' AND ${fullMember('o.id')})`
 if(!await c.one(`SELECT 1 WHERE ${eligible}`,[id,user],id))fail(400,'Choose an active full current channel member')
 await c.batch([c.sql('INSERT INTO nook_channel_settings(conversation,manager) VALUES(?,?) ON CONFLICT(conversation) DO UPDATE SET manager=excluded.manager',id,user),c.sql('UPDATE nook_conversations SET version=version+1 WHERE id=?',id),...action(c,id,'transfer',user)],id,`${revision} AND ${channelManagement('?','?')} AND ${eligible}`,[id,input.version,c.uid,id,id,user])
 await c.hint();return channelDetails(c,id)
}

// Use the current read grants, including scoped guests, for both the preview
// and the write fence. Ordinary new messages do not change the audience.
const privateAudience=(scope:string)=>`(
 SELECT json_group_array(json_object('id',id,'name',name)) FROM (
  SELECT o.id,o.display_name AS name FROM nook_members m JOIN oa_operators o ON o.id=m.user
  WHERE m.conversation=${scope} AND ${allowedGrant('m.user','m.conversation')} ORDER BY o.id
 )
)`
const everyoneChannel=(scope:string)=>`EXISTS(SELECT 1 FROM nook_broadcast_policy WHERE scope='' AND everyone_channel=${scope})`
const importedChannel=(scope:string)=>`EXISTS(SELECT 1 FROM nook_import_channels WHERE conversation=${scope})`
async function privateChannelSnapshot(c:Context,id:string){
 text(id,128)
 const row=await c.one<{kind:string;version:number;manager:string|null;defaultChannel:number;everyoneChannel:number;imported:number;audience:string}>(`
  SELECT kind,version,${channelManager('c.id')} AS manager,${designatedDefault('c.id')} AS defaultChannel,
   ${everyoneChannel('c.id')} AS everyoneChannel,${importedChannel('c.id')} AS imported,${privateAudience('c.id')} AS audience FROM nook_conversations c WHERE id=?`,[id],id)
 if(!row||row.kind!=='channel')return fail(403,'Only a public channel can become private here')
 if(row.manager!==c.uid)fail(403,'Only the current channel manager may make this channel private')
 if(row.defaultChannel)fail(409,'Remove this channel from Team → Default channels before making it private')
 if(row.everyoneChannel)fail(409,'Ask a workspace owner to clear this channel in Workspace broadcasts before making it private')
 if(row.imported)fail(409,'Imported channels keep their original visibility')
 await c.writable(id)
 const snapshot=JSON.stringify([id,row.version,row.audience])
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot))
 const preview=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
 return {row,preview}
}
export async function privateChannelPreview(c:Context,id:string){
 const {row,preview}=await privateChannelSnapshot(c,id)
 return {version:preview,members:JSON.parse(row.audience) as {id:string;name:string}[]}
}
export async function makeChannelPrivate(c:Context,id:string,input:Record<string,any>){
 if(Object.keys(input).sort().join()!=='confirmed,preview'||input.confirmed!==true||typeof input.preview!=='string')fail(400,'Explicit confirmation of the current member preview is required')
 const {row,preview}=await privateChannelSnapshot(c,id)
 if(input.preview!==preview)fail(409,'Channel settings or membership changed; preview the current members again')
 await c.writeBatch([
  c.sql("UPDATE nook_conversations SET kind='private',version=version+1 WHERE id=?",id),
  ...action(c,id,'update'),
 ],id,`EXISTS(SELECT 1 FROM nook_conversations c WHERE c.id=? AND c.kind='channel' AND c.version=?
  AND ${channelManager('c.id')}=? AND NOT (${designatedDefault('c.id')}) AND NOT (${importedChannel('c.id')})
  AND NOT (${everyoneChannel('c.id')}) AND ${privateAudience('c.id')}=?)`,[id,row.version,c.uid,row.audience])
 await c.hint();return channelDetails(c,id)
}

export async function archiveChannel(c:Context,id:string,input:Record<string,any>){
 version(input,['archived']);if(typeof input.archived!=='boolean')fail(400,'archived must be boolean')
 const channel=await current(c,id,input,!input.archived)
 if(input.archived&&!channel.canArchive)fail(403,'Workspace channel policy does not allow you to archive this channel')
 if(channel.archived===input.archived)return channel
 if(input.archived&&channel.defaultChannel)fail(409,'Remove this channel from Team → Default channels before archiving it')
 await c.batch([...(input.archived?[c.sql("UPDATE nook_invite_plans SET state='cancelled' WHERE state='prepared' AND EXISTS(SELECT 1 FROM json_each(nook_invite_plans.scopes) WHERE value=?)",id)]:[]),c.sql('INSERT INTO nook_channel_settings(conversation,manager,archived) SELECT id,owner,? FROM nook_conversations WHERE id=? ON CONFLICT(conversation) DO UPDATE SET archived=excluded.archived',+input.archived,id),c.sql('UPDATE nook_conversations SET version=version+1 WHERE id=?',id),...action(c,id,input.archived?'archive':'restore')],id,`${revision} AND ${input.archived?archiveAllowed('?','?'):channelManagement('?','?')} AND (?=0 OR NOT (${designatedDefault('?')}))`,[id,input.version,...(input.archived?[c.uid,c.uid,id]:[c.uid,id]),+input.archived,id])
 await c.hint();return channelDetails(c,id)
}
export async function leaveChannel(c:Context,id:string,input:Record<string,any>){
 version(input,[]);const channel=await current(c,id,input,false)
 if(!channel.canLeave)fail(409,channel.leaveReason!)
 await c.batch([
  c.sql(`INSERT INTO nook_channel_settings(conversation,manager) SELECT leaving.id,NULL FROM nook_conversations leaving WHERE leaving.id=? AND ${channelManager('leaving.id')}=? ON CONFLICT(conversation) DO UPDATE SET manager=NULL`,id,c.uid),
  c.sql('UPDATE nook_conversations SET version=version+1 WHERE id=?',id),...action(c,id,'leave'),
  ...channelDeparture(c,id,c.uid),c.sql('DELETE FROM nook_members WHERE conversation=? AND user=?',id,c.uid)
 ],id,`${revision} AND NOT (${mandatoryDefault('?')}) AND NOT (${privateManagerDeparture})`,[id,input.version,id,id,c.uid])
 await c.hint();return {id,left:true}
}
