import {sealChoices,readChoices} from './poll-custody'
import {fail} from '../family/team-chat/domain'
import type {Context} from '../platform/storage/context'
import {send} from '../platform/storage/messages'
import {channelManagement} from './channel-policy'
import {savedId} from './saved-policy'
import {POLL_OPTIONS_MAX} from './poll-limits'

export const POLL_QUESTION_MAX=500,POLL_LABEL_MAX=120
type Spec={question:string;options:string[];multiple:boolean;anonymous:boolean;closes:number|null}
const object=(value:unknown)=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:fail(400,'Expected a JSON object')

/** Exact JSON: {question,options:[2..20 labels],multiple,anonymous,closes:epoch ms|null,intent}. */
export function pollSpec(value:unknown):Spec&{intent:string}{
 const input=object(value)
 if(Object.keys(input).some(key=>!['question','options','multiple','anonymous','closes','intent'].includes(key)))fail(400,'Unexpected poll field')
 const question=typeof input.question==='string'?input.question.trim():''
 if(!question||question.length>POLL_QUESTION_MAX)fail(400,`Ask a question of up to ${POLL_QUESTION_MAX} characters`)
 if(!Array.isArray(input.options)||input.options.length<2||input.options.length>POLL_OPTIONS_MAX)fail(400,`A poll has 2 to ${POLL_OPTIONS_MAX} options`)
 const options=(input.options as unknown[]).map(option=>typeof option==='string'?option.trim():'')
 if(options.some(label=>!label||label.length>POLL_LABEL_MAX))fail(400,`Each option is 1 to ${POLL_LABEL_MAX} characters`)
 if(new Set(options.map(label=>label.toLowerCase())).size!==options.length)fail(400,'Options must be different')
 if(typeof input.multiple!=='boolean'||typeof input.anonymous!=='boolean')fail(400,'Specify the choice and vote visibility settings')
 const closes=input.closes??null
 if(closes!==null&&(!Number.isSafeInteger(closes)||(closes as number)<=Date.now()||(closes as number)>8.64e15))fail(400,'Choose a future close time')
 if(typeof input.intent!=='string'||!input.intent||input.intent.length>128)fail(400,'Invalid intent')
 return {question,options,multiple:input.multiple as boolean,anonymous:input.anonymous as boolean,closes:closes as number|null,intent:input.intent as string}
}

/** The poll is its question message: one posting-fenced batch writes the message and the poll, so a poll appears only where the person may post. */
export async function createPoll(c:Context,conversation:string,input:unknown){
 const {intent,...spec}=pollSpec(input),now=Date.now()
 const message=await send(c,conversation,{body:spec.question,intent},{
  statements:mid=>[
   c.sql('INSERT INTO nook_polls(message,conversation,creator,multiple,anonymous,closes,created) VALUES(?,?,?,?,?,?,?)',mid,conversation,c.uid,+spec.multiple,+spec.anonymous,spec.closes,now),
   ...spec.options.map((label,index)=>c.sql('INSERT INTO nook_poll_options(message,position,label) VALUES(?,?,?)',mid,index+1,label)),
  ],
 })
 // Check the committed poll, including when send resolves a concurrent retry.
 const stored=await c.one('SELECT multiple,anonymous,closes,(SELECT json_group_array(label) FROM (SELECT label FROM nook_poll_options WHERE message=p.message ORDER BY position)) AS options FROM nook_polls p WHERE message=?',[message.id],conversation)
 if(!stored||stored.multiple!==+spec.multiple||stored.anonymous!==+spec.anonymous||stored.closes!==spec.closes||stored.options!==JSON.stringify(spec.options))fail(409,'Intent payload changed')
 return message
}

const openFence=`EXISTS(SELECT 1 FROM nook_polls WHERE message=? AND closed_at IS NULL AND (closes IS NULL OR closes>?))`
// A vote moves the conversation frontier so every open tab refreshes its counts. The event names no actor: an anonymous poll must not reveal who voted.
const pollEvent=(c:Context,conversation:string,message:string)=>[c.sql('UPDATE nook_conversations SET seq=seq+1 WHERE id=?',conversation),c.sql("INSERT INTO nook_events SELECT id,seq,'poll',?,NULL FROM nook_conversations WHERE id=?",message,conversation)]
async function find(c:Context,value:unknown){
 const message=savedId(value),poll=await c.one('SELECT message,conversation,creator,multiple,anonymous,closes,closed_at,created,voters FROM nook_polls WHERE message=?',[message])
 if(!poll)fail(404,'Poll unavailable')
 await c.check(poll.conversation)
 return poll
}
const isOpen=(poll:{closes:number|null;closed_at:number|null})=>poll.closed_at===null&&(poll.closes===null||poll.closes>Date.now())
const ballotStorage=(anonymous:boolean)=>anonymous
 ? {table:'nook_poll_votes',column:'sealed'}
 : {table:'nook_poll_named_votes',column:'choices'}

