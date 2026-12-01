import {enqueuePushOutcome} from '../../push/queue'
import {allowedGrant,fullMember} from '../../team/access'
import {fail,text} from '../../family/team-chat/domain'
import {Context} from './context'
import {outcome} from './read'
import {enqueueOutcome} from '../../notify/queue'
import {requestDraftRoster,threadRequestDraft} from './request-draft'
const deadline=(value:any)=>value==null||value===''?null:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))?value:fail(400,'Invalid deadline')
// One current card per commitment: a newer notice for the same outcome closes the recipient's earlier open or snoozed ones.
function closeSuperseded(id:string){return `UPDATE nook_attention SET state='done',snooze_until=NULL WHERE outcome=? AND user=(SELECT CASE WHEN o.status='proposed' THEN o.assignee ELSE o.author END FROM nook_outcomes o WHERE o.id=?) AND state<>'done' AND event_seq<(SELECT max(n.event_seq) FROM nook_attention n WHERE n.outcome=nook_attention.outcome AND n.user=nook_attention.user)`}
function route(c:Context,id:string,conversation:string,version:number){return [c.sql(`INSERT INTO nook_attention SELECT ?||'.'||o.version||'.'||m.user,m.user,o.conversation,v.seq,NULL,o.id,CASE WHEN o.status='proposed' THEN 'commitment-proposal' ELSE 'commitment-update' END,'open',NULL,? FROM nook_outcomes o JOIN nook_conversations v ON v.id=o.conversation JOIN nook_members m ON m.conversation=o.conversation AND m.user=CASE WHEN o.status='proposed' THEN o.assignee ELSE o.author END WHERE o.id=? AND o.kind='commitment' AND m.user<>? AND ${allowedGrant('m.user','m.conversation')}`,id,new Date().toISOString(),id,c.uid),c.sql(closeSuperseded(id),id,id),enqueueOutcome(c,id,version,Date.now()),enqueuePushOutcome(c,id,version,Date.now())]}
export async function createOutcome(c:Context,conversation:string,input:Record<string,any>){
 const id=crypto.randomUUID(),body=text(input.body),kind=input.kind
 if(!['decision','commitment'].includes(kind))fail(400,'Invalid outcome')
 const assignee=kind==='commitment'?text(input.assignee,128):null,source=input.source||null,due=deadline(input.deadline),status=kind==='commitment'?'proposed':'recorded'
 if(source!==null&&typeof source!=='string')fail(400,'Invalid source')
 const conditions=[
  `(? IS NULL OR EXISTS(SELECT 1 FROM nook_members target WHERE conversation=? AND user=? AND ${allowedGrant('target.user','target.conversation')}))`,
  '(? IS NULL OR EXISTS(SELECT 1 FROM nook_messages WHERE id=? AND conversation=? AND deleted=0))',
 ]
 const values:(string|number|null)[]=[assignee,conversation,assignee,source,source,conversation]
 let agreement:string|null=null,agreementVersion:number|null=null
 if(input.draft!==undefined){
  const evidence=input.draft
  if(kind!=='commitment'||!source||!evidence||typeof evidence.thread!=='string'||evidence.thread.length>128||
   typeof evidence.agreement!=='string'||!Number.isSafeInteger(evidence.agreementVersion)||!Number.isSafeInteger(evidence.sourceVersion))fail(400,'Invalid request draft')
  const current=await threadRequestDraft(c,conversation,evidence.thread)??fail(409,'The thread changed. Review the current request draft.')
  if(current.draft.source!==source||current.draft.sourceVersion!==evidence.sourceVersion||
   current.draft.agreement!==evidence.agreement||current.draft.agreementVersion!==evidence.agreementVersion||
   current.draft.assignee!==assignee)fail(409,'The thread changed. Review the current request draft.')
  agreement=current.draft.agreement
  agreementVersion=current.draft.agreementVersion
  // Conversation events and roster changes can both invalidate the evidence.
  conditions.push(`${fullMember('?')} AND EXISTS(SELECT 1 FROM nook_conversations WHERE id=? AND seq=?) AND (${requestDraftRoster('?')})=?`)
  values.push(c.uid,conversation,current.sequence,conversation,current.roster)
 }
 await c.writeBatch([
  ...c.event(conversation,'outcome',id),
  c.sql(`INSERT INTO nook_outcomes(id,conversation,author,assignee,kind,body,source,source_version,version,status,deadline,agreement,agreement_version)
   VALUES(?,?,?,?,?,?,?,(SELECT version FROM nook_messages WHERE id=?),1,?,?,?,?)`,id,conversation,c.uid,assignee,kind,body,source,source,status,due,agreement,agreementVersion),
  c.sql('INSERT INTO nook_outcome_versions VALUES(?,1,?,?,?,?)',id,c.uid,body,status,due),
  ...route(c,id,conversation,1),...c.attribution(id),
 ],conversation,conditions.join(' AND '),values)
 await c.hint()
 return outcome(c,id)
}
export async function reviseOutcome(c:Context,id:string,input:Record<string,any>){if(input.assignee!==undefined||input.conversation!==undefined)fail(400,'Assignee and conversation scope are immutable; cancel and propose a new commitment');const o=await outcome(c,id);if(o.erased)fail(403,'Erased outcomes cannot be changed');if(input.version!==o.version)fail(409,'Outcome changed; reload');let body=o.body,status=o.status,due=o.deadline;
 if(input.action==='cancel'){if(o.author!==c.uid||['cancelled','reported-complete'].includes(o.status))fail(403,'Only author may cancel unfinished outcome');status='cancelled'}
 else if(input.action==='accept'){if(o.kind!=='commitment'||o.assignee!==c.uid||o.status!=='proposed')fail(403,'Only assignee may accept a proposal');status='accepted'}
 else if(input.action==='complete'){if(o.assignee!==c.uid||o.status!=='accepted')fail(403,'Only accepted assignee may report completion');status='reported-complete'}
 else{if(o.author!==c.uid)fail(403,'Only author may revise');if(['cancelled','reported-complete'].includes(o.status))fail(409,'Outcome is terminal');body=text(input.body);if(input.deadline!==undefined)due=deadline(input.deadline);status=o.kind==='commitment'?'proposed':'recorded'}
 const commit=['cancel','accept','complete'].includes(input.action)?c.batch.bind(c):c.writeBatch.bind(c)
 await commit([...c.event(o.conversation,'outcome',id),c.sql('UPDATE nook_outcomes SET body=?,status=?,deadline=?,version=version+1 WHERE id=?',body,status,due,id),c.sql('INSERT INTO nook_outcome_versions VALUES(?,?,?,?,?,?)',id,o.version+1,c.uid,body,status,due),...route(c,id,o.conversation,o.version+1),...c.attribution(id)],o.conversation,'EXISTS(SELECT 1 FROM nook_outcomes WHERE id=? AND version=? AND status=? AND author=? AND assignee IS ?)',[id,o.version,o.status,o.author,o.assignee]);await c.hint();return outcome(c,id)
}
