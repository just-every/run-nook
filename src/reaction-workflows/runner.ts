import {authority,memberFence,type StorageBindings} from '../platform/storage/context'
import {newOutcomeStatements} from '../platform/storage/outcomes'
import {channelManagement,channelWritable} from '../team/channel-policy'
import {canPost} from '../team/posting-policy'

export const workflowSweepMs=60_000
const revised='Workflow was paused or republished.'
const stopReason=`SELECT CASE
 WHEN w.state<>'published' OR w.version<>r.version THEN '${revised}'
 WHEN NOT ${memberFence} OR NOT ${channelManagement('w.owner','w.conversation')}
  THEN 'The publisher can no longer manage this channel.'
 WHEN NOT ${channelWritable('w.conversation')} OR NOT ${canPost('w.conversation','w.owner','NULL')}
  THEN 'Channel posting permissions no longer allow this request.'
 WHEN NOT ${memberFence} THEN 'The assignee no longer has access to this channel.'
 WHEN NOT EXISTS(SELECT 1 FROM nook_messages m WHERE m.id=r.source AND m.conversation=r.conversation AND m.deleted=0)
  THEN 'The source message is no longer available.'
 END AS reason
 FROM nook_reaction_workflow_runs r JOIN nook_reaction_workflows w USING(conversation)
 WHERE r.conversation=? AND r.source=? AND r.state='pending'`

type Job={conversation:string;source:string;owner:string|null;assignee:string|null;body:string;version:number}
async function deliver(env:StorageBindings,job:Job){
 const {conversation,source,assignee,owner,body,version}=job
 const sql=(statement:string,...values:any[])=>env.DB.prepare(statement).bind(...values)
 const inputs=[conversation,owner,conversation,assignee,conversation,source]
 // The current version and access checks share the same transaction as the
 // proposal, its notifications and the final run state.
 if(owner&&assignee){
  const id=crypto.randomUUID(),key=crypto.randomUUID()
  try{
   await env.DB.batch([
    sql(`INSERT INTO nook_guard VALUES(?,CASE WHEN ${authority}
     AND EXISTS(SELECT 1 FROM (${stopReason}) WHERE reason IS NULL)
     AND EXISTS(SELECT 1 FROM nook_reaction_workflows WHERE conversation=? AND version=?)
     THEN 1 ELSE 0 END)`,key,...inputs,conversation,version),
    ...newOutcomeStatements({uid:owner,sql},{id,conversation,kind:'commitment',body,assignee,source,due:null,notifySelf:true}),
    sql("UPDATE nook_reaction_workflow_runs SET state='requested',outcome=? WHERE conversation=? AND source=?",id,conversation,source),
    sql('DELETE FROM nook_guard WHERE id=?',key),
   ])
   return
  }catch(error){
   if(!String(error).includes('CHECK constraint failed: ok'))throw error
  }
 }
 // Another runner may already have finished this job, or authorization may
 // have changed again. Leave any still-eligible run pending for the next pass.
 await sql(`WITH denial AS (${stopReason})
  UPDATE nook_reaction_workflow_runs SET reason=(SELECT reason FROM denial),
   state=CASE WHEN (SELECT reason FROM denial)=? THEN 'stopped' ELSE 'failed' END
  WHERE conversation=? AND source=? AND state='pending' AND ${authority}
   AND (SELECT reason FROM denial) IS NOT NULL`,...inputs,revised,conversation,source).run()
}

export async function drainReactionWorkflows(env:StorageBindings){
 const jobs=await env.DB.prepare(`SELECT r.conversation,r.source,w.owner,w.assignee,w.body,w.version
  FROM nook_reaction_workflow_runs r JOIN nook_reaction_workflows w USING(conversation)
  WHERE r.state='pending' AND ${authority} ORDER BY r.due,r.conversation,r.source LIMIT 10`).all<Job>()
 for(const job of jobs.results)await deliver(env,job)
 const work=await env.DB.prepare(`SELECT
  EXISTS(SELECT 1 FROM nook_reaction_workflow_runs WHERE state='pending') AS pending,
  EXISTS(SELECT 1 FROM nook_reaction_workflows WHERE state='published') AS published
  WHERE ${authority}`).first<{pending:number;published:number}>()
 return work?.pending?Date.now():work?.published?Date.now()+workflowSweepMs:null
}
