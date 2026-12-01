import {retentionDay} from '../../family/team-chat/retention'
import {authority,type StorageBindings} from '../../platform/storage/context'
import {eraseNoteRows} from '../../notes/erasure'
import {fenceService,type ErasureStorage} from './portability'
import {retainedBodyStatements} from './retained-bodies'
import {messages} from './statements'

type DueMessage={id:string;conversation:string;version:number;retained:number;policyVersion:number}
const cutoff=`strftime('%Y-%m-%dT%H:%M:%fZ',(?-r.days*?)/1000.0,'unixepoch')`
const channelScope="r.days IS NOT NULL AND v.kind IN ('private','channel')"
const copies=`WITH RECURSIVE copies(id) AS (
 SELECT ? UNION SELECT f.message FROM nook_forwards f JOIN copies c ON c.id=f.source
) SELECT id FROM copies`

async function expire(storage:ErasureStorage,message:DueMessage,now:number){
 const f=await fenceService(storage),guard=crypto.randomUUID(),operation=crypto.randomUUID()
 const [channel]=await storage.rows<{seq:number}>('SELECT seq FROM nook_conversations WHERE id=?',[message.conversation])
 if(!channel)return
 const copyIds=await storage.rows<{id:string}>(copies,[message.id])
 const ids=JSON.stringify(copyIds.map(row=>row.id).sort())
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
    WHERE m.id=? AND v.id=? AND m.version=? AND m.retained=? AND r.version=? AND v.seq=?
    AND ${channelScope} AND m.created<=${cutoff})
    AND (SELECT json_group_array(id) FROM (SELECT id FROM (${copies}) ORDER BY id))=?
    THEN 1 ELSE 0 END)`,guard,message.id,message.conversation,message.version,message.retained,message.policyVersion,channel.seq,
    now,retentionDay,message.id,ids),
   ...(await f.invalidate()).concat(erasure).map(s=>sql(s.sql,...s.params)),
   sql('DELETE FROM nook_guard WHERE id=?',guard),
  ])
 }catch(error){
  if(!String(error).includes('CHECK constraint failed: ok=1'))throw error
 }
}

export async function drainRetention(env:StorageBindings,now=Date.now()):Promise<number|null>{
 const {DB:db}=env
 const sql=(query:string,...values:unknown[])=>db.prepare(query).bind(...values)
 const storage:ErasureStorage={db,env,sql,rows:async<T>(query:string,values:unknown[]=[]) => (await sql(query,...values).all<T>()).results}
 const due=await storage.rows<DueMessage>(`
  SELECT m.id,m.conversation,m.version,m.retained,r.version AS policyVersion
  FROM nook_channel_retention r JOIN nook_conversations v ON v.id=r.conversation
  JOIN nook_retention_messages m ON m.conversation=r.conversation
  WHERE ${authority} AND ${channelScope} AND m.created<=${cutoff}
  ORDER BY m.created,m.id LIMIT 8`,[now,retentionDay])
 let retry=false
 for(const message of due){
  try{await expire(storage,message,now)}catch{console.error('Channel message expiry failed');retry=true}
 }
 const next=await sql(`
  SELECT count(*) AS policies,MIN(unixepoch((
   SELECT m.created FROM nook_retention_messages m WHERE m.conversation=r.conversation ORDER BY m.created,m.id LIMIT 1
  ),'subsec')*1000+r.days*?) AS at
  FROM nook_channel_retention r JOIN nook_conversations v ON v.id=r.conversation
  WHERE ${authority} AND ${channelScope}`,retentionDay).first<{policies:number;at:number|null}>()
 if(!next?.policies)return null
 // Revisit idle channels too, so a missed send hint cannot leave expiry unarmed.
 const sweep=now+3_600_000
 return retry?now+60_000:Math.min(next.at??sweep,sweep)
}
