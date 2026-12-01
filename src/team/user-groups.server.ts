import type {Context} from '../platform/storage/context'
import {fail} from '../family/team-chat/domain'
import {isGroupHandle} from '../family/team-chat/user-group-handles.mjs'
import type {GroupAudience} from '../family/team-chat/user-groups'
import {allowedGrant,fullMember,productAccess} from './access'

const owner=(user:string)=>`EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=${user} AND o.role='owner' AND o.status='active' AND ${fullMember('o.id')})`
export const groupMentionChannel=(conversation:string)=>`EXISTS(SELECT 1 FROM nook_conversations gch WHERE gch.id=${conversation} AND gch.kind<>'dm')`
export const groupRecipient=(handles:string,user:string)=>`EXISTS(SELECT 1 FROM nook_user_group_members gm JOIN json_each(${handles}) gh ON gh.value=gm.handle WHERE gm.user=${user})`

export async function userGroups(c:Context){
 const result=await c.one<{groups:string}>(`
  SELECT (SELECT json_group_array(json_object('handle',g.handle,
   'members',json((SELECT json_group_array(gm.user ORDER BY gm.user) FROM nook_user_group_members gm WHERE gm.handle=g.handle)),
   'memberNames',json((SELECT json_group_object(gm.user,a.name) FROM nook_user_group_members gm JOIN nook_actors a ON a.id=gm.user WHERE gm.handle=g.handle))
  ) ORDER BY g.handle) FROM nook_user_groups g) AS groups WHERE ${owner('?')}`,[c.uid])
 if(!result)return fail(403,'Only owners can manage user groups')
 return JSON.parse(result.groups) as {handle:string;members:string[];memberNames:Record<string,string>}[]
}

export async function createUserGroup(c:Context,input:Record<string,unknown>){
 if(!await c.one(`SELECT 1 WHERE ${owner('?')}`,[c.uid]))fail(403,'Only owners can manage user groups')
 const {handle,members}=input
 if(!isGroupHandle(handle))return fail(400,'Use a group handle of up to 32 lowercase letters, numbers or hyphens, starting with a letter and ending with a letter or number. Channel-wide mentions are reserved.')
 if(!Array.isArray(members)||!members.length||members.length>1000||members.some(id=>typeof id!=='string')||new Set(members).size!==members.length)return fail(400,'Choose 1 to 1,000 distinct active people')
 const memberList=JSON.stringify(members)
 const activeMembers=`NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=j.value AND o.status='active' AND ${productAccess('o.id')}))`
 if(!await c.one(`SELECT 1 WHERE ${activeMembers}`,[memberList]))fail(400,'Choose active people with workspace access')
 if(await c.one('SELECT 1 FROM nook_user_groups WHERE handle=?',[handle]))fail(409,'That group handle is already in use')
 await c.batch([
  c.sql('INSERT INTO nook_user_groups(handle) VALUES(?)',handle),
  c.sql('INSERT INTO nook_user_group_members(handle,user) SELECT ?,value FROM json_each(?)',handle,memberList),
  c.sql("INSERT INTO nook_audit VALUES(?,?,'user-group-create',?,'team.groups',?,1,'User group created','confirmed',?)",crypto.randomUUID(),c.uid,Date.now(),handle,members.length),
 ],undefined,`${owner('?')} AND ${activeMembers}`,[c.uid,memberList])
 return {handle,members:members as string[]}
}

export async function channelGroupAudience(c:Context,conversation:string):Promise<GroupAudience[]>{
 const rows=await c.rows<{handle:string;recipients:string}>(`
  SELECT handle,json_group_array(json_object('id',id,'name',name) ORDER BY name COLLATE NOCASE,id) AS recipients
  FROM (
   SELECT gm.handle,o.id,o.display_name AS name
   FROM nook_members m JOIN nook_user_group_members gm ON gm.user=m.user
   JOIN oa_operators o ON o.id=m.user
   WHERE m.conversation=? AND m.user<>? AND ${groupMentionChannel('m.conversation')} AND ${allowedGrant('m.user','m.conversation')}
  ) GROUP BY handle ORDER BY handle`,[conversation,c.uid],conversation)
 return rows.map(row=>({handle:row.handle,recipients:JSON.parse(row.recipients)}))
}
