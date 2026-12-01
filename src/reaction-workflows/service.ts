import {fail} from '../family/team-chat/domain'
import {reactionRequest,type ReactionEmoji} from '../family/team-chat/reaction-workflows'
import {Context} from '../platform/storage/context'
import {allowedGrant} from '../team/access'
import {channelManagement,channelWritable} from '../team/channel-policy'

type Definition={version:number;state:'published'|'paused';emoji:ReactionEmoji;owner:string|null;assignee:string|null;body:string}
type Run={source:string;version:number;due:number;state:'pending'|'requested'|'stopped'|'failed';outcome:string|null;reason:string|null}
const manage=channelManagement('?','?')
const channelExists="EXISTS(SELECT 1 FROM nook_conversations WHERE id=? AND kind<>'dm')"
const target=`FROM nook_members m JOIN oa_operators o ON o.id=m.user
 WHERE m.conversation=? AND m.user=? AND ${allowedGrant('m.user','m.conversation')}`

async function managedChannel(c:Context,id:string){
 const channel=await c.one<{name:string;manage:number}>(`SELECT room.name,${channelManagement('?','room.id')} AS manage
  FROM nook_conversations room WHERE room.id=? AND room.kind<>'dm'`,[c.uid,id],id)
 if(!channel)return fail(404,'Channel unavailable')
 if(!channel.manage)fail(403,'Only a current channel manager, owner or admin can manage reaction workflows')
 return channel
}

export async function reactionWorkflow(c:Context,id:string){
 await managedChannel(c,id)
 const [workflow,runs]=await Promise.all([
  c.one<Definition>(`SELECT version,state,emoji,owner,assignee,body
   FROM nook_reaction_workflows WHERE conversation=? AND ${manage}`,[id,c.uid,id],id),
  c.rows<Run>(`SELECT source,version,due,state,outcome,reason FROM nook_reaction_workflow_runs
   WHERE conversation=? AND ${manage} ORDER BY due DESC,source LIMIT 10`,[id,c.uid,id],id),
 ])
 return {workflow,runs}
}

export async function previewReactionWorkflow(c:Context,id:string,input:Record<string,unknown>){
 const channel=await managedChannel(c,id)
 const request=reactionRequest(input)
 const assignee=await c.one<{id:string;name:string}>(`SELECT o.id,o.display_name AS name ${target} AND ${manage}`,[id,request.assignee,c.uid,id],id)
 if(!assignee)return fail(400,'Choose a current channel member')
 return {channel:channel.name,assignee,emoji:request.emoji,body:request.body}
}

export async function changeReactionWorkflow(c:Context,id:string,input:Record<string,unknown>){
 await managedChannel(c,id)
 const version=input.version
 if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0)return fail(400,'Workflow version required')
 const current=`COALESCE((SELECT version FROM nook_reaction_workflows WHERE conversation=?),0)=?`
 const fence=`${channelExists} AND ${manage} AND ${current}`
 const values=[id,c.uid,id,id,version]
 if(input.action==='pause'){
  await c.batch([c.sql("UPDATE nook_reaction_workflows SET version=version+1,state='paused' WHERE conversation=?",id)],
   id,`${fence} AND EXISTS(SELECT 1 FROM nook_reaction_workflows WHERE conversation=? AND state='published')`,[...values,id])
 }else if(input.action==='publish'){
  const {emoji,assignee,body}=reactionRequest(input)
  if(!await c.one(`SELECT 1 ${target}`,[id,assignee],id))fail(400,'Choose a current channel member')
  await c.writable(id)
  // Arm a durable fallback before accepting a definition. An ordinary reaction
  // hint wakes it sooner, and the periodic sweep covers a dropped hint.
  const hub=c.env.CHAT_HUB.get(c.env.CHAT_HUB.idFromName('workspace'))
  const armed=await hub.fetch('https://hub/reaction-workflows',{method:'POST'}).catch(()=>null)
  if(!armed?.ok)fail(503,'Could not start the reaction workflow runner. Try again.')
  await c.writeBatch([c.sql(`INSERT INTO nook_reaction_workflows VALUES(?,?,'published',?,?,?,?)
   ON CONFLICT(conversation) DO UPDATE SET version=excluded.version,state=excluded.state,
   emoji=excluded.emoji,owner=excluded.owner,assignee=excluded.assignee,body=excluded.body`,id,version+1,emoji,c.uid,assignee,body)],
   id,`${fence} AND EXISTS(SELECT 1 ${target})`,[...values,id,assignee])
 }else fail(400,'Choose publish or pause')
 await c.hint()
 return reactionWorkflow(c,id)
}