/** One membership-fenced snapshot of counts, named voters and the caller's own ballot. */
export async function readPoll(c:Context,value:unknown){
 const poll=await find(c,value),conversation=poll.conversation as string,message=poll.message as string
 const anonymous=!!poll.anonymous,{table,column}=ballotStorage(anonymous)
 const snapshot=await c.one(`SELECT p.multiple,p.closes,p.closed_at,p.voters,m.body,
  (p.creator=? OR ${channelManagement('?','?')}) AS can_close,
  (SELECT ${column} FROM ${table} WHERE message=p.message AND voter=?) AS mine,
  (SELECT json_group_array(json(CASE WHEN p.anonymous=1 THEN json_object('position',o.position,'label',o.label,'count',o.count)
   ELSE json_object('position',o.position,'label',o.label,'count',o.count,'voters',json((
    SELECT json_group_array(json_object('id',voter,'name',name)) FROM (
     SELECT v.voter,a.name FROM nook_poll_named_votes v JOIN nook_actor_history a ON a.id=v.voter
     WHERE v.message=p.message AND o.position IN (SELECT value FROM json_each(v.choices))
     ORDER BY a.name COLLATE NOCASE,v.voter
    )
   ))) END)) FROM (SELECT position,label,count FROM nook_poll_options WHERE message=p.message ORDER BY position) o) AS options
  FROM nook_polls p JOIN nook_messages m ON m.id=p.message AND m.conversation=p.conversation AND m.deleted=0
  WHERE p.message=? AND p.conversation=?`,[c.uid,c.uid,conversation,c.uid,message,conversation],conversation)
 if(!snapshot)fail(404,'Poll unavailable')
 const open=isOpen(snapshot)
 const mine=snapshot.mine===null?[]:anonymous?await readChoices(snapshot.mine,c.env.SESSION_SECRET,message,c.uid):JSON.parse(snapshot.mine)
 return {message,question:snapshot.body,multiple:!!snapshot.multiple,anonymous,closes:snapshot.closes,closedAt:snapshot.closed_at,open,voters:snapshot.voters,
  options:JSON.parse(snapshot.options),mine,canClose:open&&!!snapshot.can_close}
}

/** Exact JSON: {choices:[positions]}. The member's whole vote set is replaced until the poll closes; an empty set withdraws it. */
export async function vote(c:Context,value:unknown,input:unknown){
 const body=object(input)
 if(Object.keys(body).some(key=>key!=='choices')||!Array.isArray(body.choices)||body.choices.length>POLL_OPTIONS_MAX||body.choices.some(x=>!Number.isSafeInteger(x)||(x as number)<1||(x as number)>POLL_OPTIONS_MAX)||new Set(body.choices).size!==body.choices.length)fail(400,'Choose options by their position')
 const choices=body.choices as number[],poll=await find(c,value),conversation=poll.conversation as string,message=poll.message as string
 if(!poll.multiple&&choices.length>1)fail(400,'This poll takes one choice')
 if(!isOpen(poll))fail(409,'This poll is closed')
 const known=await c.one('SELECT count(*) AS n FROM nook_poll_options WHERE message=? AND position IN (SELECT value FROM json_each(?))',[message,JSON.stringify(choices)],conversation)
 if(known!.n!==choices.length)fail(400,'Unknown option')
 const anonymous=!!poll.anonymous,{table,column}=ballotStorage(anonymous),encoded=JSON.stringify(choices)
 const previous=await c.one<{ballot:string}>(`SELECT ${column} AS ballot FROM ${table} WHERE message=? AND voter=?`,[message,c.uid],conversation)
 const old=previous?(anonymous?await readChoices(previous.ballot,c.env.SESSION_SECRET,message,c.uid):JSON.parse(previous.ballot)):[]
 const now=Date.now(),fence=`${openFence} AND (SELECT count(*) FROM nook_poll_options WHERE message=? AND position IN (SELECT value FROM json_each(?)))=? AND (SELECT ${column} FROM ${table} WHERE message=? AND voter=?) IS ?`
 const ballot=choices.length===0?[]:anonymous
  ? [c.sql('INSERT INTO nook_poll_votes VALUES(?,?,?,?,?)',message,conversation,c.uid,await sealChoices(choices,c.env.SESSION_SECRET,message,c.uid),now)]
  : [c.sql('INSERT INTO nook_poll_named_votes VALUES(?,?,?,?)',message,c.uid,encoded,now)]
 await c.writeBatch([
  ...pollEvent(c,conversation,message),
  c.sql('UPDATE nook_poll_options SET count=count+CASE WHEN position IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END-CASE WHEN position IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END WHERE message=?',encoded,JSON.stringify(old),message),
  c.sql('UPDATE nook_polls SET voters=voters+? WHERE message=?',Number(choices.length>0)-Number(old.length>0),message),
  c.sql(`DELETE FROM ${table} WHERE message=? AND voter=?`,message,c.uid),
  ...ballot,
 ],conversation,fence,[message,now,message,encoded,choices.length,message,c.uid,previous?.ballot??null])
 await c.hint()
 return readPoll(c,message)
}

/** The poll's creator, the channel manager and owners and admins may close it early; closing is final and counts stay. */
export async function closePoll(c:Context,value:unknown,input:unknown){
 if(Object.keys(object(input)).length)fail(400,'Unexpected field')
 const poll=await find(c,value),conversation=poll.conversation as string,message=poll.message as string
 if(!isOpen(poll))fail(409,'This poll is already closed')
 const allowed=poll.creator===c.uid||await c.one(`SELECT 1 WHERE ${channelManagement('?','?')}`,[c.uid,conversation],conversation)
 if(!allowed)fail(403,'Only the poll creator or a channel manager can close this poll')
 const now=Date.now()
 await c.writeBatch([
  ...pollEvent(c,conversation,message),
  c.sql('UPDATE nook_polls SET closed_at=?,closed_by=? WHERE message=? AND closed_at IS NULL',now,c.uid,message),
 ],conversation,`${openFence} AND (EXISTS(SELECT 1 FROM nook_polls WHERE message=? AND creator=?) OR ${channelManagement('?','?')})`,[message,now,message,c.uid,c.uid,conversation])
 await c.hint()
 return readPoll(c,message)
}
