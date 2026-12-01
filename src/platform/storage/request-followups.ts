import {fail} from '../../family/team-chat/domain'
import {localDate} from '../../profiles/expiry'
import {occurrenceAt} from '../../scheduled/time.mjs'
import {conversationAccess,type Context} from './context'

export const requestFollowupPrefix='request-due:'
export const datedRequest=`o.kind='commitment' AND o.status IN ('proposed','accepted') AND o.deadline IS NOT NULL`
export const requestFollowupChoices='LEFT JOIN nook_request_followups f ON f.outcome=o.id AND f.version=o.version'
export const proposalNotice=(outcome:string,assignee:string,conversation:string)=>`outcome=${outcome} AND user=${assignee} AND conversation=${conversation} AND reason='commitment-proposal'`

export function closeProposalNotice(c:Context,outcome:string,assignee:string,conversation:string){
 return c.sql(`UPDATE nook_attention SET state='done',snooze_until=NULL WHERE ${proposalNotice('?','?','?')} AND state<>'done'`,outcome,assignee,conversation)
}

export async function requestDay(c:Context,now:number,assignee=c.uid,conversation?:string){
 const zone=(await c.one<{zone:string}>('SELECT zone FROM nook_profiles WHERE user=?',[assignee],conversation))?.zone??'UTC'
 return {today:localDate(now,zone),zone}
}

export async function requestFollowupWake(c:Context,now:number,today:string,zone:string){
 const wake=await c.one<{deadline:string|null;snooze:number|null}>(`SELECT
  MIN(CASE WHEN o.deadline>=? THEN date(o.deadline,'+1 day') END) AS deadline,
  MIN(CASE WHEN o.deadline<? AND f.snooze_until>? THEN f.snooze_until END) AS snooze
  FROM nook_outcomes o ${requestFollowupChoices}
  WHERE o.assignee=? AND ${datedRequest} AND ${conversationAccess('o.conversation','o.assignee')}`, [today,today,now,c.uid])
 if(!wake?.deadline)return [wake?.snooze??null]
 // Recheck distant deadlines before the browser timer's delay limit.
 const timerLimit=now+24*86400000
 const due=wake.deadline>localDate(timerLimit,zone)?timerLimit:occurrenceAt(wake.deadline+'T00:00',zone)
 return [due,wake.snooze]
}

export async function actOnRequestFollowup(c:Context,key:string,input:Record<string,unknown>){
 const separator=key.lastIndexOf(':'),id=key.slice(0,separator),version=Number(key.slice(separator+1))
 if(separator<1||!Number.isSafeInteger(version)||version<1||key!==`${id}:${version}`)fail(404,'Request follow-up unavailable')
 if(input.action!=='done'&&input.action!=='snooze')fail(400,'Choose done or snooze')
 const now=Date.now(),until=input.action==='snooze'?Number(input.until):null
 if(until!==null&&(!Number.isSafeInteger(input.until)||until<=now||until>now+7*86400000))fail(400,'Choose a future time within seven days')
 const {today}=await requestDay(c,now)
 const current=`FROM nook_outcomes o WHERE o.id=? AND o.version=? AND o.assignee=? AND ${datedRequest} AND o.deadline<?`
 const values=[id,version,c.uid,today]
 const source=await c.one<{conversation:string}>(`SELECT o.conversation ${current} AND ${conversationAccess('o.conversation','o.assignee')}`,values)
 if(!source)return fail(404,'Request follow-up unavailable')
 await c.batch([
  c.sql(`INSERT INTO nook_request_followups(outcome,version,snooze_until) VALUES(?,?,?)
   ON CONFLICT(outcome) DO UPDATE SET version=excluded.version,snooze_until=excluded.snooze_until`,id,version,until),
  // The overdue card takes over triage from the original proposal notice.
  closeProposalNotice(c,id,c.uid,source.conversation),
 ],
  source.conversation,`EXISTS(SELECT 1 ${current} AND o.conversation=?)`,[...values,source.conversation])
 await c.hint()
 return {ok:true}
}
