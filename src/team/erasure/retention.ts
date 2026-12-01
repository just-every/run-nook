import {retentionDay,type RetentionCursor} from '../../family/team-chat/retention'
import {authority,type StorageBindings} from '../../platform/storage/context'
import {eraseNoteRows} from '../../notes/erasure'
import {fenceService,type ErasureStorage} from './portability'
import {retainedBodyStatements} from './retained-bodies'
import {messages} from './statements'

type DueMessage=RetentionCursor&{conversation:string;version:number;retained:number;policyVersion:number}
const passSize=8
const cutoff=`strftime('%Y-%m-%dT%H:%M:%fZ',(?-r.days*?)/1000.0,'unixepoch')`
const channelScope="r.days IS NOT NULL AND v.kind IN ('private','channel')"
const copies=`WITH RECURSIVE copies(id) AS (
 SELECT ? UNION SELECT f.message FROM nook_forwards f JOIN copies c ON c.id=f.source
) SELECT id FROM copies`
const copyFrontiers=`SELECT json_group_array(json_array(id,seq,revision)) AS snapshot FROM (
 SELECT copies.id,v.seq,COALESCE(ch.revision,0) AS revision
 FROM (${copies}) copies LEFT JOIN nook_forwards f ON f.message=copies.id
 JOIN nook_conversations v ON v.id=COALESCE(f.conversation,?)
 LEFT JOIN nook_exit_changes ch ON ch.conversation=v.id ORDER BY copies.id
)`

async function expire(storage:ErasureStorage,message:DueMessage,now:number){
 const f=await fenceService(storage),guard=crypto.randomUUID(),operation=crypto.randomUUID()
 const [frontier]=await storage.rows<{snapshot:string}>(copyFrontiers,[message.id,message.conversation])
 const copyIds=(JSON.parse(frontier.snapshot) as [string,number,number][]).map(([id])=>id)
 if(!copyIds.includes(message.id))return
 const ids=JSON.stringify(copyIds)
 const notes=message.retained?[]:await eraseNoteRows(storage,f,'thread IN (SELECT value FROM json_each(?))',[ids])
 const erasure=message.retained
  ?await retainedBodyStatements(f,'nook_retained_message_bodies',message.id,message.conversation)
  :notes.length?notes:await messages(storage,f,operation,[message.id])
 const {sql}=storage
 try{
  await storage.db.batch([
   // The alarm has installation policy authority. Recheck source, policy and
   // forwarded copies atomically so a concurrent change can only cause a retry.
   sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN ${authority} AND EXISTS(
    SELECT 1 FROM nook_retention_messages m JOIN nook_channel_retention r ON r.conversation=m.conversation
    JOIN nook_conversations v ON v.id=r.conversation
    WHERE m.id=? AND v.id=? AND m.version=? AND m.retained=? AND r.version=?
    AND ${channelScope} AND m.created<=${cutoff})
    AND (${copyFrontiers})=?
    THEN 1 ELSE 0 END)`,guard,message.id,message.conversation,message.version,message.retained,message.policyVersion,
    now,retentionDay,message.id,message.conversation,frontier.snapshot),
   ...(await f.invalidate()).concat(erasure).map(s=>sql(s.sql,...s.params)),
   sql('DELETE FROM nook_guard WHERE id=?',guard),
  ])
  return true
 }catch(error){
  if(!String(error).includes('CHECK constraint failed: ok=1'))throw error
 }
}

export async function drainRetention(env:StorageBindings,after:RetentionCursor|null,now=Date.now()):Promise<{at:number|null;cursor:RetentionCursor|null}>{
 const {DB:db}=env
 const sql=(query:string,...values:unknown[])=>db.prepare(query).bind(...values)
 const storage:ErasureStorage={db,env,sql,rows:async<T>(query:string,values:unknown[]=[]) => (await sql(query,...values).all<T>()).results}
 const due=await storage.rows<DueMessage>(`
  SELECT m.id,m.created,m.conversation,m.version,m.retained,r.version AS policyVersion
  FROM nook_channel_retention r JOIN nook_conversations v ON v.id=r.conversation
  JOIN nook_retention_messages m ON m.conversation=r.conversation
  WHERE ${authority} AND ${channelScope} AND m.created<=${cutoff} AND (m.created,m.id)>(?,?)
  ORDER BY m.created,m.id LIMIT ?`,[now,retentionDay,after?.created??'',after?.id??'',passSize+1])
 let progress=false
 for(const message of due.slice(0,passSize)){
  try{if(await expire(storage,message,now))progress=true}catch{console.error('Channel message expiry failed')}
 }
 // A failed or contended message must not block later messages or other channels.
 // Resume this scan after its last attempted row, then retry from the beginning.
 if(due.length>passSize){
  const {created,id}=due[passSize-1]
  return {at:now+1000,cursor:{created,id}}
 }
 const next=await sql(`
  SELECT count(*) AS policies,MIN(unixepoch((
   SELECT m.created FROM nook_retention_messages m WHERE m.conversation=r.conversation ORDER BY m.created,m.id LIMIT 1
  ),'subsec')*1000+r.days*?) AS at
  FROM nook_channel_retention r JOIN nook_conversations v ON v.id=r.conversation
  WHERE ${authority} AND ${channelScope}`,retentionDay).first<{policies:number;at:number|null}>()
 if(!next?.policies)return {at:null,cursor:null}
 // Revisit idle channels too, so a missed send hint cannot leave expiry unarmed.
 const sweep=now+3_600_000
 const retry=now+(progress?1000:60_000)
 return {at:next.at!==null&&next.at<=now?retry:Math.min(next.at??sweep,sweep),cursor:null}
}
