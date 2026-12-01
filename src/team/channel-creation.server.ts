import {fail,text} from '../family/team-chat/domain'
import type {Context} from '../platform/storage/context'
import {fullMember} from './access'
import {creationAllowed} from './workspace-policy.server'

export async function createConversation(c:Context,input:Record<string,any>){
 if(!await c.one(`SELECT 1 WHERE ${fullMember('?')}`,[c.uid]))fail(403,'Guests cannot create conversations')
 const name=text(input.name,80),kind=input.kind??'channel'
 if(!['channel','private','dm'].includes(kind)||input.participants!==undefined&&(!Array.isArray(input.participants)||input.participants.some((v:any)=>typeof v!=='string')))fail(400,'Invalid conversation')
 const members=[...new Set<string>([c.uid,...(input.participants??[])])]
 if(members.length>(kind==='dm'?50:1000)||kind==='dm'&&members.length<2)fail(400,'Invalid participants')
 const policy=creationAllowed('?',kind)
 if(!await c.one(`SELECT 1 WHERE ${policy}`,[c.uid]))fail(403,'Workspace channel policy does not allow you to create this channel type')
 const id=crypto.randomUUID(),roster=JSON.stringify(members)
 await c.batch([
  c.sql('INSERT INTO nook_conversations(id,name,kind,owner) VALUES(?,?,?,?)',id,name,kind,c.uid),
  c.sql('INSERT INTO nook_members SELECT ?,value FROM json_each(?)',id,roster),
  ...(kind==='dm'?[c.sql('INSERT INTO nook_dm_roster SELECT ?,value FROM json_each(?)',id,roster)]:[]),
  ...c.attribution(id),
 ],undefined,`${policy} AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=j.value AND o.status='active' AND ${fullMember('o.id')}))`,[c.uid,roster])
 await c.hint()
 return {id,name,kind,owner:c.uid,seq:0,version:1,manager:kind==='dm'?null:c.uid,topic:'',archived:false}
}
