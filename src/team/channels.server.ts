import {channelCategoryColumn} from './channel-category'
import {fail,text} from '../family/team-chat/domain'
import {Context} from '../platform/storage/context'
import {fullMember} from './access'
export async function browseChannels(c:Context,after='',q='',limit=50){
 if(after.length>128||q.length>200||!Number.isSafeInteger(limit)||limit<1||limit>1000)fail(400,'Invalid channel cursor')
 const mode=await c.one('SELECT mode FROM nook_access WHERE user=?',[c.uid]);if(mode?.mode!=='member')fail(403,'Channel discovery is available to workspace members')
 const category=channelCategoryColumn('nook_conversations.id')
 const rows=await c.rows(`SELECT id,name,COALESCE((SELECT description FROM nook_channel_descriptions WHERE conversation=nook_conversations.id),'') AS description,${category} AS category,COALESCE((SELECT archived FROM nook_channel_settings WHERE conversation=nook_conversations.id),0) AS archived FROM nook_conversations WHERE kind='channel' AND id>? AND (instr(lower(name),lower(?))>0 OR instr(lower(${category}),lower(?))>0) AND NOT EXISTS(SELECT 1 FROM nook_members WHERE conversation=nook_conversations.id AND user=?) AND ${fullMember('?')} ORDER BY id LIMIT ?`,[after,q,q,c.uid,c.uid,limit+1]);
 return {items:rows.slice(0,limit),cursor:rows.length>limit?rows[limit-1].id:null,hasMore:rows.length>limit}
}
export async function joinChannel(c:Context,id:string){
 text(id,128)
 if((await c.one('SELECT mode FROM nook_access WHERE user=?',[c.uid]))?.mode!=='member')fail(403,'Channel joining is available to workspace members')
 if(!await c.one("SELECT id FROM nook_conversations WHERE id=? AND kind='channel'",[id]))fail(404,'Public channel unavailable')
 await c.batch([
  c.sql("UPDATE nook_conversations SET seq=seq+1 WHERE id=? AND NOT EXISTS(SELECT 1 FROM nook_members WHERE conversation=? AND user=?)",id,id,c.uid),
  c.sql("INSERT INTO nook_events SELECT id,seq,'membership',?,? FROM nook_conversations WHERE id=? AND NOT EXISTS(SELECT 1 FROM nook_members WHERE conversation=? AND user=?)",c.uid,c.uid,id,id,c.uid),
  c.sql('INSERT OR IGNORE INTO nook_members VALUES(?,?)',id,c.uid)
 ],undefined,`${fullMember('?')} AND EXISTS(SELECT 1 FROM nook_conversations WHERE id=? AND kind='channel') AND (EXISTS(SELECT 1 FROM nook_members WHERE conversation=? AND user=?) OR (SELECT count(*) FROM nook_members WHERE conversation=?)<1000)`,[c.uid,id,id,c.uid,id]);
 await c.hint();return {id,joined:true,history:'full'}
}
