import {fail} from '../family/team-chat/domain'
import {reactionEmojis as emojis} from '../family/team-chat/reaction-workflows'
import {Context} from '../platform/storage/context'
import {queueReactionRequest} from '../reaction-workflows/queue'
// The visible message window shares one bounded reaction projection. Actor
// continuation still uses the ordinary, currently authorized public endpoint.
export async function messageReactions(c:Context,conversation:string,ids:string[]){
 if(!ids.length)return {} as Record<string,any[]>
 const rows=await c.rows(`SELECT r.message,r.emoji,count(*) AS count,max(r.user=?) AS mine,
 (SELECT json_group_array(json_object('id',a.id,'name',a.name)) FROM (SELECT actor.id,actor.name FROM nook_reactions part JOIN nook_actors actor ON actor.id=part.user WHERE part.message=r.message AND part.emoji=r.emoji ORDER BY part.user LIMIT 50) a) AS actors
 FROM nook_reactions r JOIN nook_messages m ON m.id=r.message WHERE m.conversation=? AND m.id IN (SELECT value FROM json_each(?)) GROUP BY r.message,r.emoji`,[c.uid,conversation,JSON.stringify(ids)],conversation)
 const result:Record<string,any[]>={}
 for(const {message,actors:encoded,...row} of rows){const actors=JSON.parse(encoded);(result[message]??=[]).push({...row,mine:!!row.mine,actors,cursor:row.count>50?actors.at(-1).id:null})}
 return result
}
export async function reactionActors(c:Context,id:string,emoji:string,after=''){
 if(!emojis.includes(emoji as typeof emojis[number])||after.length>128)fail(400,'Invalid reaction page')
 const message=await c.one('SELECT conversation FROM nook_messages WHERE id=?',[id]);if(!message)fail(404,'Native message unavailable');await c.check(message.conversation)
 const rows=await c.rows('SELECT r.user AS id,a.name FROM nook_reactions r JOIN nook_actors a ON a.id=r.user WHERE r.message=? AND r.emoji=? AND r.user>? ORDER BY r.user LIMIT 51',[id,emoji,after],message.conversation)
 return {actors:rows.slice(0,50),cursor:rows.length>50?rows[49].id:null}
}
export async function reactions(c:Context,id:string){
 const message=await c.one('SELECT id,conversation,deleted FROM nook_messages WHERE id=?',[id]);
 if(!message)fail(404,'Native message unavailable; imported history is immutable')
 await c.check(message.conversation)
 const counts=await c.rows('SELECT emoji,count(*) AS count,max(CASE WHEN user=? THEN 1 ELSE 0 END) AS mine FROM nook_reactions WHERE message=? GROUP BY emoji',[c.uid,id],message.conversation)
 const result=[]
 for(const count of counts){const page=await reactionActors(c,id,count.emoji);result.push({...count,mine:!!count.mine,...page})}
 return result
}
export async function react(c:Context,id:string,input:Record<string,any>){
 if(!emojis.includes(input.emoji)||typeof input.add!=='boolean')fail(400,'Choose an available reaction and add or remove')
 const m=await c.one('SELECT conversation,deleted FROM nook_messages WHERE id=?',[id]);if(!m)fail(404,'Native message unavailable; imported history is immutable')
 // Event production is driven by actual row changes in this same transaction.
 // Exact add/remove retries are no-ops, including their replay frontier.
 const exists=`EXISTS(SELECT 1 FROM nook_reactions WHERE message=? AND user=? AND emoji=?)`
 await c.writeBatch([
  c.sql(`UPDATE nook_conversations SET seq=seq+1 WHERE id=? AND ${input.add?'NOT ':''}${exists}`,m.conversation,id,c.uid,input.emoji),
  c.sql(`INSERT INTO nook_events SELECT id,seq,'reaction',?,? FROM nook_conversations WHERE id=? AND ${input.add?'NOT ':''}${exists}`,id,c.uid,m.conversation,id,c.uid,input.emoji),
  ...(input.add?[queueReactionRequest(c,m.conversation,id,input.emoji)]:[]),
  input.add?c.sql('INSERT OR IGNORE INTO nook_reactions VALUES(?,?,?,?)',id,c.uid,input.emoji,new Date().toISOString()):c.sql('DELETE FROM nook_reactions WHERE message=? AND user=? AND emoji=?',id,c.uid,input.emoji)
 ],m.conversation,'EXISTS(SELECT 1 FROM nook_messages WHERE id=? AND deleted=0)',[id]);
 await c.hint();return reactions(c,id)
}
