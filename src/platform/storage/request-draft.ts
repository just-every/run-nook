import {explicitlyAgrees,namedAsk,type RequestDraft} from '../../family/team-chat/request-draft'
import {allowedGrant,fullMember} from '../../team/access'
import {channelWritable} from '../../team/channel-policy'
import type {Context} from './context'

type Passage={id:string;author:string;body:string;version:number;submitted:number;seq:number;editedAfterReply:number}
type Member={id:string;name:string}

export const requestDraftRoster=(conversation:string)=>`SELECT json_group_array(json_object('id',id,'name',name)) FROM (
 SELECT m.user AS id,o.display_name AS name FROM nook_members m JOIN oa_operators o ON o.id=m.user
 WHERE m.conversation=${conversation} AND ${allowedGrant('m.user','m.conversation')} ORDER BY m.user
)`

export async function threadRequestDraft(c:Context,conversation:string,thread:string) {
 const passages=await c.rows<Passage>(`WITH recent AS (
   SELECT id,parent,author,CASE WHEN deleted=0 AND erased=0 THEN body ELSE '' END AS body,version,sequence
   FROM nook_message_history WHERE conversation=? AND parent=? ORDER BY sequence DESC LIMIT 50
  ), thread AS (
   SELECT id,parent,author,body,version,sequence FROM nook_messages
   WHERE conversation=? AND id=? AND parent IS NULL AND deleted=0
  ), passages AS (
   SELECT * FROM recent UNION ALL SELECT * FROM thread WHERE (SELECT count(*) FROM recent)<50
  ), adjacent AS (
   SELECT *,lead(sequence) OVER (ORDER BY sequence) AS next_reply FROM passages
  )
  SELECT p.id,p.author,CASE WHEN length(p.body)<=8200 THEN p.body ELSE '' END AS body,p.version,v.seq,
   EXISTS(SELECT 1 FROM nook_outcomes o WHERE o.conversation=v.id AND o.source=p.id AND o.agreement_version IS NOT NULL) AS submitted,
   CASE WHEN p.version>1 THEN EXISTS(
    SELECT 1 FROM nook_events e WHERE e.conversation=v.id AND e.seq>p.next_reply AND e.kind='edit' AND e.object=p.id
   ) ELSE 0 END AS editedAfterReply
  FROM adjacent p JOIN nook_conversations v ON v.id=?
  WHERE EXISTS(SELECT 1 FROM thread) AND ${fullMember('?')} AND ${channelWritable('v.id')}
  ORDER BY p.sequence`,[conversation,thread,conversation,thread,conversation,c.uid],conversation)
 const candidates=passages.slice(0,-1).flatMap((ask,index)=>{
  const request=ask.submitted||ask.editedAfterReply?null:namedAsk(ask.body),reply=passages[index+1]
  return request&&reply.author!==ask.author&&explicitlyAgrees(reply.body,request.task,request.body)?[{request,ask,reply}]:[]
 })
 if(!candidates.length)return null
 const roster=(await c.one<{roster:string}>(`SELECT (${requestDraftRoster('?')}) AS roster`,[conversation],conversation))?.roster??'[]'
 const members:Member[]=JSON.parse(roster)
 for(const {request,ask,reply} of candidates.reverse()){
  const name=request.name.toLowerCase()
  const named=members.filter(member=>member.name.toLowerCase()===name||member.name.toLowerCase().split(/\s+/u)[0]===name)
  if(named.length!==1||named[0].id!==reply.author||!members.some(member=>member.id===ask.author)||
   passages.slice(passages.indexOf(reply)+1).some(later=>later.author===reply.author))continue
  const draft:RequestDraft={source:ask.id,sourceVersion:ask.version,agreement:reply.id,agreementVersion:reply.version,
   assignee:reply.author,assigneeName:named[0].name,body:request.body,deadline:request.deadline}
  return {draft,sequence:ask.seq,roster}
 }
 return null
}
