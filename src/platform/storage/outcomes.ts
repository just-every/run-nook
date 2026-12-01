import {enqueuePushOutcome} from '../../push/queue'
import {allowedGrant} from '../../team/access'
import {fail,text} from '../../family/team-chat/domain'
import {Context,conversationEvent} from './context'
import {outcome} from './read'
import {enqueueOutcome} from '../../notify/queue'
import {closeProposalNotice,requestDay} from './request-followups'
import {decisionEvidenceFence} from '../../notes/decision-review'
import {noteId} from '../../notes/input'
const deadline=(value:any)=>value==null||value===''?null:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))?value:fail(400,'Invalid deadline')
// One current card per commitment: a newer notice for the same outcome closes the recipient's earlier open or snoozed ones.
function closeSuperseded(id:string){return `UPDATE nook_attention SET state='done',snooze_until=NULL WHERE outcome=? AND user=(SELECT CASE WHEN o.status='proposed' THEN o.assignee ELSE o.author END FROM nook_outcomes o WHERE o.id=?) AND state<>'done' AND event_seq<(SELECT max(n.event_seq) FROM nook_attention n WHERE n.outcome=nook_attention.outcome AND n.user=nook_attention.user)`}
type OutcomeWriter=Pick<Context,'uid'|'sql'>
function route(c:OutcomeWriter,id:string,version:number,notifySelf=false){return [c.sql(`INSERT INTO nook_attention SELECT ?||'.'||o.version||'.'||m.user,m.user,o.conversation,v.seq,NULL,o.id,CASE WHEN o.status='proposed' THEN 'commitment-proposal' ELSE 'commitment-update' END,'open',NULL,? FROM nook_outcomes o JOIN nook_conversations v ON v.id=o.conversation JOIN nook_members m ON m.conversation=o.conversation AND m.user=CASE WHEN o.status='proposed' THEN o.assignee ELSE o.author END WHERE o.id=? AND o.kind='commitment' AND (? OR m.user<>?) AND ${allowedGrant('m.user','m.conversation')}`,id,new Date().toISOString(),id,Number(notifySelf),c.uid),c.sql(closeSuperseded(id),id,id),enqueueOutcome(c,id,version,Date.now()),enqueuePushOutcome(c,id,version,Date.now())]}
export function newOutcomeStatements(c:OutcomeWriter,{id,conversation,kind,body,assignee,source,due,notifySelf=false}:{id:string;conversation:string;kind:string;body:string;assignee:string|null;source:string|null;due:string|null;notifySelf?:boolean}){
 const status=kind==='commitment'?'proposed':'recorded'
 return [
  ...conversationEvent(c,conversation,'outcome',id),
  c.sql('INSERT INTO nook_outcomes VALUES(?,?,?,?,?,?,?,(SELECT version FROM nook_messages WHERE id=?),1,?,?)',id,conversation,c.uid,assignee,kind,body,source,source,status,due),
  c.sql('INSERT INTO nook_outcome_versions VALUES(?,1,?,?,?,?)',id,c.uid,body,status,due),
  ...route(c,id,1,notifySelf),
 ]
}
function evidenceNote(kind:string,value:unknown){
 if(value==null)return null
 if(kind!=='decision')fail(400,'Only decisions can link an evidence note')
 return noteId(value)
}
export async function createOutcome(c:Context,conversation:string,input:Record<string,any>){
 const id=crypto.randomUUID(),body=text(input.body),kind=input.kind
 if(!['decision','commitment'].includes(kind))fail(400,'Invalid outcome')
 const assignee=kind==='commitment'?text(input.assignee,128):null,source=input.source||null,due=deadline(input.deadline)
 const note=evidenceNote(kind,input.evidenceNote)
 if(source!==null&&typeof source!=='string')fail(400,'Invalid source')
 await c.writeBatch([
  ...newOutcomeStatements(c,{id,conversation,kind,body,assignee,source,due}),
  ...(note?[c.sql('INSERT INTO nook_decision_evidence VALUES(?,?)',id,note)]:[]),
  ...c.attribution(id),
 ],conversation,`(? IS NULL OR EXISTS(SELECT 1 FROM nook_members target WHERE conversation=? AND user=? AND ${allowedGrant('target.user','target.conversation')})) AND (? IS NULL OR EXISTS(SELECT 1 FROM nook_messages WHERE id=? AND conversation=? AND deleted=0)) AND ${decisionEvidenceFence}`,[assignee,conversation,assignee,source,source,conversation,note,note,conversation])
 await c.hint();return outcome(c,id)
}
export async function reviseOutcome(c:Context,id:string,input:Record<string,any>){if(input.assignee!==undefined||input.conversation!==undefined)fail(400,'Assignee and conversation scope are immutable; cancel and propose a new commitment');const o=await outcome(c,id);if(o.erased)fail(403,'Erased outcomes cannot be changed');if(input.version!==o.version)fail(409,'Outcome changed; reload');let body=o.body,status=o.status,due=o.deadline;
 if(input.action==='cancel'){if(o.author!==c.uid||['cancelled','reported-complete'].includes(o.status))fail(403,'Only author may cancel unfinished outcome');status='cancelled'}
 else if(input.action==='accept'){if(o.kind!=='commitment'||o.assignee!==c.uid||o.status!=='proposed')fail(403,'Only assignee may accept a proposal');status='accepted'}
 else if(input.action==='complete'){if(o.assignee!==c.uid||o.status!=='accepted')fail(403,'Only accepted assignee may report completion');status='reported-complete'}
 else{if(o.author!==c.uid)fail(403,'Only author may revise');if(['cancelled','reported-complete'].includes(o.status))fail(409,'Outcome is terminal');body=text(input.body);if(input.deadline!==undefined)due=deadline(input.deadline);status=o.kind==='commitment'?'proposed':'recorded'}
 const resolved=status==='reported-complete'||status==='cancelled'
 const wasOverdue=resolved&&o.assignee&&o.deadline&&o.deadline<(await requestDay(c,Date.now(),o.assignee,o.conversation)).today
 const closeProposal=wasOverdue?[closeProposalNotice(c,id,o.assignee,o.conversation)]:[]
 const action=['cancel','accept','complete'].includes(input.action)
 if(action&&input.evidenceNote!==undefined)fail(400,'Link evidence when revising a decision')
 const note=evidenceNote(o.kind,input.evidenceNote)
 const linkChanges:D1PreparedStatement[]=[]
 if(o.kind==='decision'&&(status==='cancelled'||input.evidenceNote!==undefined)){
  linkChanges.push(c.sql('DELETE FROM nook_decision_evidence WHERE outcome=? AND note IS NOT ?',id,note))
  if(note)linkChanges.push(c.sql('INSERT INTO nook_decision_evidence VALUES(?,?) ON CONFLICT(outcome) DO NOTHING',id,note))
 }
 const commit=action?c.batch.bind(c):c.writeBatch.bind(c)
 await commit([
  ...c.event(o.conversation,'outcome',id),
  c.sql('UPDATE nook_outcomes SET body=?,status=?,deadline=?,version=version+1 WHERE id=?',body,status,due,id),
  c.sql('INSERT INTO nook_outcome_versions VALUES(?,?,?,?,?,?)',id,o.version+1,c.uid,body,status,due),
  ...linkChanges,...closeProposal,...route(c,id,o.version+1),...c.attribution(id),
 ],o.conversation,`EXISTS(SELECT 1 FROM nook_outcomes WHERE id=? AND version=? AND status=? AND author=? AND assignee IS ?) AND ${decisionEvidenceFence}`,[id,o.version,o.status,o.author,o.assignee,note,note,o.conversation])
 await c.hint();return outcome(c,id)
}
